import { createHmac } from 'crypto'

export const RP_NAME = 'ChilliChess Admin'
export const RP_ID = process.env.WEBAUTHN_RP_ID || (process.env.NEXT_PUBLIC_SITE_URL ? new URL(process.env.NEXT_PUBLIC_SITE_URL).hostname : 'localhost')
export const ORIGIN = process.env.WEBAUTHN_ORIGIN || process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3001'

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
