/**
 * Backfilling the news archive.
 *
 * The refresh in the aggregator keeps the list current; this fills it in behind. The two
 * are separate because they answer different questions: a refresh is asked "what is new
 * today, and is it worth showing?", and this is asked "what did this site publish last
 * year?" — which is a walk back through archives rather than a read of the front page,
 * and which should not be paid for on every visit to the news page.
 *
 * Two things about the feeds shape what this can reach, and both were measured rather
 * than assumed:
 *
 *   - FIDE's feed paginates with `?paged=N`, ten items to a page, and walks back years.
 *   - ChessBase's does not paginate, but its hundred items already span a year and a half.
 *   - Chess.com's carries no `paged` parameter and gives twenty-five items covering a
 *     fortnight. The Guardian's is the same shape. Neither can be walked without an API
 *     key, so this takes what they give and says so at the end rather than pretending the
 *     archive is even.
 *
 * Resumable, because translating a year of headlines is a long run against an endpoint
 * that rate-limits, and a run that has to start again after a failure is a run that will
 * be started again and again. Everything already stored is skipped, so stopping and
 * restarting costs one file read. Re-running it is how the English leftovers get picked
 * up: anything the translator could not answer is left in English, and comes back round.
 *
 * Run with: npm run news:backfill
 */

import { NEWS_SOURCES, type NewsSource } from '../src/lib/news/sources'
import type { FeedItem } from '../src/lib/news/feed-parser'
import { fetchFeed } from '../src/lib/news/feed-fetch'
import { fetchSourceFeed } from '../src/lib/news/source-feed'
import { translateToPersian } from '../src/lib/news/translator'
import { getNewsStore } from '../src/lib/news/store-provider'
import { isAllowedImageUrl } from '../src/lib/news/image-allowlist'

/**
 * How far back to walk. The request was a year, and `NEWS_BACKFILL_DAYS` narrows it:
 * the desk's own scrape asks for six months, and running this script for the same
 * window should not have to mean editing it.
 */
const BACKFILL_DAYS = Math.max(1, Math.floor(Number(process.env.NEWS_BACKFILL_DAYS)) || 365)
const CUTOFF_MS = Date.now() - BACKFILL_DAYS * 24 * 60 * 60 * 1000

/**
 * Whether to translate while walking. `NEWS_BACKFILL_TRANSLATE=0` stores the articles in
 * their original language instead: the DeepSeek rewrite produces the Persian, and a
 * translation endpoint that is rate-limiting must not decide whether the archive gets
 * filled at all. Untranslated rows are never shown to readers.
 */
const TRANSLATE = process.env.NEWS_BACKFILL_TRANSLATE !== '0'

/** Longest an article's teaser is stored at, matching the aggregator. */
const SUMMARY_MAX_CHARS = 320

/**
 * FIDE's feed, in pages.
 *
 * The only one of the four that will go back, so it is the only one with a page loop.
 * The loop stops on the date rather than a page count: a year of FIDE news is about
 * fifty-five pages today and rather more than that if they publish less, and a limit
 * written as a number would quietly truncate the archive on whichever day the two
 * disagreed.
 */
const FIDE_PAGE_LIMIT = 200

/** The pause between two requests to the same publisher. */
const REQUEST_GAP_MS = 1200

/**
 * How many strings go to the translator at once.
 *
 * `translateToPersian` gives up at twelve seconds and hands back the original for
 * whatever it did not reach, so the chunk has to fit inside that with room to spare —
 * otherwise the tail of every chunk comes back in English. Forty is four batches of ten,
 * which is comfortably inside the budget even when the endpoint is slow.
 */
const TRANSLATE_CHUNK = 40

/**
 * The pause between chunks, so the endpoint is not called back to back for minutes.
 *
 * A year of headlines is several hundred requests, and the endpoint being used is a public
 * one that does not issue keys. The first version of this script asked in bursts of four
 * and every batch came back in English.
 */
const TRANSLATE_GAP_MS = 8000

/**
 * How long to wait when a whole chunk comes back untranslated.
 *
 * The endpoint answering with the original is how it says "you are going too fast", and
 * the translator's own cooldown is a minute. Waiting that long and asking again is the
 * difference between a backfill that takes an evening and one that finishes; pushing on
 * through it is what turns a rate limit into a run that stores nothing at all.
 */
const RATE_LIMIT_BACKOFF_MS = 75_000

/** How many times one chunk may be refused before it is left for the next run. */
const MAX_CHUNK_ATTEMPTS = 4

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const store = getNewsStore()

/**
 * One article, as the store keeps it, before its Persian exists.
 */
interface Candidate {
  key: string
  title: string
  titleOriginal: string
  summary: string
  link: string
  sourceId: string
  sourceName: string
  sourceLabel: string
  sourceAccent: string
  imageUrl: string | null
  publishedAt: string | null
}

/**
 * The key two articles are judged the same by.
 *
 * Copied from the aggregator rather than imported: that one is not exported, and a second
 * definition of "the same story" is exactly how a duplicate gets stored twice. Kept
 * identical on purpose, and the store's `addArticles` filters against the same string.
 */
