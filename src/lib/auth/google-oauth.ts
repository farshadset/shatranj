import { createRemoteJWKSet, jwtVerify } from 'jose'

/**
 * Google's OpenID Connect endpoints. The ID token is the only thing trusted here:
 * the access token is never used, so the scopes stay at identity (`openid email
 * profile`) and no Google API is called with it.
 */
const GOOGLE_AUTHORIZATION_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
const GOOGLE_TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo'
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com']
const GOOGLE_SCOPES = 'openid email profile'

export class GoogleAuthError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = 'GoogleAuthError'
    this.code = code
    this.status = status
  }
}

export interface GoogleOAuthConfig {
  clientId: string
  clientSecret: string
  /** Set only when the deployment cannot derive its public origin from the request. */
  redirectUri: string | null
}

export function getGoogleOAuthConfig(): GoogleOAuthConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim()
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim()
  if (!clientId || !clientSecret) return null
  return {
    clientId,
    clientSecret,
    redirectUri: process.env.GOOGLE_OAUTH_REDIRECT_URI?.trim() || null,
  }
}

export function isGoogleOAuthConfigured(): boolean {
  return getGoogleOAuthConfig() !== null
}

/**
 * Google compares this string byte for byte with the console configuration, so the
 * request's own origin is used unless an explicit override is set. Behind a proxy
 * the request URL can be the internal one; `GOOGLE_OAUTH_REDIRECT_URI` is the escape
 * hatch, and production sets it.
 */
export function resolveGoogleRedirectUri(request: Request, config: GoogleOAuthConfig): string {
  if (config.redirectUri) return config.redirectUri
  return new URL('/api/auth/google/callback', request.url).toString()
}

