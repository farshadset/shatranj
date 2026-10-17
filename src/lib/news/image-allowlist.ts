/**
 * Which remote images this site is willing to fetch.
 *
 * The article page shows pictures from other people's servers, and it has to go through this
 * app to fetch them: The Guardian answers 401 to any request without a matching `Referer`,
 * so a plain `<img src="https://i.guim.co.uk/...">` renders as a broken image for every
 * reader. Fetching server-side also means the reader's browser never talks to the publisher
 * at all.
 *
 * Which makes the proxy the exact thing that must not be open. A route that fetches any
 * URL it is handed can be pointed at anything the server can reach — a cloud metadata
 * endpoint, an internal admin panel — and the response comes back as a 200. So the list is
 * an allowlist of publishers we already scrape, matched on the whole domain rather than a
 * substring, and the host is checked again after any redirect.
 */

/** The hosts each publisher's pictures live on. */
const ALLOWED_IMAGE_HOSTS: Record<string, string[]> = {
  'chess-com': ['chess.com', 'chesscomfiles.com'],
  chessbase: ['chessbase.com'],
  fide: ['fide.com'],
  guardian: ['guim.co.uk', 'theguardian.com'],
}

/** Every allowed host, as one list. */
const ALL_ALLOWED_HOSTS = Object.values(ALLOWED_IMAGE_HOSTS).flat()

/** Largest image worth passing through. A news photograph, not a download. */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024

/**
 * Whether a URL points at a publisher whose images this site will fetch.
 *
 * Matched as the host itself or a subdomain of it, so `i.guim.co.uk` is allowed by
 * `guim.co.uk` while `guim.co.uk.evil.example` is not — a substring test would allow that,
 * and it is the whole attack.
 */
export function isAllowedImageUrl(candidate: string): boolean {
  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return false
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false

  const host = url.hostname.toLowerCase()
  return ALL_ALLOWED_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  )
}

/** Whether a URL from this publisher may be fetched. Stricter than the global list. */
export function isAllowedImageUrlForSource(candidate: string, sourceId: string): boolean {
  if (!isAllowedImageUrl(candidate)) return false

  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return false
  }
  const allowed = ALLOWED_IMAGE_HOSTS[sourceId]
  if (!allowed) return false

  const host = url.hostname.toLowerCase()
  return allowed.some((entry) => host === entry || host.endsWith(`.${entry}`))
}