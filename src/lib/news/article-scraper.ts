/**
 * Reading a whole article off a publisher's page.
 *
 * The feed gives a headline and a teaser. This gets the rest: the body text, the pictures
 * inside it, and the image that goes at the top. What comes back is not HTML — it is a
 * short list of blocks, because handing a scraped page's markup to `dangerouslySetInnerHTML`
 * would put whatever the publisher chose to serve into the page, and this is the one place
 * in the app where content genuinely comes from somewhere else.
 *
 * Two ways of finding the body, tried in order:
 *
 *   1. A selector per publisher. These four sites are named in `sources.ts`, so their markup
 *      can be relied on, and knowing where the body is beats guessing at it.
 *   2. A readability-style descent for anything else. The element holding the most article
 *      text is found, then narrowed repeatedly until it stops being a whole page. This is
 *      what rescues FIDE, which is a WordPress site with no Open Graph tags at all.
 *
 * Nothing throws on a page it cannot read. An article that cannot be scraped comes back as
 * "no blocks", and the reader is shown the headline and the teaser with a link out — worse,
 * but not a broken page and not an error to look at.
 */

import { decodeEntities, stripMarkup, textLength } from './html-text'
import { NEWS_SOURCE_BY_ID } from './sources'

/** Tags that never contain article text. Removed before anything is measured. */
const CHROME_TAGS = [
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'nav',
  'header',
  'footer',
  'aside',
  'form',
  'iframe',
  'button',
  'select',
]

/** Tags that never have a closing tag, so a depth count would never come back down. */
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
])

/** One piece of a scraped article. A closed set, so rendering it needs no sanitising. */
export type ArticleBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; text: string }
  | { type: 'image'; src: string; alt: string; caption?: string }
  | { type: 'quote'; text: string }

export interface ScrapedArticle {
  /** The headline as the publisher wrote it. */
  title: string
  /** The image that goes at the top, or null when the page has none worth using. */
  heroImage: string | null
  /** The body, in reading order. */
  blocks: ArticleBlock[]
  /** The publisher's byline, when the page names one. */
  byline: string | null
  /** ISO 8601, or null when the page does not say. */
  publishedAt: string | null
}

export class ArticleScrapeError extends Error {
  readonly code = 'ARTICLE_SCRAPE_FAILED'
  constructor(message: string) {
    super(message)
    this.name = 'ArticleScrapeError'
  }
}

/**
 * Where each publisher keeps its article body.
 *
 * Matched as a substring of the element's class or id, and every match is scored, so a site
 * that ships several similarly-named wrappers is resolved by which one actually holds the
 * text rather than by which one appears first in the page.
 */
const SOURCE_SELECTORS: Record<string, string[]> = {
  'chess-com': ['post-view-content'],
  chessbase: ['full_story_id', 'full-story', 'post-content'],
  guardian: ['data-gu-name="body"', 'article-body-commercial-selector'],
  fide: ['elementor-widget-theme-post-content', 'entry-content'],
}

/** Resolves a possibly-relative URL against the page it was found on. */
function absoluteUrl(candidate: string, baseUrl: string): string | null {
  const trimmed = candidate.trim()
  if (!trimmed) return null
  try {
    // The base is what makes a site-relative path like `/Images/foo.jpg` resolve; without
    // it the proxy would fetch it from the wrong host.
    const resolved = new URL(trimmed, baseUrl)
    return resolved.protocol === 'http:' || resolved.protocol === 'https:' ? resolved.toString() : null
  } catch {
    return null
  }
}

/** A reading attribute: what the browser would show for this element. */
function readAttribute(tag: string, name: string): string {
  const match = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)
  return match ? decodeEntities(match[1]).trim() : ''
}

/**
 * Removes the parts of a page that are never the article.
 *
 * Done before anything is measured rather than after, because a cookie banner can hold more
 * text than a two-paragraph news item and would otherwise win every comparison.
 */
