import geoip from 'geoip-lite'

/**
 * The address a request came from, as nginx passes it on.
 *
 * `x-real-ip` is written by our own proxy (`$remote_addr`), so it is preferred;
 * the first entry of `x-forwarded-for` is the fallback for other deployments.
 * Used in memory only - nothing here is stored.
 */
export function clientIp(headers: Headers): string {
  const real = headers.get('x-real-ip')?.trim()
  if (real) return real
  return headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? ''
}

/**
 * A coarse country and city for an address, or empty strings when the address
 * has no entry (a private one, or a block the database does not know).
 *
 * The address never leaves this call: only the two strings go on to be stored.
 */
export function locateIp(ip: string): { country: string; city: string } {
  const clean = ip.replace(/^::ffff:/i, '').trim()
  if (!clean) return { country: '', city: '' }
  const found = geoip.lookup(clean)
  return { country: found?.country ?? '', city: found?.city ?? '' }
}
