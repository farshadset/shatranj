/**
 * Turning HTML into text.
 *
 * Shared by the feed reader and the article scraper, which are the same problem at two
 * sizes: a feed summary is a handful of paragraphs with markup around them, and an article
 * is a few thousand words with a navigation bar, a sidebar and a cookie banner around them.
 * Both want the same thing, which is the characters a reader would see.
 */

/**
 * The entities a feed is allowed to use literally.
 *
 * Ordered by length rather than alphabetically because `&amp;` has to be decoded last: it
 * is the one that produces a `&` in the output, and decoding it first would then turn the
 * `&` of an `&#39;` into a broken entity.
 */
const NAMED_ENTITIES: Array<[string, string]> = [
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&apos;', "'"],
  ['&nbsp;', ' '],
  // The HTML names that turn up in running article text. Not the whole list of 250: these
  // are the ones these publishers actually emit, and a full table would be a large amount
  // of code for characters that would never appear. Anything else is left as written, which
  // shows up as `&euro;` in a sentence rather than as a missing character.
  ['&euro;', '€'],
  ['&pound;', '£'],
  ['&ldquo;', '“'],
  ['&rdquo;', '”'],
  ['&lsquo;', '‘'],
  ['&rsquo;', '’'],
  ['&ndash;', '–'],
  ['&mdash;', '—'],
  ['&hellip;', '…'],
  ['&laquo;', '«'],
  ['&raquo;', '»'],
  ['&times;', '×'],
  ['&deg;', '°'],
  ['&middot;', '·'],
  ['&bull;', '•'],
  ['&copy;', '©'],
  ['&reg;', '®'],
  ['&trade;', '™'],
  ['&amp;', '&'],
]

/**
 * Turns the escaped text inside a tag back into the characters the publisher meant.
 *
 * Numeric entities handled too, since feeds and articles use them for punctuation (`&#39;`
 * for an apostrophe is near-universal) and a title that reads `world&#39;s` is a title with
 * a typo in it.
 */
export function decodeEntities(input: string): string {
  let decoded = input.replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
    safeFromCodePoint(parseInt(hex, 16))
  )
  decoded = decoded.replace(/&#(\d+);/g, (_, digits: string) =>
    safeFromCodePoint(parseInt(digits, 10))
  )
  for (const [entity, character] of NAMED_ENTITIES) {
    decoded = decoded.split(entity).join(character)
  }
  return decoded
}

/**
 * A code point outside Unicode's range is a malformed entity rather than a reason to stop.
 *
 * `String.fromCodePoint` throws on those, and one bad entity would otherwise take the
 * whole feed down.
 */
function safeFromCodePoint(codePoint: number): string {
  if (!Number.isFinite(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return ''
  try {
    return String.fromCodePoint(codePoint)
  } catch {
    return ''
  }
}

/**
 * Plain text out of a fragment of HTML.
 *
 * Left as markup it would either render as source code or blow the card open, so the tags
 * come out and the leftover whitespace is squeezed.
 *
 * Block-level closing tags become spaces rather than nothing, because two sentences run
 * together with no space between them read as one.
 */
export function stripMarkup(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<\/(p|div|li|h[1-6]|blockquote|figcaption|tr)>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The text of a fragment with whitespace left alone at the edges.
 *
 * Used when deciding whether a container holds the article: a length measured on squeezed
 * text is the number a reader would recognise, and one measured on indented markup is not.
 */
export function textLength(html: string): number {
  return html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().length
}