function removeChrome(html: string): string {
  let cleaned = html.replace(/<!--[\s\S]*?-->/g, ' ')
  for (const tag of CHROME_TAGS) {
    cleaned = cleaned.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi'), ' ')
    // Self-closing and void forms, which the paired pattern above will not match.
    cleaned = cleaned.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), ' ')
  }
  // An HTML comment can hide a closing tag, and the depth counting below is only as good
  // as the markup it is given.
  return cleaned.replace(/<!\[[\s\S]*?\]>/g, ' ')
}

interface Span {
  tag: string
  attributes: string
  start: number
  end: number
}

/**
 * Every element in the document whose tag is one of `tags`, with its inner HTML.
 *
 * Done by counting depth rather than by matching an opening tag against the next closing
 * one, which is the only way to get `<div><div>text</div></div>` right. That matters here:
 * these pages nest deeply, and a naive match returns an inner element and stops early,
 * which is how a scraper ends up returning two sentences.
 */
function findElements(html: string, tags: string[]): Span[] {
  const wanted = new Set(tags)
  const stack: Array<{ tag: string; start: number; attributes: string }> = []
  const found: Span[] = []
  const tagPattern = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*?)(\/?)>/g

  let match: RegExpExecArray | null
  while ((match = tagPattern.exec(html)) !== null) {
    const [full, closing, rawTag, attributes, selfClosing] = match
    const tag = rawTag.toLowerCase()
    if (VOID_TAGS.has(tag) || selfClosing === '/') continue
    if (!wanted.has(tag)) continue

    if (closing) {
      for (let depth = stack.length - 1; depth >= 0; depth -= 1) {
        if (stack[depth].tag !== tag) continue
        const open = stack[depth]
        found.push({
          tag,
          attributes: open.attributes,
          start: open.start,
          end: match.index + full.length,
        })
        // Everything opened inside this element goes with it. Truncating rather than
        // splicing the one match, because the elements above it on the stack are still open.
        stack.length = depth
        break
      }
      continue
    }
    // `start` is just past the opening tag, so it is where the inner HTML begins.
    stack.push({ tag, start: match.index + full.length, attributes })
  }

  return found
}

/** The inner HTML of a span. */
function innerOf(html: string, span: Span): string {
  return html.slice(span.start, span.end)
}

/** The attribute text of the element that opens a span. */
function attributesOf(html: string, span: Span): string {
  const openTagEnd = html.lastIndexOf('>', span.start)
  const openTagStart = html.lastIndexOf('<', openTagEnd)
  return html.slice(openTagStart, openTagEnd + 1)
}

/**
 * How much article a fragment holds, for choosing between candidate containers.
 *
 * Paragraph text is what counts, and images are weighted heavily: a page of four paragraphs
 * beside a gallery of twenty photographs would otherwise lose to the gallery, and the
 * photographs are the article.
 */
function articleScore(fragment: string): number {
  let score = 0
  const paragraphPattern = /<p\b[^>]*>([\s\S]*?)<\/p>/gi
  let match: RegExpExecArray | null
  while ((match = paragraphPattern.exec(fragment)) !== null) {
    score += textLength(match[1])
  }
  const imagePattern = /<img\b[^>]*>/gi
  while (imagePattern.exec(fragment) !== null) {
    score += 140
  }
  return score
}

/**
 * The element with the most article text in it.
 *
 * Returns the outermost winner. On these pages that is usually the whole page, which is
 * what `narrowToContent` then walks back down.
 */
function widestContent(html: string): string {
  const spans = findElements(html, ['div', 'article', 'section', 'main'])
  let best = ''
  let bestScore = 0
  for (const span of spans) {
    const fragment = html.slice(span.start, span.end)
    const score = articleScore(fragment)
    if (score > bestScore) {
      bestScore = score
      best = fragment
    }
  }
  return best
}

/**
 * Walks down into the element that holds the article, until it stops being a whole page.
 *
 * The classic readability descent: while a single child holds nearly all the text, that
 * child is the article. Two equally-sized children means this is a two-column layout and
 * the guess is no longer reliable, so it stops and keeps what it has — the heading, the
 * byline and the first paragraph still render, which is a far better outcome than
 * arbitrarily committing to one column.
 */
