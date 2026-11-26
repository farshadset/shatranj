/**
 * The signed-in player's session cookie.
 *
 * Profile writes name their actor in the request body, so knowing a username must
 * not be enough to act as that account. Every write compares the body's actor with
 * this cookie before touching the store; a Google-created account also needs it to
 * set its first password. The callback mints the cookie after the ID token verifies,
 * and the page reads it back to learn which account signed in.
 *
 * Signed rather than stored, like the admin session: a timestamp and the username,
 * under `AUTH_SESSION_SECRET`, with no claims a reader could edit without the secret.
 */

export const PLAYER_SESSION_COOKIE = 'chilli-player'

/** Thirty days: long enough to be a convenience, short enough to expire on its own. */
export const PLAYER_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30

function sessionSecret(): string | null {
  return process.env.AUTH_SESSION_SECRET?.trim() || null
}

export function isPlayerSessionConfigured(): boolean {
  return sessionSecret() !== null
}

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const withPadding = padded + '='.repeat((4 - (padded.length % 4)) % 4)
  const binary = atob(withPadding)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

function encodeUsername(username: string): string {
  return base64url(new TextEncoder().encode(username))
}

function decodeUsername(value: string): string {
  return new TextDecoder().decode(fromBase64url(value))
}

async function hmacBase64url(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return base64url(new Uint8Array(signature))
}

function equalInConstantTime(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return difference === 0
}

/** Mints a cookie value for the username, or null when the server has no secret. */
export async function createPlayerToken(
  username: string,
  now: number = Date.now(),
): Promise<string | null> {
  const secret = sessionSecret()
  const normalized = username.trim()
  if (!secret || !normalized) return null

  const expiresAt = now + PLAYER_SESSION_TTL_SECONDS * 1000
  const payload = `${expiresAt}.${encodeUsername(normalized)}`
  const signature = await hmacBase64url(secret, payload)
  return `${payload}.${signature}`
}

/** The username a token names, or null when it is expired, forged or unreadable. */
export async function verifyPlayerToken(
  token: string | null | undefined,
  now: number = Date.now(),
): Promise<string | null> {
  const secret = sessionSecret()
  if (!secret || !token) return null

  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [expiresRaw, encodedUsername, signature] = parts
  const expiresAt = Number(expiresRaw)
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return null

  const expected = await hmacBase64url(secret, `${expiresRaw}.${encodedUsername}`)
  if (!equalInConstantTime(signature, expected)) return null

  try {
    return decodeUsername(encodedUsername)
  } catch {
    return null
  }
}

export interface PlayerCookieOptions {
  maxAge: number
  path: string
  sameSite: 'Lax'
  secure: boolean
}

export function playerCookieOptions(maxAge: number): PlayerCookieOptions {
  return {
    maxAge,
    path: '/',
    sameSite: 'Lax',
    secure: process.env.NODE_ENV === 'production',
  }
}

export function serializePlayerCookie(
  name: string,
  value: string,
  options: PlayerCookieOptions,
): string {
  const attributes = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAge}`,
    'HttpOnly',
    `SameSite=${options.sameSite}`,
  ]
  if (options.secure) attributes.push('Secure')
  return attributes.join('; ')
}

export function clearPlayerSessionCookie(): string {
  return serializePlayerCookie(
    PLAYER_SESSION_COOKIE,
    '',
    playerCookieOptions(0),
  )
}

export function readPlayerSessionToken(request: Request): string | undefined {
  const header = request.headers.get('cookie') ?? ''
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    if (part.slice(0, separator).trim() !== PLAYER_SESSION_COOKIE) continue
    const raw = part.slice(separator + 1).trim()
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  }
  return undefined
}

/**
 * Puts the session on a response that is already built.
 *
 * Route handlers cannot use `cookies().set` after they have started returning a
 * `Response`, and the login handlers already build one. Appending the header keeps
 * the handler's own response shape and adds the cookie beside it.
 */
export async function attachPlayerSession(
  response: Response,
  username: string,
): Promise<Response> {
  const token = await createPlayerToken(username)
  if (token) {
    response.headers.append(
      'Set-Cookie',
      serializePlayerCookie(
        PLAYER_SESSION_COOKIE,
        token,
        playerCookieOptions(PLAYER_SESSION_TTL_SECONDS),
      ),
    )
  }
  return response
}
