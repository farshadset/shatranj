import { isAllowedImageUrl } from '@/lib/news/image-allowlist'

/**
 * Fetches a news article's picture so the page can show it.
 *
 * The only reason this route exists is that publishers answer differently depending on where
 * a request comes from: The Guardian returns 401 to any image request without a matching
 * `Referer`, which a browser on our page will not have. Fetching here, server to server,
 * fixes that and means the reader's browser never contacts the publisher at all.
 *
 * Because it fetches a URL it was handed, it is restricted to the publishers this site
 * already scrapes. Without that check this would be an open proxy: any URL could be
 * requested through it and whatever the server can reach would come back as a 200.
 */

export const dynamic = 'force-dynamic'

/** How long a browser may keep the image. Long: news photographs do not change. */
const BROWSER_CACHE_SECONDS = 60 * 60 * 24 * 7

/** How long any one image has to answer. */
const FETCH_TIMEOUT_MS = 10000

/** Largest image passed through. */
const MAX_BYTES = 8 * 1024 * 1024

/** A 1x1 grey GIF, for when the real image cannot be fetched. */
const PLACEHOLDER = Uint8Array.from(
  atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
  (character) => character.charCodeAt(0)
)

export async function GET(request: Request): Promise<Response> {
  const requested = new URL(request.url).searchParams.get('url') ?? ''

  if (!isAllowedImageUrl(requested)) {
    return new Response('Not allowed', { status: 400 })
  }

  let imageUrl: URL
  try {
    imageUrl = new URL(requested)
  } catch {
    return new Response('Not allowed', { status: 400 })
  }

  // The page the image appears on, sent as the referrer.
  //
  // This is the difference between the pictures working and not. The Guardian serves its
  // images from `i.guim.co.uk` but checks that the request came from theguardian.com, so a
  // referrer built from the image's own host is refused with a 401 and the reader sees a
  // blank picture. The page the article was scraped from is the referrer the publisher
  // expects, and the caller already knows it.
  //
  // It is checked against the same allowlist as the image, because it is a second URL this
  // route acts on; unvalidated it would be a way to make the server send a request
  // somewhere it should not.
  const referer = readReferer(new URL(request.url).searchParams.get('ref'), imageUrl)

  try {
    const upstream = await fetch(imageUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        Referer: referer,
        Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })

    if (!upstream.ok) {
      return placeholder()
    }

    // Checked again after following redirects. A redirect to an address off the allowlist
    // would otherwise walk straight past the check above and fetch whatever it pointed at.
    if (!isAllowedImageUrl(upstream.url)) {
      return new Response('Not allowed', { status: 400 })
    }

    const contentType = upstream.headers.get('content-type') ?? ''
    // A publisher answering 200 with an HTML error page is a common way to be told "no",
    // and forwarding it as an image produces a broken picture with a 200 behind it.
    if (!contentType.startsWith('image/')) {
      return placeholder()
    }

    const declaredLength = Number(upstream.headers.get('content-length') ?? '0')
    if (declaredLength > MAX_BYTES) {
      return placeholder()
    }

    const bytes = new Uint8Array(await upstream.arrayBuffer())
    if (bytes.byteLength > MAX_BYTES) {
      return placeholder()
    }

    return new Response(bytes, {
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': `public, max-age=${BROWSER_CACHE_SECONDS}, immutable`,
      },
    })
  } catch {
    // A picture that will not load must not take the article down with it: the browser gets
    // a blank pixel and the text is still readable.
    return placeholder()
  }
}

/** A blank 1x1 image, so the page shows nothing rather than a broken-image icon. */
function placeholder(): Response {
  return new Response(PLACEHOLDER, {
    status: 200,
    headers: {
      'Content-Type': 'image/gif',
      'Cache-Control': 'public, max-age=60',
    },
  })
}

/**
 * The referrer to send, from the page the image came from.
 *
 * Falls back to the image's own origin when no usable one was given, which is what worked
 * for the publishers that do not check and is harmless for the one that does.
 */
function readReferer(candidate: string | null, imageUrl: URL): string {
  if (candidate && isAllowedImageUrl(candidate)) {
    try {
      const parsed = new URL(candidate)
      return `${parsed.origin}/`
    } catch {
      // Falls through to the origin below.
    }
  }
  return `${imageUrl.origin}/`
}