function narrowToContent(html: string): string {
  let current = widestContent(html)
  if (!current) return ''

  for (let round = 0; round < 12; round += 1) {
    const children = findElements(current, ['div', 'article', 'section']).filter(
      (span) => !hasUnclosedAncestor(current, span.start)
    )
    if (children.length !== 1) break

    const only = children[0]
    const inner = innerOf(current, only)
    // The cut-off, not a threshold of "mostly": below this the child is probably a
    // sidebar or a caption rather than the body.
    if (textLength(inner) < textLength(current) * 0.6) break
    current = inner
  }

  return current
}

/** Whether anything before `offset` opens an element that is still open there. */
function hasUnclosedAncestor(fragment: string, offset: number): boolean {
  let depth = 0
  const tagPattern = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?(\/?)>/g
  let match: RegExpExecArray | null
  while ((match = tagPattern.exec(fragment)) !== null && match.index < offset) {
    const tag = match[2].toLowerCase()
    if (VOID_TAGS.has(tag) || match[3] === '/') continue
    depth += match[1] ? -1 : 1
  }
  return depth > 0
}

/** The `<meta>` value for a property or name, such as `og:title`. */
function readMeta(html: string, property: string): string {
  const pattern = new RegExp(
    `<meta[^>]+(?:property|name)=["']${property}["'][^>]*>`,
    'i'
  )
  const tag = pattern.exec(html)
  if (!tag) return ''
  const content = readAttribute(tag[0], 'content')
  if (content) return content
  // Some pages put the attributes the other way round; tried the other way before giving up.
  const reversed = new RegExp(
    `<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${property}["']`,
    'i'
  )
  const reversedMatch = reversed.exec(html)
  return reversedMatch ? decodeEntities(reversedMatch[1]).trim() : ''
}

/** ISO date from the page, from the several places publishers put one. */
function readPublishedAt(html: string): string | null {
  for (const property of [
    'article:published_time',
    'og:published_time',
    'datePublished',
    'pubdate',
    'date',
  ]) {
    const raw = readMeta(html, property)
    const parsed = Date.parse(raw)
    if (raw && Number.isFinite(parsed)) return new Date(parsed).toISOString()
  }
  return null
}

/**
 * The image to put at the top of the article.
 *
 * Open Graph first, because a publisher who filled that in meant it to be the picture for
 * this article. The first large image in the body is the fallback, and "large" is measured
 * off the `width`/`height` attributes, so a logo or an icon does not become the hero.
 */
function readHeroImage(html: string, baseUrl: string, body: string): string | null {
  for (const property of ['og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']) {
    const candidate = readMeta(html, property)
    const absolute = absoluteUrl(candidate, baseUrl)
    if (absolute) return absolute
  }

  let fallback: string | null = null
  const imagePattern = /<img\b([^>]*)>/gi
  let match: RegExpExecArray | null
  while ((match = imagePattern.exec(body)) !== null) {
    const absolute = bestImageSource(match[1], baseUrl)
    if (!absolute) continue

    const width = Number(readAttribute(`<img ${match[1]}>`, 'width')) || 0
    const height = Number(readAttribute(`<img ${match[1]}>`, 'height')) || 0
    if (width >= 400 || height >= 300) return absolute
    if (!fallback) fallback = absolute
  }
  return fallback
}

/**
 * Skips the pictures that are furniture rather than content.
 *
 * Logos, sprites, badges, tracking pixels and anything under a tracking CDN are not part
 * of the story, and an article with thirty of them in a row is unreadable.
 */
function isContentImage(url: string, attributes: string): boolean {
  const lowered = url.toLowerCase()
  if (/\.(gif|svg)(\?|$)/.test(lowered)) return false
  if (/(logo|avatar|icon|badge|sprite|pixel|emoji|favicon|spacer|blank|button)/.test(lowered)) {
    return false
  }
  const width = Number(readAttribute(attributes, 'width')) || 0
  const height = Number(readAttribute(attributes, 'height')) || 0
  // A decorative strip is technically an image and tells the reader nothing.
  if (width > 0 && width <= 2) return false
  if (height > 0 && height <= 2) return false
  if (/(^|\/)(ads?|advert|tracking|beacon)(\/|\.|-)/.test(lowered)) return false
  return true
}

