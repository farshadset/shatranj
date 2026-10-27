/**
 * One batch of the news backfill, callable from the administrator's desk.
 *
 * The offline script (`scripts/backfill-news.mts`) walks a year of feeds with plenty of
 * pacing, because as a script nobody is waiting on it. The desk needs the same walk but
 * cannot have it: a single request that translates six months of headlines on Vercel's
 * Hobby plan is a request that dies at the ten-second wall with only half its work done.
 *
 * So this does exactly one piece of the walk per call, and the piece is idempotent:
 *
 *   1. read every feed (FIDE paginated, bounded), collecting articles inside the window;
 *   2. subtract what the store already holds — this is what makes it resumable. The all
 *      of it that is left is sorted newest-first and the top `BATCH_SIZE` go through the
 *      translator and into the store as drafts;
 *   3. report back how much is left. The desk keeps clicking the same endpoint until
 *      `remaining` is zero or the translator starts refusing, and no server state has to
 *      survive between the calls for any of it to work.
 *
 * Draft, always: `addArticles` stores `approved_at` null and nothing here touches it —
 * publication is the desk's decision, not the scraper's.
 */

import { NEWS_SOURCES, type NewsSource } from "./sources";
import { parseFeed, type FeedItem } from "./feed-parser";
import { translateToPersian } from "./translator";
import { getNewsStore } from "./store-provider";
import { isAllowedImageUrl } from "./image-allowlist";

/** How far back the desk's own scrape reaches. The request was six months. */
export const BACKFILL_DAYS = 180;

/**
 * Candidates handled per call: the newest unheld ones are translated and stored, and the
 * rest are left for the next click. One translation pass fits inside a serverless request
 * comfortably — below it the walk itself dominates.
 */
export const BATCH_SIZE = 30;

/**
 * The long-tail pages of FIDE's archive that one call may walk.
 *
 * Six months of FIDE news runs to roughly thirty pages, so this sees the whole direction
 * of the walk on a first call and is the only per-call cost that grows with history. The
 * command-line script buys the depth with minutes of pacing; the desk buys it with a
 * second click.
 */
export const FIDE_PAGE_LIMIT = 40;

const REQUEST_GAP_MS = 300;
const CUTOFF_MS = () => Date.now() - BACKFILL_DAYS * 24 * 60 * 60 * 1000;

/** Longest an article's teaser is stored at, matching the aggregator. */
const SUMMARY_MAX_CHARS = 320;

export interface BackfillOutcome {
  /** Candidates the feeds produced inside the window, before deduplicating against the store. */
  collected: number;
  /** Candidates this call carried to the translator. */
  processed: number;
  /** Of those, newly added rows. */
  stored: number;
  /** Of those, stored-but-untranslated rows that were retried. */
  retried: number;
  /** Candidates held back for the next call. */
  remaining: number;
  /**
   * Every sentence came back in the language it was sent: the translation endpoint is
   * refusing this pace. Nothing was lost, and nothing will be lost — the caller waits and
   * asks again, and the store holds what it already holds.
   */
  rateLimited: boolean;
}

/**
 * One article, as the store keeps it, before its Persian exists.
 */
interface Candidate {
  key: string;
  title: string;
  titleOriginal: string;
  summary: string;
  link: string;
  sourceId: string;
  sourceName: string;
  sourceLabel: string;
  sourceAccent: string;
  imageUrl: string | null;
  publishedAt: string | null;
}

const FEED_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (compatible; chillichess-news/1.0; +https://chillichess)",
  Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The key two articles are judged the same by, and deliberately the same string the
 * aggregator's own dedupe uses: an importer of it is not exported, and a second definition
 * of "the same story" is how a duplicate gets stored twice.
 */
function articleKey(title: string, link: string): string {
  const fromLink = link.trim().toLowerCase().replace(/\?.*$/, "");
  if (fromLink) return fromLink;
  return title.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, "");
}

