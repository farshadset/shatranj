/**
 * The address a provider should send the browser back to.
 *
 * `new URL(request.url).origin` is the Next process's own view of the request. Behind the
 * Arvan nginx that view is `http://0.0.0.0:3000`, so a lichess authorization URL built
 * from it sends the reader to a host that exists only inside the container. The site's
 * public origin is configuration, not something the process can discover reliably.
 *
 * `SYNC_PUBLIC_ORIGIN` is authoritative when set. The forwarded headers are the fallback
 * for a proxy that has not been given the setting yet; they are never trusted ahead of the
 * environment, because a spoofed `Host` must not decide where an OAuth callback goes.
 */

type OriginEnv = {
  SYNC_PUBLIC_ORIGIN?: string | undefined
  [key: string]: string | undefined
}

function normalizeOrigin(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.origin
  } catch {
    return null
  }
}

function firstHeader(value: string | null): string | null {
  return value?.split(',')[0]?.trim() || null
}

export function resolveSyncOrigin(
  request: Request,
  env: OriginEnv = process.env
): string {
  const configured = normalizeOrigin(env.SYNC_PUBLIC_ORIGIN)
  if (configured) return configured

  const host = firstHeader(request.headers.get('x-forwarded-host')) ?? firstHeader(request.headers.get('host'))
  const forwardedProto = firstHeader(request.headers.get('x-forwarded-proto'))
  const protocol = forwardedProto === 'http' || forwardedProto === 'https'
    ? forwardedProto
    : new URL(request.url).protocol.replace(':', '')

  if (host) {
    try {
      const url = new URL(`${protocol}://${host}`)
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin
    } catch {
      // Fall through to the request's own origin.
    }
  }

  return new URL(request.url).origin
}