/** The blocks of one article body, in the order they appear. */
/**
 * The best image URL in one tag's attributes, or null when there is none worth using.
 *
 * Every candidate is tried and the first one that survives the content check wins, rather
 * than the first one that is present. Chess.com is the reason: it puts a grey SVG
 * placeholder in `src` and the photograph in `data-src`, so reading `src` first gets the
 * placeholder, the placeholder is correctly rejected as decoration, and the article ends up
 * with no picture in it at all.
 */
function bestImageSource(attributes: string, baseUrl: string): string | null {
  const tag = `<img ${attributes}>`
  const candidates: string[] = [
    readAttribute(tag, 'data-src'),
    readAttribute(tag, 'data-original'),
    readAttribute(tag, 'data-lazy-src'),
    readAttribute(tag, 'src'),
  ]

  // `srcset` is a comma-separated list with a width on each entry; the widest is the one
  // worth showing, and the first is usually the smallest.
  const srcset = readAttribute(tag, 'srcset')
  if (srcset) {
    const widest = srcset
      .split(',')
      .map((entry) => entry.trim().split(/\s+/))
      .filter((parts) => parts.length === 2)
      .sort((a, b) => Number(b[1].replace(/[wx]/gi, '')) - Number(a[1].replace(/[wx]/gi, '')))[0]
    if (widest) candidates.unshift(widest[0])
  }

  for (const candidate of candidates) {
    const absolute = absoluteUrl(candidate, baseUrl)
    if (absolute && isContentImage(absolute, tag)) return absolute
  }
  return null
}

/** Pulls the picture out of a `<figure>`. */
function imageFromFigure(figureHtml: string, baseUrl: string): { src: string; alt: string } | null {
  const match = /<img\b([^>]*)>/i.exec(figureHtml)
  if (!match) return null
  const src = bestImageSource(match[1], baseUrl)
  if (!src) return null
  return { src, alt: readAttribute(`<img ${match[1]}>`, 'alt') }
}

function toBlocks(body: string, baseUrl: string): ArticleBlock[] {
  const blocks: ArticleBlock[] = []
  let pendingCaption: string | null = null

  // One pass over the body's block-level elements. Captions are read inside the same pass
  // and attached to the picture above them rather than shown on their own, because a caption
  // with no picture next to it is a line of text with no subject.
  const pattern =
    /<(figure|blockquote|h[1-4]|p|img)\b([^>]*)>([\s\S]*?)(?:<\/\1>|(?=<(?:figure|blockquote|h[1-4]|p|img)\b)|$)/gi
  let match: RegExpExecArray | null

  while ((match = pattern.exec(body)) !== null) {
    const tag = match[1].toLowerCase()
    const attributes = match[2]
    const content = match[3]

    if (tag === 'figure') {
      // The picture and its caption live together here, so the figure is opened up rather
      // than skipped: skipping it would drop the photograph, which is most of what these
      // articles have to show.
      const figureCaption = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(content)
      const caption = figureCaption ? stripMarkup(figureCaption[1]) || null : null
      const image = imageFromFigure(content, baseUrl)
      if (image) {
        blocks.push({ type: 'image', src: image.src, alt: image.alt, caption: caption ?? undefined })
        pendingCaption = null
      } else {
        // No usable picture: the caption is the only thing here worth keeping.
        pendingCaption = caption
      }
      continue
    }

    if (tag === 'img') {
      const src = bestImageSource(attributes, baseUrl)
      if (src) {
        blocks.push({
          type: 'image',
          src,
          alt: readAttribute(`<img ${attributes}>`, 'alt'),
          caption: pendingCaption ?? undefined,
        })
        pendingCaption = null
      }
      continue
    }

    const text = stripMarkup(content)
    if (!text || text.length < 2) continue
    if (pendingCaption) {
      // A caption with no picture after it. Kept as text rather than dropped.
      blocks.push({ type: 'paragraph', text: pendingCaption })
      pendingCaption = null
    }

    if (tag === 'blockquote') blocks.push({ type: 'quote', text })
    else if (tag[0] === 'h') blocks.push({ type: 'heading', text })
    else blocks.push({ type: 'paragraph', text })
  }

  return blocks
}