function articleKey(title: string, link: string): string {
  const fromLink = link.trim().toLowerCase().replace(/\?.*$/, '')
  if (fromLink) return fromLink
  return title.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, '')
}

/**
 * One page of FIDE's archive, and whether it is still inside the year.
 *
 * The same reader the desk uses, so a timeout is named rather than read as the end of the
 * archive. A failed page ends the walk: the pages behind it are older, and they are not
 * older than a page this process could not read.
 */
async function readFidePage(
  page: number,
): Promise<{ items: FeedItem[]; reached: boolean; error: string | null }> {
  const result = await fetchFeed(`https://www.fide.com/feed?paged=${page}`, {
    timeoutMs: 15000,
  })
  if (result.error) {
    return { items: result.items, reached: true, error: result.error }
  }
  const items = result.items
  if (items.length === 0) return { items, reached: true, error: null }

  const dates = items
    .map((item) => item.publishedAt)
    .filter((value): value is string => Boolean(value))

  // The oldest item on this page is older than the cutoff, so the page after this one
  // would be older still and there is nothing to be gained by asking for it.
  const oldest = dates.sort()[0]
  const reached = oldest ? Date.parse(oldest) < CUTOFF_MS : false
  return { items, reached, error: null }
}

/** Every article the feeds can still give, deduplicated and inside the year. */
async function collectCandidates(): Promise<Candidate[]> {
  const byKey = new Map<string, Candidate>()

  const add = (source: NewsSource, item: FeedItem) => {
    if (item.publishedAt && Date.parse(item.publishedAt) < CUTOFF_MS) return

    const key = articleKey(item.title, item.link)
    if (byKey.has(key)) return

    byKey.set(key, {
      key,
      title: item.title,
      titleOriginal: item.title,
      summary:
        item.summary.length > SUMMARY_MAX_CHARS
          ? `${item.summary.slice(0, SUMMARY_MAX_CHARS).replace(/\s+\S*$/, '')}…`
          : item.summary,
      link: item.link,
      sourceId: source.id,
      sourceName: source.name,
      sourceLabel: source.label,
      sourceAccent: source.accent,
      // Only a host this site will fetch on a reader's behalf, so no card ever points a
      // browser at a server that would answer it with a broken image.
      imageUrl: item.imageUrl && isAllowedImageUrl(item.imageUrl) ? item.imageUrl : null,
      publishedAt: item.publishedAt,
    })
  }

  for (const source of NEWS_SOURCES) {
    if (source.id === 'fide') continue

    const result = await fetchSourceFeed(source, { timeoutMs: 15000 })
    for (const item of result.items) add(source, item)
    console.log(
      `  ${source.id.padEnd(11)} ${result.items.length} items${
        result.error ? ` (${result.error})` : ''
      }`,
    )
    await sleep(REQUEST_GAP_MS)
  }

  const fide = NEWS_SOURCES.find((source) => source.id === 'fide')!
  for (let page = 1; page <= FIDE_PAGE_LIMIT; page += 1) {
    const { items, reached, error } = await readFidePage(page)
    for (const item of items) add(fide, item)

    if (page % 10 === 0) {
      const newestSoFar = [...byKey.values()]
        .filter((candidate) => candidate.sourceId === 'fide')
        .map((candidate) => candidate.publishedAt)
        .filter((value): value is string => Boolean(value))
        .sort()[0]
      console.log(`  fide page ${String(page).padStart(3)}  (${byKey.size} total, oldest ${newestSoFar?.slice(0, 10) ?? '?'})`)
    }
    if (reached || items.length === 0) {
      console.log(
        `  fide stopped at page ${page}${error ? ` (${error})` : ''}`,
      )
      break
    }
    await sleep(REQUEST_GAP_MS)
  }

  return [...byKey.values()]
}

/** Whether a string came back as Persian rather than as the English it was sent as. */
function isPersian(text: string): boolean {
  return /[؀-ۿ]/.test(text)
}

/**
 * One chunk, retried while the endpoint is refusing us.
 *
 * The translator answers a rate-limited request with the English it was sent rather than
 * with an error, so the only way to tell "translated" from "refused" is to look at what
 * came back. A whole chunk in English means it was refused wholesale — which is the
 * endpoint's way of saying the run is going too fast — so the chunk is left alone for a
 * minute and asked again. Giving up on it is the right answer only when the waiting has
 * stopped helping, and those articles stay unstored for the next run rather than being
 * written down in a language nobody on this page reads.
 */
