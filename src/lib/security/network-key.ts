import { createHmac } from 'node:crypto'

import { clientIp } from './request-guards'

/**
 * The network a request came from, as a key the database can compare.
 *
 * The address itself is never stored. An HMAC under a server secret keeps the
 * key stable for the same address without making the stored value a reversible
 * encoding of an IPv4 number. `AUTH_SESSION_SECRET` is the fallback because it is
 * already present wherever accounts exist; a dedicated secret wins when set.
 */
export function networkKeyFromRequest(request: Request): string | null {
  const address = clientIp(request)
  if (!address) return null
  const secret =
    process.env.IDENTITY_NETWORK_SECRET?.trim() || process.env.AUTH_SESSION_SECRET?.trim()
  if (!secret) return null
  return createHmac('sha256', secret)
    .update(`network:${address}`)
    .digest('hex')
    .slice(0, 40)
}

/**
 * The browser id the client sends beside its seat identity.
 *
 * It is client-generated and not trusted for anything, but it is the only thing
 * that survives a signed-in player changing accounts in the same browser. The
 * shape check keeps arbitrary text out of the reviewer's queue.
 */
export function browserIdFromRequest(request: Request): string | null {
  const raw = request.headers.get('x-browser-id')?.trim() ?? ''
  return /^[A-Za-z0-9._:-]{3,80}$/.test(raw) ? raw : null
}
