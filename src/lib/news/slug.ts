import { createHash } from 'crypto'
import type { StoredArticle } from './store'

/**
 * URLs for articles.
 *
 * A story has to have an address of its own rather than linking out, and that address has to
 * survive being copied into a message and opened tomorrow. The slug is built from the last
 * part of the article's own URL, so it reads as something about the story rather than as an
 * identifier, with a short hash on the end so two publishers cannot collide on a headline
 * slug — three of these sites will eventually both call something "round one".
 */

/** Long enough that a collision is not worth worrying about, short enough to type. */
const HASH_LENGTH = 8

/** Trims a URL path segment down to something that belongs in an address bar. */
function slugifySegment(segment: string): string {
  return segment
    .toLowerCase()
    .replace(/\.[a-z0-9]{1,6}$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '')
}

/**
 * The slug for one article.
 *
 * Derived from the article's key, which is its canonical link, so the same article always
 * gets the same address no matter which feed it arrived on or how the list is stored.
 */
export function slugFor(key: string): string {
  let lastSegment = ''
  try {
    const path = new URL(key).pathname
    const segments = path.split('/').filter(Boolean)
    lastSegment = segments[segments.length - 1] ?? ''
  } catch {
    // A key that is not a URL — only possible for a feed that gave a title-only item. The
    // hash still identifies it, so the slug is shorter but not ambiguous.
    lastSegment = key
  }

  const readable = slugifySegment(lastSegment)
  const hash = createHash('sha1').update(key).digest('hex').slice(0, HASH_LENGTH)
  return readable ? `${readable}-${hash}` : hash
}

/**
 * The key an article with this slug had.
 *
 * The hash is checked against every known key rather than decoded, because the readable
 * half of a slug is for people and the hash is what identifies the article. There are a few
 * hundred keys at most, so trying each one is a rounding error against the file read that
 * comes before it — and it is exact, which trying to decode the slug would not be.
 */
export function keyForSlug(slug: string, knownKeys: Iterable<string>): string | null {
  for (const key of knownKeys) {
    if (slugFor(key) === slug) return key
  }
  return null
}

/** Finds the stored article a slug refers to. */
export function articleForSlug(
  slug: string,
  articles: StoredArticle[]
): StoredArticle | null {
  return articles.find((article) => slugFor(article.key) === slug) ?? null
}