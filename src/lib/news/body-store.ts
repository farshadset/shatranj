import { readFile, writeFile, mkdir, rename, readdir } from 'fs/promises'
import { existsSync } from 'fs'
import { createHash } from 'crypto'
import path from 'path'
import type { ArticleBlock } from './article-scraper'

/**
 * Scraped article bodies, one file each.
 *
 * A separate store from the article list, and a directory rather than one file, for two
 * reasons that both matter:
 *
 *   - Size. A body is a few thousand words. Keeping them beside the list would mean the
 *     list file is rewritten in full every time someone opens an article, so reading one
 *     story costs a write proportional to the size of the entire archive.
 *   - Shape. The list is metadata and is asked "what are the newest forty?"; a body is
 *     asked "give me this one". Different questions, and they do not belong in one file.
 *
 * The filename is a hash of the article's key, so the mapping from an article to its body
 * needs no index and a key containing a slash or a colon cannot escape the directory.
 */

const DATA_DIR = path.resolve(process.cwd(), process.env.NEWS_DATA_DIR ?? '.news-data')
const BODY_DIR = path.join(DATA_DIR, 'bodies')

/** The blocks of one scraped article, as stored. */
export interface StoredArticleBody {
  /** ISO 8601, for the page's own byline. */
  scrapedAt: string
  /** The headline as the publisher wrote it, before translation. */
  title: string
  heroImage: string | null
  /** The article as the publisher wrote it, in English. */
  blocks: ArticleBlock[]
  byline: string | null
  publishedAt: string | null

  /**
   * The Persian headline and body, once they have been translated.
   *
   * Absent until a translation has actually succeeded. The scraper runs once per article,
   * but the translator runs every time the article is opened on a process that has not
   * translated it before — and a fresh process is every deployment, every restart, and every
   * serverless cold start. Storing the result here is what makes the second open free
   * rather than repeating the work.
   *
   * Absent rather than empty when translation fails, so a failure is retried on the next
   * open rather than being written to disk as if it were the answer.
   */
  titleFa?: string
  blocksFa?: ArticleBlock[]
  /** ISO 8601, for saying when the translation was made. */
  translatedAt?: string
}

/**
 * The filename for one article.
 *
 * Hashed rather than derived from the URL so that the name is always a safe filename: a key
 * is a URL, and URLs contain slashes, colons and query strings.
 */
function bodyFile(key: string): string {
  return path.join(BODY_DIR, `${createHash('sha1').update(key).digest('hex')}.json`)
}

let writeQueue: Promise<unknown> = Promise.resolve()

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(work, work)
  writeQueue = next.catch(() => undefined)
  return next
}

/** The stored body of an article, or null when it has not been scraped yet. */
export async function readArticleBody(key: string): Promise<StoredArticleBody | null> {
  try {
    const raw = await readFile(bodyFile(key), 'utf-8')
    const parsed = JSON.parse(raw) as StoredArticleBody
    if (!Array.isArray(parsed.blocks)) return null
    return parsed
  } catch {
    // No body yet, or one that cannot be read. Both mean the same thing to the caller:
    // scrape it again.
    return null
  }
}

/** Keeps a scraped body, replacing any earlier one. Written atomically. */
export async function writeArticleBody(key: string, body: StoredArticleBody): Promise<void> {
  await enqueue(async () => {
    if (!existsSync(BODY_DIR)) {
      await mkdir(BODY_DIR, { recursive: true })
    }
    const target = bodyFile(key)
    const temporary = `${target}.tmp`
    await writeFile(temporary, JSON.stringify(body), 'utf-8')
    await rename(temporary, target)
  })
}

/** How many bodies are stored, so the page can say how much has been kept. */
export async function countArticleBodies(): Promise<number> {
  try {
    const files = await readdir(BODY_DIR)
    return files.filter((file) => file.endsWith('.json')).length
  } catch {
    return 0
  }
}

/**
 * The URL for an article's body, for the not-yet-scraped case.
 *
 * Not a URL at all — there is nowhere to ask. This exists so a caller can tell "scrape
 * this" apart from "this has been scraped", and it is what makes a missing body a state
 * the page can render rather than a null it has to handle at every step.
 */
export const NO_BODY = null