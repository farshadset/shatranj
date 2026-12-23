import sharp from 'sharp'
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

/** News pictures are much wider than they are shown. 960 covers a 2x card. */
const DEFAULT_RENDER_WIDTH = 960
const MIN_RENDER_WIDTH = 64
const MAX_RENDER_WIDTH = 1600

/** A 1x1 grey GIF, for when the real image cannot be fetched. */
const PLACEHOLDER = Uint8Array.from(
  atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
  (character) => character.charCodeAt(0)
)

export async function GET(request: Request): Promise<Response> {
  const searchParams = new URL(request.url).searchParams
  const requested = searchParams.get('url') ?? ''
  const renderWidth = readRenderWidth(searchParams.get('w'))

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
    const upstream = await fetchAllowedImage(imageUrl, referer)
    if (!upstream) {
      return new Response('Not allowed', { status: 400 })
    }

    if (!upstream.ok) {
      return placeholder()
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

    const rendered = await renderImage(bytes, contentType, renderWidth)

    return new Response(rendered.bytes, {
      headers: {
        'Content-Type': rendered.contentType,
        'Content-Length': String(rendered.bytes.byteLength),
        'Cache-Control': `public, max-age=${BROWSER_CACHE_SECONDS}, immutable`,
      },
    })
  } catch {
    // A picture that will not load must not take the article down with it: the browser gets
    // a blank pixel and the text is still readable.
    return placeholder()
  }
}

/** Redirects followed while fetching an image. */
const MAX_REDIRECTS = 3

/**
 * Fetches an allowlisted image, following only redirects that stay on the allowlist.
 *
 * Following redirects automatically would issue the request to the redirect target before
 * the allowlist check could run, so each hop is fetched manually and checked first.
 */
async function fetchAllowedImage(start: URL, referer: string): Promise<Response | null> {
  let current = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const upstream = await fetch(current, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        Referer: referer,
        Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })

    if (upstream.status < 300 || upstream.status >= 400) {
      return upstream
    }

    const location = upstream.headers.get('location')
    if (!location) {
      return upstream
    }

    let next: URL
    try {
      next = new URL(location, current)
    } catch {
      return null
    }
    if (!isAllowedImageUrl(next.toString())) {
      return null
    }
    current = next
  }
  return null
}

/**
 * Shrinks publisher pictures before they cross the slow link to the reader.
 *
 * A feed image is often a 2.9MB PNG used as a 300px thumbnail. Passing it through
 * unchanged made the admin desk wait seconds per card; resizing it to the width the
 * page actually draws keeps the picture and removes the transfer. Small images are
 * returned untouched, and any resize failure falls back to the original rather than
 * breaking the card.
 */
async function renderImage(
  bytes: Uint8Array<ArrayBuffer>,
  contentType: string,
  width: number
): Promise<{ bytes: Uint8Array<ArrayBuffer>; contentType: string }> {
  if (!/^image\/(?:png|jpe?g|webp|avif)$/i.test(contentType)) {
    return { bytes, contentType }
  }

  try {
    const image = sharp(Buffer.from(bytes), { failOn: 'none' })
    const metadata = await image.metadata()
    if (!metadata.width || metadata.width <= width) {
      return { bytes, contentType }
    }

    const output = await image.resize({ width, withoutEnlargement: true }).webp({ quality: 72 }).toBuffer()
    if (output.byteLength >= bytes.byteLength) {
      return { bytes, contentType }
    }

    return { bytes: new Uint8Array(output), contentType: 'image/webp' }
  } catch {
    return { bytes, contentType }
  }
}

function readRenderWidth(raw: string | null): number {
  if (raw === null || raw.trim() === '') {
    return DEFAULT_RENDER_WIDTH
  }
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) {
    return DEFAULT_RENDER_WIDTH
  }
  return Math.round(Math.min(MAX_RENDER_WIDTH, Math.max(MIN_RENDER_WIDTH, parsed)))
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