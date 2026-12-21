import { readFile, writeFile, mkdir, rename, readdir } from 'fs/promises'
import { existsSync } from 'fs'
import { createHash } from 'crypto'
import path from 'path'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { resolveNewsBackend } from './backend'
import type { ArticleBlock } from './article-scraper'

/**
 * Scraped article bodies, one record each.
 *
 * A separate store from the article list, and one record per body, for two reasons
 * that both matter:
 *
 *   - Size. A body is a few thousand words. Keeping them beside the list would mean the
 *     list is rewritten in full every time someone opens an article, so reading one
 *     story costs a write proportional to the size of the entire archive.
 *   - Shape. The list is metadata and is asked "what are the newest forty?"; a body is
 *     asked "give me this one". Different questions, and they do not belong in one file.
 *
 * Two backends, chosen together with the article list by `resolveNewsBackend`: files
 * under `.news-data/bodies` on a machine with a disk, and the hosted database's
 * `news_article_originals` table otherwise. The database is what lets the administrator's
 * laptop scrape while the Arvan server serves the result: a body on the laptop's disk is
 * a body the reader's server cannot open.
 */

const DATA_DIR = path.resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.NEWS_DATA_DIR ?? '.news-data')
const BODY_DIR = path.join(DATA_DIR, 'bodies')

const ORIGINAL_TABLE = 'news_article_originals'
/** PostgREST caps a response at 1000 rows; key lists stay well below that. */
const KEY_BATCH_SIZE = 100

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

/** The body of one article, or null when it has not been stored yet. */
export async function readArticleBody(key: string): Promise<StoredArticleBody | null> {
  return resolveNewsBackend() === 'supabase' ? readSupabaseBody(key) : readDiskBody(key)
}

/** Keeps a body, replacing any earlier one. */
export async function writeArticleBody(key: string, body: StoredArticleBody): Promise<void> {
  if (resolveNewsBackend() === 'supabase') {
    await writeSupabaseBody(key, body)
    return
  }
  await writeDiskBody(key, body)
}

/**
 * Hero pictures for the given articles, where a stored body has one.
 *
 * The feed calls this to give cards a picture, and only needs that one field. Reading
 * whole bodies for every card would be a few megabytes per page from the database, so
 * the database keeps the picture in its own column and this asks for just that. The
 * disk backend reads each file because a file is cheap and already local.
 */
export async function readArticleHeroImages(keys: string[]): Promise<Map<string, string>> {
  return resolveNewsBackend() === 'supabase'
    ? readSupabaseHeroImages(keys)
    : readDiskHeroImages(keys)
}

/** How many bodies are stored, so the page can say how much has been kept. */
export async function countArticleBodies(): Promise<number> {
  if (resolveNewsBackend() === 'supabase') {
    const table = supabaseTable()
    if (!table) return 0
    const { count, error } = await table.select('key', { count: 'exact', head: true })
    if (error) return 0
    return count ?? 0
  }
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

// ---------------------------------------------------------------------------
// Disk
// ---------------------------------------------------------------------------

/**
 * The filename for one article.
 *
 * Hashed rather than derived from the URL so that the name is always a safe filename: a key
 * is a URL, and URLs contain slashes, colons and query strings.
 */
function bodyFile(key: string): string {
  return path.join(BODY_DIR, `${createHash('sha1').update(key).digest('hex')}.json`)
}

/**
 * Writes are serialised through this chain.
 *
 * Two writers at once would otherwise both read a file, each change its own copy, and
 * each write the whole thing back. A single process is the whole problem, and the chain
 * makes each write wait for the one before it.
 */
let writeQueue: Promise<unknown> = Promise.resolve()

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(work, work)
  writeQueue = next.catch(() => undefined)
  return next
}

async function readDiskBody(key: string): Promise<StoredArticleBody | null> {
  try {
    const raw = await readFile(bodyFile(key), 'utf-8')
    return parseStoredBody(JSON.parse(raw) as unknown)
  } catch {
    // No body yet, or one that cannot be read. Both mean the same thing to the caller:
    // scrape it again.
    return null
  }
}

async function writeDiskBody(key: string, body: StoredArticleBody): Promise<void> {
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

async function readDiskHeroImages(keys: string[]): Promise<Map<string, string>> {
  const heroes = new Map<string, string>()
  await Promise.all(
    keys.map(async (key) => {
      const body = await readDiskBody(key)
      if (body?.heroImage) heroes.set(key, body.heroImage)
    }),
  )
  return heroes
}

// ---------------------------------------------------------------------------
// Supabase
// ---------------------------------------------------------------------------

interface BodyResult {
  data: unknown
  error: { message: string } | null
  count?: number | null
}

interface BodySelect extends PromiseLike<BodyResult> {
  eq(column: string, value: string): BodySelect
  in(column: string, values: string[]): BodySelect
  maybeSingle(): PromiseLike<{ data: unknown; error: { message: string } | null }>
}

interface BodyTable {
  select(columns: string, options?: { count?: 'exact'; head?: boolean }): BodySelect
  upsert(row: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }>
}

function supabaseTable(): BodyTable | null {
  const client = getSupabaseAdmin()
  if (!client) return null
  return client.from(ORIGINAL_TABLE as never) as unknown as BodyTable
}

async function readSupabaseBody(key: string): Promise<StoredArticleBody | null> {
  const table = supabaseTable()
  if (!table) return null
  const { data, error } = await table.select('body').eq('key', key).maybeSingle()
  if (error || !data) return null
  return parseStoredBody((data as { body?: unknown }).body)
}

async function writeSupabaseBody(key: string, body: StoredArticleBody): Promise<void> {
  const table = supabaseTable()
  if (!table) {
    throw new Error('Supabase is not configured; the article body was not stored.')
  }
  const { error } = await table.upsert({
    key,
    body,
    hero_image: body.heroImage ?? null,
    updated_at: new Date().toISOString(),
  })
  if (error) throw new Error(error.message)
}

async function readSupabaseHeroImages(keys: string[]): Promise<Map<string, string>> {
  const heroes = new Map<string, string>()
  const table = supabaseTable()
  if (!table || keys.length === 0) return heroes

  for (let index = 0; index < keys.length; index += KEY_BATCH_SIZE) {
    const chunk = keys.slice(index, index + KEY_BATCH_SIZE)
    const { data, error } = await table.select('key, hero_image').in('key', chunk)
    if (error || !Array.isArray(data)) continue
    for (const row of data as Array<{ key: string; hero_image: string | null }>) {
      if (row.hero_image) heroes.set(row.key, row.hero_image)
    }
  }
  return heroes
}

/** One shape for both backends: a JSON blob is only a body if its blocks are a list. */
function parseStoredBody(value: unknown): StoredArticleBody | null {
  if (!value || typeof value !== 'object') return null
  const parsed = value as StoredArticleBody
  if (!Array.isArray(parsed.blocks)) return null
  return parsed
}
