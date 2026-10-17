/**
 * Being the administrator of this site.
 *
 * There is no account system here to hang a role on — no session, no signed-in user, no
 * roles table — so "is this request the admin" is answered by a password held in the
 * environment and a cookie that proves it was given.
 *
 * The cookie is a timestamp and an HMAC of that timestamp under `ADMIN_PASSWORD`, and
 * nothing else. It carries no identity and no privilege list: there is exactly one
 * administrator, and the only question to ask is whether the holder of this cookie knows
 * the password. That keeps it small enough to be obviously correct, which matters more
 * here than the flexibility a claims-based token would buy.
 *
 * Web Crypto rather than `node:crypto` throughout, because this file is read by middleware
 * — which runs on the edge runtime, where `node:crypto` does not exist — as well as by the
 * route handlers that mint and clear the cookie.
 */

export const ADMIN_COOKIE = 'chilli-admin'

/**
 * Twelve hours.
 *
 * Long enough that an admin is not signing in repeatedly through a working day, short
 * enough that a browser left open on a shared machine does not stay a way in overnight.
 */
export const SESSION_TTL_SECONDS = 60 * 60 * 12

/** The configured password, or null when there is none. */
function adminPassword(): string | null {
  return process.env.ADMIN_PASSWORD?.trim() || null
}

/**
 * Whether an administrator can be signed in at all.
 *
 * False means `ADMIN_PASSWORD` is unset, and the guard treats that as "nobody is the
 * admin" rather than "everyone is": a control that opens because it was not configured is
 * not a control, and the failure it would hide is exactly the one worth seeing.
 */
export function isAdminConfigured(): boolean {
  return adminPassword() !== null
}

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function hmacBase64url(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(message),
  )
  return base64url(new Uint8Array(signature))
}

async function sha256Base64url(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return base64url(new Uint8Array(digest))
}

/**
 * Compares two strings without returning early on the first difference.
 *
 * `===` on strings leaks, through how long it takes to fail, how much of a guess was
 * right — which turns a million wrong guesses into a few thousand. This walks both
 * strings either way. The length check in front of it is unavoidable and harmless: the
 * length of a signature is not a secret.
 */
function equalInConstantTime(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let difference = 0
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return difference === 0
}

/** Mints a cookie value that is good for the next twelve hours. */
export async function createAdminToken(now: number = Date.now()): Promise<string | null> {
  const password = adminPassword()
  if (!password) return null

  const expiresAt = now + SESSION_TTL_SECONDS * 1000
  const signature = await hmacBase64url(password, String(expiresAt))
  return `${expiresAt}.${signature}`
}

/**
 * Whether a cookie value is one this site minted, has not expired, and is still valid.
 *
 * Expiry is checked against the signature rather than trusted from the cookie: the
 * timestamp is part of what was signed, so a cookie with a later expiry does not verify
 * and cannot be made to.
 */
export async function verifyAdminToken(
  token: string | null | undefined,
  now: number = Date.now(),
): Promise<boolean> {
  const password = adminPassword()
  if (!password || !token) return false

  const separator = token.lastIndexOf('.')
  if (separator <= 0) return false

  const expiresAt = Number(token.slice(0, separator))
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return false

  const expected = await hmacBase64url(password, String(expiresAt))
  return equalInConstantTime(token.slice(separator + 1), expected)
}

/**
 * Whether a submitted password is the administrator's.
 *
 * Both sides are hashed before they are compared so the comparison is between two
 * fixed-length values: a plain string comparison would answer measurably faster on a
 * guess that shares a longer prefix with the real password.
 */
export async function passwordMatches(candidate: string): Promise<boolean> {
  const password = adminPassword()
  if (!password) return false

  const [expected, given] = await Promise.all([
    sha256Base64url(password),
    sha256Base64url(candidate),
  ])
  return equalInConstantTime(expected, given)
}

/** The cookie's options. `secure` follows the site, so this also works on localhost. */
export function adminCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  }
}