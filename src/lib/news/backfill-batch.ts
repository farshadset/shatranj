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
 *   1. read every feed (FIDE a few pages from the caller's cursor), collecting articles
 *      inside the window;
 *   2. subtract what the store already holds — this is what makes it resumable. All of it
 *      that is left is sorted newest-first and the top `BATCH_SIZE` go through the
 *      translator and into the store as drafts;
 *   3. report how much of this piece is left and which FIDE page comes next. The desk
 *      keeps answering until `remaining` is zero and `fideHasMore` is false, or the
 *      translator starts refusing. The cursor lives in the caller, so no server state has
 *      to survive between calls.
 *
 * Draft, always: `addArticles` stores `approved_at` null and nothing here touches it —
 * publication is the desk's decision, not the scraper's.
 */

import { NEWS_SOURCES, type NewsSource } from "./sources";
import type { FeedItem } from "./feed-parser";
import { fetchFeed } from "./feed-fetch";
import { fetchSourceFeed } from "./source-feed";
import {
  translateToPersian,
  translationEndpointIsRefusing,
} from "./translator";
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
 * How many pages of FIDE's archive one call may read.
 *
 * One page holds ten articles; three pages is one batch's worth and keeps a click cheap.
 * Reading every page from the cursor to the cutoff on each call was the obvious shape,
 * but FIDE starts timing out after a couple of dozen back-to-back requests, which turned
 * the second batch of a walk into a minute of waiting for pages it had already seen. The
 * cursor moves forward instead, so the archive is read once, a few pages per call.
 */
export const FIDE_PAGES_PER_CALL = 3;

const REQUEST_GAP_MS = 300;
const CUTOFF_MS = () => Date.now() - BACKFILL_DAYS * 24 * 60 * 60 * 1000;

/** Longest an article's teaser is stored at, matching the aggregator. */
const SUMMARY_MAX_CHARS = 320;

export interface BackfillSourceReport {
  id: string;
  label: string;
  /** Items the source returned, before the six-month window and deduplication. */
  items: number;
  /** Why the source contributed nothing, or null when it answered. */
  error: string | null;
  /** The HTTP status of the feed or API, when there was one. */
  status: number | null;
}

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
  /** One row per source, including the ones that failed. */
  sources: BackfillSourceReport[];
  /** The FIDE page the next call should resume from. */
  nextFidePage: number;
  /** Whether the FIDE archive has pages left after the cursor, inside the window. */
  fideHasMore: boolean;
  /** In-window articles whose headline stayed English, and were left out of the store. */
  skipped: number;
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

/** One FIDE page and the keys a later call must have stored before it can move past it. */
interface FidePage {
  page: number;
  keys: string[];
}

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

/**
 * The FIDE walk, starting at the page a previous call still owes work on.
 *
 * It must not stop merely because the first page is already stored. A batch has room for
 * thirty articles, while six months of FIDE is several hundred, so "the newest page is
 * known" says nothing about the pages behind it. The caller passes back the first page
 * whose articles are not all stored, and that is what keeps the walk resumable without
 * reading the whole archive again on every click.
 */
async function readFideArchive(startPage: number): Promise<{
  items: FeedItem[];
  error: string | null;
  status: number | null;
  pages: FidePage[];
  nextPage: number;
  hasMore: boolean;
}> {
  const items: FeedItem[] = [];
  const pages: FidePage[] = [];
  const cutoff = CUTOFF_MS();
  const lastPage = startPage + FIDE_PAGES_PER_CALL - 1;
  let nextPage = startPage;
  let cutoffReached = false;

  for (let page = startPage; page <= lastPage; page += 1) {
    const result = await fetchFeed(
      `https://www.fide.com/feed?paged=${page}`,
      { timeoutMs: 15000 },
    );
    if (result.error) {
      return {
        items,
        error:
          page === startPage ? result.error : `صفحهٔ ${page}: ${result.error}`,
        status: result.status,
        pages,
        nextPage: page,
        hasMore: false,
      };
    }

    const pageItems = result.items;
    if (pageItems.length === 0) {
      nextPage = page;
      break;
    }

    items.push(...pageItems);
    pages.push({
      page,
      // Only the articles still inside the six-month window matter to the cursor. The
      // cutoff page also carries older items, and waiting for those to be stored would
      // keep the walk on that page forever.
      keys: pageItems
        .filter(
          (item) =>
            !item.publishedAt || Date.parse(item.publishedAt) >= cutoff,
        )
        .map((item) => articleKey(item.title, item.link)),
    });
    nextPage = page + 1;

    const oldest = pageItems
      .map((item) => item.publishedAt)
      .filter((value): value is string => Boolean(value))
      .sort()[0];
    if (oldest && Date.parse(oldest) < cutoff) {
      cutoffReached = true;
      break;
    }
    await sleep(REQUEST_GAP_MS);
  }

  return {
    items,
    error: null,
    status: 200,
    pages,
    nextPage,
    hasMore: !cutoffReached && pages.length === FIDE_PAGES_PER_CALL,
  };
}

/** The first page with an article the store still does not hold. */
function firstUnfinishedPage(
  pages: FidePage[],
  known: Set<string>,
  fallback: number,
): number {
  for (const page of pages) {
    if (!page.keys.every((key) => known.has(key))) return page.page;
  }
  return fallback;
}

/** Every article the feeds can still give, deduplicated and inside the window. */
async function collectCandidates(
  fideStartPage: number,
): Promise<{
  candidates: Candidate[];
  sources: BackfillSourceReport[];
  fidePages: FidePage[];
  fideNextPage: number;
  fideHasMore: boolean;
}> {
  const cutoff = CUTOFF_MS();
  const byKey = new Map<string, Candidate>();
  const sources: BackfillSourceReport[] = [];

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

  // Independent publishers, read together: one blocked host must not add its timeout in
  // front of every source that still works.
  const nonFideSources = NEWS_SOURCES.filter((source) => source.id !== "fide");
  const results = await Promise.all(
    nonFideSources.map(async (source) => ({
      source,
      result: await fetchSourceFeed(source, { timeoutMs: 15000 }),
    })),
  );

  for (const { source, result } of results) {
    sources.push({
      id: source.id,
      label: source.label,
      items: result.items.length,
      error: result.error,
      status: result.status,
    });
    for (const item of result.items) add(source, item);
  }

  const fide = await readFideArchive(fideStartPage);
  sources.push({
    id: NEWS_SOURCE_BY_ID_OR_THROW.id,
    label: NEWS_SOURCE_BY_ID_OR_THROW.label,
    items: fide.items.length,
    error: fide.error,
    status: fide.status,
  });
  for (const item of fide.items) add(NEWS_SOURCE_BY_ID_OR_THROW, item);

  const order = new Map(NEWS_SOURCES.map((source, index) => [source.id, index]));
  sources.sort(
    (left, right) => (order.get(left.id) ?? 99) - (order.get(right.id) ?? 99),
  );

  return {
    candidates: [...byKey.values()],
    sources,
    fidePages: fide.pages,
    fideNextPage: fide.nextPage,
    fideHasMore: fide.hasMore,
  };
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

export async function backfillNewsBatch(
  options: { fideStartPage?: number } = {},
): Promise<BackfillOutcome> {
  const startPage =
    Number.isFinite(options.fideStartPage) && (options.fideStartPage ?? 0) > 0
      ? Math.floor(options.fideStartPage as number)
      : 1;
  const store = getNewsStore();
  const known = await store.getKnownKeys();
  const { candidates, sources, fidePages, fideNextPage, fideHasMore } =
    await collectCandidates(startPage);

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
      sources,
      nextFidePage: firstUnfinishedPage(fidePages, known, fideNextPage),
      fideHasMore,
      skipped: 0,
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

  // A wholesale refusal reads as every new row still English. Nothing reaches the store in
  // that state — a headline nobody on this site reads is not a row worth writing — and
  // the caller's wait-and-ask-again is what clears it. The rate-limit check is part of the
  // test: one permanently English headline also leaves every new row English, and waiting
  // on that is waiting forever.
  if (
    batchRows.every((row) => !row.presentable) &&
    (await translationEndpointIsRefusing())
  ) {
    return {
      collected: candidates.length,
      processed: 0,
      stored: 0,
      retried: 0,
      remaining: fresh.length,
      rateLimited: true,
      sources,
      nextFidePage: firstUnfinishedPage(fidePages, known, fideNextPage),
      fideHasMore,
      skipped: 0,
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

  const knownAfter = new Set(known);
  for (const row of newRows) knownAfter.add(row.key);

  // A headline the translator keeps returning unchanged is not going to translate on the
  // next click either. Treat it as attempted for the cursor, so one memorial notice cannot
  // hold the archive at page twenty forever, and report it instead of storing English.
  const skipped = batchRows.filter((row) => !row.presentable).length;
  const settled = new Set(knownAfter);
  for (const row of rows) settled.add(row.key);

  return {
    collected: candidates.length,
    processed: newRows.length + retried,
    stored,
    retried,
    remaining: Math.max(0, fresh.length - newRows.length - skipped),
    rateLimited: false,
    sources,
    nextFidePage: firstUnfinishedPage(fidePages, settled, fideNextPage),
    fideHasMore,
    skipped,
  };
}