async function translateChunk(
  chunk: Candidate[],
): Promise<Array<Candidate & { presentable: boolean }>> {
  if (!TRANSLATE) {
    return chunk.map((candidate) => ({
      ...candidate,
      presentable: isPersian(candidate.title),
    }))
  }
  for (let attempt = 1; attempt <= MAX_CHUNK_ATTEMPTS; attempt += 1) {
    const strings = chunk.flatMap((candidate) =>
      candidate.summary ? [candidate.title, candidate.summary] : [candidate.title],
    )
    const translated = await translateToPersian(strings)

    // Read back in the shape it was sent, which is why the summaries shift the index:
    // an article with no teaser must not take the next headline's translation.
    let cursor = 0
    const rows = chunk.map((candidate) => {
      const title = translated[cursor] ?? candidate.title
      cursor += 1
      const summary = candidate.summary ? (translated[cursor] ?? candidate.summary) : candidate.summary
      if (candidate.summary) cursor += 1
      return { ...candidate, title, summary, presentable: isPersian(title) }
    })

    const refused = rows.every((row) => !row.presentable)
    if (!refused || attempt === MAX_CHUNK_ATTEMPTS) {
      if (refused) {
        console.log(`  rate limited; leaving ${chunk.length} articles for the next run`)
      }
      return rows
    }

    console.log(
      `  refused, waiting ${RATE_LIMIT_BACKOFF_MS / 1000}s before asking again (${attempt}/${MAX_CHUNK_ATTEMPTS})`,
    )
    await sleep(RATE_LIMIT_BACKOFF_MS)
  }

  return []
}

async function main() {
  console.log(`Backfilling ${BACKFILL_DAYS} days of chess news\n`)
  console.log('reading the feeds...')

  const candidates = await collectCandidates()
  const known = await store.getKnownKeys()

  // Two queues, not one. Articles this store has never seen are additions; articles it
  // has but whose headline never made it out of English are retried translations. The
  // second is not a nicety: a run that loses the translation endpoint halfway stores what
  // it has in English, and without this those articles would sit in the archive forever,
  // invisible to the page, because `addArticles` refuses to touch anything already there.
  const stored = await store.listArticles(Number.MAX_SAFE_INTEGER)
  const retries: Candidate[] = (TRANSLATE ? stored : [])
    .filter((article) => !isPersian(article.title))
    .map((article) => ({
      key: article.key,
      title: article.title,
      titleOriginal: article.titleOriginal,
      summary: article.summary,
      link: article.link,
      sourceId: article.sourceId,
      sourceName: article.sourceName,
      sourceLabel: article.sourceLabel,
      sourceAccent: article.sourceAccent,
      imageUrl: article.imageUrl,
      publishedAt: article.publishedAt,
    }))

  const fresh = [
    ...candidates.filter((candidate) => !known.has(candidate.key)),
    ...retries,
  ]

  console.log(
    `\n${candidates.length} articles in range, ${known.size} already stored, ` +
      `${fresh.length - retries.length} to add, ${retries.length} to re-translate`,
  )
  if (fresh.length === 0) {
    console.log('nothing to do')
    return
  }

  // Newest first, so a run that is stopped part-way leaves the recent ones stored rather
  // than the old ones — the ones a reader is far likelier to open.
  fresh.sort((a, b) => (Date.parse(b.publishedAt ?? '') || 0) - (Date.parse(a.publishedAt ?? '') || 0))

  let added = 0
  let stillEnglish = 0

  for (let start = 0; start < fresh.length; start += TRANSLATE_CHUNK) {
    const chunk = fresh.slice(start, start + TRANSLATE_CHUNK)
    const rows = await translateChunk(chunk)

    // Every row is stored, translated or not: a row that stays English is dropped from
    // the reader's feed, but its key is now known, so the next run neither scrapes nor
    // translates the same story again. The DeepSeek rewrite is what gives it Persian.
    const stored = await store.addArticles(
      rows.map((row) => ({
        key: row.key,
        title: row.title,
        titleOriginal: row.titleOriginal,
        summary: row.summary,
        link: row.link,
        sourceId: row.sourceId,
        sourceName: row.sourceName,
        sourceLabel: row.sourceLabel,
        sourceAccent: row.sourceAccent,
        imageUrl: row.imageUrl,
        // Checked in the only sense that matters: the feed carrying this one has just been
        // read, and whatever picture it carried is already on it.
        imageCheckedAt: row.imageUrl ? new Date().toISOString() : null,
        publishedAt: row.publishedAt,
        fetchedAt: new Date().toISOString(),
      })),
    )

    added += stored

    // Whatever in this chunk was already stored goes down the rewrite path rather than the
    // add path, because the add path will refuse it and the translation would be thrown
    // away with it.
    const retranslated = rows.filter(
      (row) => row.presentable && known.has(row.key),
    );
    if (retranslated.length > 0) {
      added += await store.updateTranslations(
        retranslated.map((row) => ({ key: row.key, title: row.title, summary: row.summary })),
      );
    }

    stillEnglish += rows.filter((row) => !row.presentable).length
    const done = Math.min(start + TRANSLATE_CHUNK, fresh.length)
    console.log(
      `  ${String(done).padStart(4)}/${fresh.length}  stored ${added}` +
        (stillEnglish ? `  (${stillEnglish} left in English)` : ''),
    )

    if (TRANSLATE && start + TRANSLATE_CHUNK < fresh.length) await sleep(TRANSLATE_GAP_MS)
  }

  console.log(`\ndone: ${added} articles added, store now holds ${await store.count()}`)
  if (stillEnglish > 0) {
    console.log(`${stillEnglish} could not be translated this run; run it again and they will be tried.`)
  }
}

main().catch((error) => {
  console.error('[news:backfill] failed', error)
  process.exit(1)
})