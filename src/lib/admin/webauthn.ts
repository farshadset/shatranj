import { createHmac } from 'node:crypto'

export const RP_NAME = 'ChilliChess Admin'

/**
 * The RP ID and origin a passkey is bound to.
 *
 * Configured values win because they are the stable answer — a passkey registered for
 * `chillichess.ir` must keep verifying there even if the request arrives through a
 * different host. Without configuration the request's own host is the honest default:
 * `Host` is what nginx forwards ($host), and browser POSTs always carry `Origin`, which
 * the browser itself sets and page JavaScript cannot forge. Allowing a forged Origin to
 * name the audience would not let an attacker in on its own — the challenge is signed
 * and the assertion still has to verify against the stored public key — but it is still
 * only a fallback, not the preferred setup.
 */
export function webauthnRpId(request: Request): string {
  const configured = process.env.WEBAUTHN_RP_ID?.trim()
  if (configured) return configured

  const host = request.headers.get('host')
  if (host) return host.split(':')[0]

  const origin = webauthnOrigin(request)
  try {
    return new URL(origin).hostname
  } catch {
    return 'localhost'
  }
}

export function webauthnOrigin(request: Request): string {
  const configured = process.env.WEBAUTHN_ORIGIN?.trim()
  if (configured) return configured.replace(/\/$/, '')

  const origin = request.headers.get('origin')
  if (origin) return origin.replace(/\/$/, '')

  return new URL(request.url).origin
}

/** The server secret that signs the short-lived challenge tokens. */
export function challengeSecret(): string {
  return process.env.ADMIN_SESSION_SECRET?.trim() || process.env.ADMIN_PASSWORD?.trim() || ''
}

export function base64urlEncode(buf: Buffer | Uint8Array): string {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
  return b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

export function base64urlDecode(str: string): Buffer {
  str = str.replace(/-/g, '+').replace(/_/g, '/')
  while (str.length % 4) str += '='
  return Buffer.from(str, 'base64')
}

export function generateChallenge(): string {
  return base64urlEncode(Buffer.from(crypto.getRandomValues(new Uint8Array(32))))
}

export function createChallenge(secret: string, challenge: string, ttlMs = 5 * 60 * 1000): string {
  const exp = Date.now() + ttlMs
  const data = `${exp}.${challenge}`
  const sig = createHmac('sha256', secret).update(data).digest('base64url')
  return `${data}.${sig}`
}

export function verifyChallenge(secret: string, token: string): { valid: boolean; challenge?: string } {
  try {
    const parts = token.split('.')
    if (parts.length < 3) return { valid: false }
    const sig = parts.pop()!
    const challenge = parts.pop()!
    const expStr = parts.join('.')
    const exp = Number(expStr)
    if (!Number.isFinite(exp) || exp < Date.now()) return { valid: false }
    const data = `${exp}.${challenge}`
    const expected = createHmac('sha256', secret).update(data).digest('base64url')
    if (expected.length !== sig.length) return { valid: false }
    let diff = 0
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i)
    if (diff !== 0) return { valid: false }
    return { valid: true, challenge }
  } catch {
    return { valid: false }
  }
}


/**
 * A registration challenge bound to one invite.
 *
 * The plain `createChallenge` token says only "this challenge was minted here"; the join
 * flow also has to say "for this invite", otherwise a challenge obtained for one invite
 * could be presented while registering another. The token is signed, so the invite id
 * cannot be swapped client-side.
 */
export function createInviteChallenge(
  secret: string,
  inviteId: string,
  challenge: string,
  ttlMs = 5 * 60 * 1000,
): string {
  const exp = Date.now() + ttlMs
  const data = `${exp}.${inviteId}.${challenge}`
  const sig = createHmac('sha256', secret).update(data).digest('base64url')
  return `${data}.${sig}`
}

export function verifyInviteChallenge(
  secret: string,
  token: string,
): { valid: boolean; challenge?: string; inviteId?: string } {
  try {
    const parts = token.split('.')
    if (parts.length !== 4) return { valid: false }
    const [expStr, inviteId, challenge, sig] = parts
    const exp = Number(expStr)
    if (!Number.isFinite(exp) || exp < Date.now()) return { valid: false }
    if (!inviteId || !challenge) return { valid: false }
    const expected = createHmac('sha256', secret)
      .update(`${exp}.${inviteId}.${challenge}`)
      .digest('base64url')
    if (expected.length !== sig.length) return { valid: false }
    let diff = 0
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i)
    if (diff !== 0) return { valid: false }
    return { valid: true, challenge, inviteId }
  } catch {
    return { valid: false }
  }
}
