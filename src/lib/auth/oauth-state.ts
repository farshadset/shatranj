import { createHash, randomBytes } from 'node:crypto'
import { Buffer } from 'node:buffer'

import { GoogleAuthError } from '@/lib/auth/google-oauth'

/**
 * The short-lived record of one Google sign-in attempt.
 *
 * It travels in an HttpOnly cookie, scoped to `/api/auth/google`, so the callback
 * can prove that the `state` it received is the one this browser started with and
 * that the PKCE verifier and OIDC nonce belong to the same attempt. The cookie is
 * not signed: every field is checked against the callback's own inputs, and a
 * tampered `next` is re-validated before it is used as a redirect.
 */
const ATTEMPT_COOKIE = 'chilli-google-attempt'
const ATTEMPT_TTL_SECONDS = 600
const ATTEMPT_PATH = '/api/auth/google'

export interface GoogleAttempt {
  state: string
  codeVerifier: string
  nonce: string
  next: string
  redirectUri: string
  createdAt: number
  /** Set when this attempt is "attach Gmail to the signed-in account", not a sign-in. */
  linkUsername?: string
}

function randomUrlSafe(bytes: number): string {
  return randomBytes(bytes).toString('base64url')
}

export function codeChallengeForVerifier(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier).digest('base64url')
}

export function createGoogleAttempt(input: {
  next: string
  redirectUri: string
  linkUsername?: string
  now?: number
}): GoogleAttempt & { codeChallenge: string } {
  const codeVerifier = randomUrlSafe(48)
  return {
    state: randomUrlSafe(32),
    codeVerifier,
    nonce: randomUrlSafe(32),
    next: input.next,
    redirectUri: input.redirectUri,
    createdAt: input.now ?? Date.now(),
    ...(input.linkUsername ? { linkUsername: input.linkUsername } : {}),
    codeChallenge: codeChallengeForVerifier(codeVerifier),
  }
}

export function encodeGoogleAttempt(attempt: GoogleAttempt): string {
  return Buffer.from(JSON.stringify(attempt), 'utf8').toString('base64url')
}

function decodeGoogleAttempt(value: string): GoogleAttempt | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<GoogleAttempt>
    if (
      typeof parsed.state !== 'string' ||
      typeof parsed.codeVerifier !== 'string' ||
      typeof parsed.nonce !== 'string' ||
      typeof parsed.next !== 'string' ||
      typeof parsed.redirectUri !== 'string' ||
      typeof parsed.createdAt !== 'number' ||
      (parsed.linkUsername !== undefined && typeof parsed.linkUsername !== 'string')
    ) {
      return null
    }
    return parsed as GoogleAttempt
  } catch {
    return null
  }
}

export function googleAttemptCookie(attempt: GoogleAttempt): string {
  const attributes = [
    `${ATTEMPT_COOKIE}=${encodeGoogleAttempt(attempt)}`,
    `Path=${ATTEMPT_PATH}`,
    `Max-Age=${ATTEMPT_TTL_SECONDS}`,
    'HttpOnly',
    'SameSite=Lax',
  ]
  if (process.env.NODE_ENV === 'production') attributes.push('Secure')
  return attributes.join('; ')
}

export function clearGoogleAttemptCookie(): string {
  const attributes = [
    `${ATTEMPT_COOKIE}=`,
    `Path=${ATTEMPT_PATH}`,
    'Max-Age=0',
    'HttpOnly',
    'SameSite=Lax',
  ]
  if (process.env.NODE_ENV === 'production') attributes.push('Secure')
  return attributes.join('; ')
}

export function readGoogleAttempt(request: Request): GoogleAttempt | null {
  const header = request.headers.get('cookie') ?? ''
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    if (part.slice(0, separator).trim() !== ATTEMPT_COOKIE) continue
    const value = part.slice(separator + 1).trim()
    return value ? decodeGoogleAttempt(value) : null
  }
  return null
}

export function consumeGoogleAttempt(
  request: Request,
  receivedState: string | null,
  now: number = Date.now(),
): GoogleAttempt {
  const attempt = readGoogleAttempt(request)
  if (!attempt) {
    throw new GoogleAuthError('google_state', 'درخواست ورود منقضی شده است. دوباره تلاش کنید.', 400)
  }
  if (now - attempt.createdAt > ATTEMPT_TTL_SECONDS * 1000) {
    throw new GoogleAuthError('google_state', 'درخواست ورود منقضی شده است. دوباره تلاش کنید.', 400)
  }
  if (!receivedState || receivedState !== attempt.state) {
    throw new GoogleAuthError('google_state', 'درخواست ورود معتبر نبود. دوباره تلاش کنید.', 400)
  }
  return attempt
}