export function buildGoogleAuthorizationUrl(input: {
  config: GoogleOAuthConfig
  redirectUri: string
  state: string
  codeChallenge: string
  nonce: string
}): string {
  const url = new URL(GOOGLE_AUTHORIZATION_URL)
  url.searchParams.set('client_id', input.config.clientId)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', GOOGLE_SCOPES)
  url.searchParams.set('state', input.state)
  url.searchParams.set('nonce', input.nonce)
  url.searchParams.set('code_challenge', input.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('prompt', 'select_account')
  url.searchParams.set('access_type', 'online')
  return url.toString()
}

interface GoogleTokenResponse {
  id_token?: string
  access_token?: string
  token_type?: string
  expires_in?: number
  error?: string
  error_description?: string
}

export async function exchangeGoogleCode(input: {
  code: string
  codeVerifier: string
  redirectUri: string
  config: GoogleOAuthConfig
}): Promise<string> {
  const body = new URLSearchParams({
    code: input.code,
    client_id: input.config.clientId,
    client_secret: input.config.clientSecret,
    redirect_uri: input.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: input.codeVerifier,
  })

  let response: Response
  try {
    response = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new GoogleAuthError('google_token', 'ارتباط با گوگل برقرار نشد. دوباره تلاش کنید.', 502)
  }

  const payload = (await response.json().catch(() => null)) as GoogleTokenResponse | null
  if (!response.ok || !payload || payload.error) {
    throw new GoogleAuthError('google_token', 'گوگل کد ورود را نپذیرفت. دوباره تلاش کنید.', 502)
  }
  if (!payload.id_token) {
    throw new GoogleAuthError('google_token', 'پاسخ گوگل شناسه‌ای نداشت. دوباره تلاش کنید.', 502)
  }
  return payload.id_token
}

export interface GoogleIdentity {
  subject: string
  email: string
  emailVerified: boolean
  displayName: string
  avatarUrl: string | null
}

const googleJwks = createRemoteJWKSet(new URL(GOOGLE_JWKS_URL))

function decodeJwtPayload(idToken: string): Record<string, unknown> | null {
  const parts = idToken.split('.')
  if (parts.length !== 3) return null
  try {
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

async function verifyGoogleIdTokenWithTokeninfo(
  idToken: string,
  config: GoogleOAuthConfig,
): Promise<Record<string, unknown>> {
  let response: Response
  try {
    const url = new URL(GOOGLE_TOKENINFO_URL)
    url.searchParams.set('id_token', idToken)
    response = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new GoogleAuthError('google_token', 'ارتباط با گوگل برقرار نشد. دوباره تلاش کنید.', 502)
  }

  const info = (await response.json().catch(() => null)) as Record<string, unknown> | null
  if (!response.ok || !info || typeof info.error === 'string') {
    throw new GoogleAuthError('google_token', 'شناسه ورود گوگل معتبر نبود. دوباره تلاش کنید.', 401)
  }

  const audience = Array.isArray(info.aud) ? info.aud : [info.aud]
  if (!audience.includes(config.clientId)) {
    throw new GoogleAuthError('google_token', 'شناسه ورود گوگل با این درخواست هم‌خوان نبود.', 401)
  }
  if (typeof info.iss !== 'string' || !GOOGLE_ISSUERS.includes(info.iss)) {
    throw new GoogleAuthError('google_token', 'شناسه ورود گوگل معتبر نبود. دوباره تلاش کنید.', 401)
  }

  const expires = typeof info.exp === 'number' ? info.exp : Number(info.exp)
  if (!Number.isFinite(expires) || expires * 1000 <= Date.now() - 60_000) {
    throw new GoogleAuthError('google_token', 'شناسه ورود گوگل منقضی شده است. دوباره تلاش کنید.', 401)
  }

  const subject = typeof info.sub === 'string' ? info.sub.trim() : ''
  if (!subject) {
    throw new GoogleAuthError('google_token', 'شناسه کاربر گوگل دریافت نشد.', 401)
  }

  const decoded = decodeJwtPayload(idToken)
  if (!decoded || decoded.sub !== subject) {
    throw new GoogleAuthError('google_token', 'شناسه ورود گوگل معتبر نبود. دوباره تلاش کنید.', 401)
  }
  if (
    typeof info.nonce === 'string' &&
    typeof decoded.nonce === 'string' &&
    info.nonce !== decoded.nonce
  ) {
    throw new GoogleAuthError('google_token', 'شناسه ورود گوگل با این درخواست هم‌خوان نبود.', 401)
  }

  return {
    ...decoded,
    ...info,
    sub: subject,
    email_verified:
      info.email_verified === true || info.email_verified === 'true'
        ? true
        : info.email_verified,
    nonce: typeof info.nonce === 'string' ? info.nonce : decoded.nonce,
  }
}

export async function verifyGoogleIdToken(input: {
  idToken: string
  config: GoogleOAuthConfig
  nonce: string
}): Promise<GoogleIdentity> {
  let payload: Record<string, unknown>
  try {
    const verified = await jwtVerify(input.idToken, googleJwks, {
      issuer: GOOGLE_ISSUERS,
      audience: input.config.clientId,
      clockTolerance: 60,
    })
    payload = verified.payload as Record<string, unknown>
  } catch {
    // www.googleapis.com/oauth2/v3/certs answers 403 from some networks, including
    // the Arvan host, while the tokeninfo endpoint on oauth2.googleapis.com is
    // reachable. The tokeninfo response is Google's own verification of the token.
    try {
      payload = await verifyGoogleIdTokenWithTokeninfo(input.idToken, input.config)
    } catch (fallbackError) {
      if (fallbackError instanceof GoogleAuthError) throw fallbackError
      throw new GoogleAuthError('google_token', 'شناسه ورود گوگل معتبر نبود. دوباره تلاش کنید.', 401)
    }
  }

  if (typeof payload.nonce !== 'string' || payload.nonce !== input.nonce) {
    throw new GoogleAuthError('google_token', 'شناسه ورود گوگل با این درخواست هم‌خوان نبود.', 401)
  }

  const subject = typeof payload.sub === 'string' ? payload.sub.trim() : ''
  if (!subject) {
    throw new GoogleAuthError('google_token', 'شناسه کاربر گوگل دریافت نشد.', 401)
  }

  const email = typeof payload.email === 'string' ? payload.email.trim() : ''
  const emailVerified = payload.email_verified === true
  if (!email || !emailVerified) {
    throw new GoogleAuthError(
      'google_email_unverified',
      'ایمیل حساب گوگل تأیید نشده است. ابتدا ایمیل گوگل خود را تأیید کنید.',
      403,
    )
  }

  const displayName =
    (typeof payload.name === 'string' && payload.name.trim()) || email.split('@')[0] || 'بازیکن'
  const avatarUrl = typeof payload.picture === 'string' ? payload.picture.trim() : ''

  return {
    subject,
    email,
    emailVerified,
    displayName,
    avatarUrl: avatarUrl || null,
  }
}