async function readFeed(url: string): Promise<FeedItem[]> {
  try {
    const response = await fetch(url, {
      headers: FEED_HEADERS,
      redirect: "follow",
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) return [];
    return parseFeed(await response.text());
  } catch {
    return [];
  }
}

/**
 * The FIDE walk knows the store before it starts: a page whose every article is already
 * held ends the walk.
 *
 * This is what makes the desk's button cheap the second time around. FIDE's archive is
 * chronological, so a fully-known page is a statement about everything behind it — the
 * months of articles the desk saw last week, which are stored and would otherwise be
 * re-read page by page on every visit for nothing. New stories only ever arrive near the
 * top, and the walk stops on the page after the newest unknown one.
 */
async function readFideArchive(known: Set<string>): Promise<FeedItem[]> {
  const items: FeedItem[] = [];
  const cutoff = CUTOFF_MS();
  for (let page = 1; page <= FIDE_PAGE_LIMIT; page += 1) {
    const pageItems = await readFeed(`https://www.fide.com/feed?paged=${page}`);
    if (pageItems.length === 0) break;
    items.push(...pageItems);

    const fullyKnown = pageItems.every((item) =>
      known.has(articleKey(item.title, item.link)),
    );
    if (fullyKnown) break;

    const oldest = pageItems
      .map((item) => item.publishedAt)
      .filter((value): value is string => Boolean(value))
      .sort()[0];
    if (oldest && Date.parse(oldest) < cutoff) break;
    await sleep(REQUEST_GAP_MS);
  }
  return items;
}

/** Every article the feeds can still give, deduplicated and inside the window. */
async function collectCandidates(known: Set<string>): Promise<Candidate[]> {
  const cutoff = CUTOFF_MS();
  const byKey = new Map<string, Candidate>();

  const add = (source: NewsSource, item: FeedItem) => {
    if (item.publishedAt && Date.parse(item.publishedAt) < cutoff) return;
    const key = articleKey(item.title, item.link);
    if (byKey.has(key)) return;
    byKey.set(key, {
      key,
      title: item.title,
      titleOriginal: item.title,
      summary:
        item.summary.length > SUMMARY_MAX_CHARS
          ? `${item.summary.slice(0, SUMMARY_MAX_CHARS).replace(/\s+\S*$/, "")}…`
          : item.summary,
      link: item.link,
      sourceId: source.id,
      sourceName: source.name,
      sourceLabel: source.label,
      sourceAccent: source.accent,
      // Only a host this site will fetch on a reader's behalf, so no card ever points a
      // browser at a server that would answer it with a broken image.
      imageUrl:
        item.imageUrl && isAllowedImageUrl(item.imageUrl)
          ? item.imageUrl
          : null,
      publishedAt: item.publishedAt,
    });
  };

  for (const source of NEWS_SOURCES) {
    if (source.id === "fide") continue;
    for (const item of await readFeed(source.feedUrl)) add(source, item);
    await sleep(REQUEST_GAP_MS);
  }
  for (const item of await readFideArchive(known))
    add(NEWS_SOURCE_BY_ID_OR_THROW, item);

  return [...byKey.values()];
}

// `NEWS_SOURCES` is ordered with FIDE in it; resolving it by id keeps the one special
// case (its own pagination) out of the two paths above.
const NEWS_SOURCE_BY_ID_OR_THROW = (() => {
  const source = NEWS_SOURCES.find((entry) => entry.id === "fide");
  if (!source) throw new Error("FIDE source missing from sources list");
  return source;
})();

/** Whether a string came back as Persian rather than as the English it was sent as. */
function isPersian(text: string): boolean {
  return /[؀-ۿ]/.test(text);
}

export async function backfillNewsBatch(): Promise<BackfillOutcome> {
  const store = getNewsStore();
  // Known first, before the feeds: the walk above is the one that can shorten itself
  // with the knowledge, and the store's answer does not depend on what the feeds return.
  const known = await store.getKnownKeys();
  const candidates = await collectCandidates(known);

  const fresh = candidates
    .filter((candidate) => !known.has(candidate.key))
    .sort(
      (a, b) =>
        (Date.parse(b.publishedAt ?? "") || 0) -
        (Date.parse(a.publishedAt ?? "") || 0),
    );

  // Untranslated rows picked up on a previous call. The translator's own cache answers
  // anything it has, so this list effort is only what a refusal really left behind.
  const storedRows = await store.listArticles(Number.MAX_SAFE_INTEGER);
  const retries: Candidate[] = storedRows
    .filter((article) => !isPersian(article.title))
    .slice(0, BATCH_SIZE)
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
    }));

  const batch = fresh.slice(0, BATCH_SIZE);
  if (batch.length === 0 && retries.length === 0) {
    return {
      collected: candidates.length,
      processed: 0,
      stored: 0,
      retried: 0,
      remaining: 0,
      rateLimited: false,
    };
  }

  const strings = [
    ...batch.flatMap((candidate) =>
      candidate.summary
        ? [candidate.title, candidate.summary]
        : [candidate.title],
    ),
    ...retries.flatMap((candidate) =>
      candidate.summary
        ? [candidate.title, candidate.summary]
        : [candidate.title],
    ),
  ];
  const translated = await translateToPersian(strings);

  // Read back in the shape it was sent: an article with no teaser must not take the next
  // headline's translation, which is why the cursor skips over summaries.
  let cursor = 0;
  const withTranslations = (candidates: Candidate[]) =>
    candidates.map((candidate) => {
      const title = translated[cursor] ?? candidate.title;
      cursor += 1;
      const summary = candidate.summary
        ? (translated[cursor] ?? candidate.summary)
        : candidate.summary;
      if (candidate.summary) cursor += 1;
      return { ...candidate, title, summary, presentable: isPersian(title) };
    });

  const batchRows = withTranslations(batch);
  const retryRows = withTranslations(retries);
  const rows = [...batchRows, ...retryRows];

  // A wholesale refusal reads as every row still English. Nothing reaches the store in
  // that state — a headline nobody on this site reads is not a row worth writing — and
  // the caller's wait-and-ask-again is what clears it.
  if (rows.every((row) => !row.presentable)) {
    return {
      collected: candidates.length,
      processed: 0,
      stored: 0,
      retried: 0,
      remaining: fresh.length,
      rateLimited: true,
    };
  }

  const newRows = rows.filter((row) => row.presentable && !known.has(row.key));
  const stored = await store.addArticles(
    newRows.map((row) => ({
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
  );

  const retryChanged = rows.filter(
    (row) => row.presentable && known.has(row.key),
  );
  const retried = retryChanged.length
    ? await store.updateTranslations(
        retryChanged.map((row) => ({
          key: row.key,
          title: row.title,
          summary: row.summary,
        })),
      )
    : 0;

  return {
    collected: candidates.length,
    processed: newRows.length + retried,
    stored,
    retried,
    remaining: fresh.length - newRows.length,
    rateLimited: false,
  };
}