/**
 * The publisher's byline, from the places they put one.
 *
 * The Open Graph `author` value is checked last and is usually a profile URL rather than a
 * name — The Guardian sets it to `https://www.theguardian.com/profile/leonardbarden` — so a
 * value that looks like a link is refused rather than shown to a reader as a byline.
 */
function readByline(html: string): string | null {
  const pattern =
    /<(?:span|p|div|a)[^>]*(?:class|rel)=["'][^"']*(?:author|byline)[^"']*["'][^>]*>([\s\S]{0,200}?)<\//i
  const match = pattern.exec(html)
  const visible = match ? stripMarkup(match[1]) : ''
  // A link reading "More from TarjeiJS" is a navigation label that happens to sit in a
  // class called `author`, and printing it under the headline as the writer's name would
  // be wrong in a way a reader would not think to question.
  const looksLikeNavigation = /^(more|read|related|share|follow|about|all)\b/i.test(visible)
  if (visible && visible.length <= 120 && !/^https?:\/\//i.test(visible) && !looksLikeNavigation) {
    return visible
  }

  for (const property of ['article:author', 'og:article:author', 'author']) {
    const value = readMeta(html, property)
    if (value && !/^https?:\/\//i.test(value) && value.length <= 120) return value
  }
  return null
}

/**
 * Scrapes one article page.
 *
 * `sourceId` picks the per-publisher selector; pass an id that is not in
 * `SOURCE_SELECTORS` and the generic descent is used instead, which is the path any future
 * publisher will take.
 */
export function extractArticle(html: string, pageUrl: string, sourceId: string): ScrapedArticle {
  const cleaned = removeChrome(html)
  const selectors = SOURCE_SELECTORS[sourceId] ?? []

  let body = ''
  for (const selector of selectors) {
    // A selector is either an attribute fragment (`data-gu-name="body"`) or a bare class
    // or id name. Both are matched against the opening tag as written, so a site that
    // ships `post-view-content--wide` is found by `post-view-content`.
    const spans = findElements(cleaned, ['div', 'article', 'section'])
      .filter((span) => attributesOf(cleaned, span).includes(selector))

    let best: Span | null = null
    let bestScore = 0
    for (const span of spans) {
      const fragment = cleaned.slice(span.start, span.end)
      const score = articleScore(fragment)
      if (score > bestScore) {
        bestScore = score
        best = span
      }
    }
    // Below roughly two sentences this is a wrapper or a promo box, not the article.
    if (best && bestScore > 300) {
      body = cleaned.slice(best.start, best.end)
      break
    }
  }

  if (!body) body = narrowToContent(cleaned)

  const source = NEWS_SOURCE_BY_ID[sourceId]
  const title =
    readMeta(cleaned, 'og:title') ||
    readMeta(cleaned, 'twitter:title') ||
    stripMarkup(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(cleaned)?.[1] ?? '') ||
    stripMarkup(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '') ||
    source?.name ||
    ''

  return {
    title,
    heroImage: readHeroImage(cleaned, pageUrl, body),
    blocks: toBlocks(body, pageUrl),
    byline: readByline(cleaned),
    publishedAt: readPublishedAt(html),
  }
}

/** How long any one page has to answer before it is written off. */
const FETCH_TIMEOUT_MS = 12000

/**
 * Fetches and scrapes one article.
 *
 * The user agent is not decoration: several of these publishers answer a request without
 * one with a consent page rather than a 403, which would scrape as an article with no body
 * and be stored as though it were the real thing.
 */
export async function scrapeArticle(
  pageUrl: string,
  sourceId: string
): Promise<ScrapedArticle> {
  let response: Response
  try {
    response = await fetch(pageUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      redirect: 'follow',
      cache: 'no-store',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
  } catch (cause) {
    throw new ArticleScrapeError('The publisher could not be reached.')
  }

  if (!response.ok) {
    throw new ArticleScrapeError(`The publisher answered ${response.status}.`)
  }

  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('html')) {
    throw new ArticleScrapeError('The publisher did not return a web page.')
  }

  return extractArticle(await response.text(), pageUrl, sourceId)
}