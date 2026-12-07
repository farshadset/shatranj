/**
 * The news feed, assembled.
 *
 * This is the only place that knows the whole shape of the answer: four feeds fetched in
 * parallel, parsed, deduplicated, sorted newest first, and translated into Persian as one
 * batch. Everything above it — the API route, the page — asks for the result and never
 * touches a feed URL.
 *
 * The result is cached in this module for ten minutes and served stale while it is being
 * rebuilt. That is not a performance nicety: the translation step talks to an endpoint that
 * rate-limits, and a page that re-scrapes on every visit would be hammering it once per
 * reader rather than once per refresh window. A reader arriving one second after another
 * gets the same answer, and only one of them pays for it.
 */

import { NEWS_SOURCES, type NewsSource } from "./sources";
import type { FeedItem } from "./feed-parser";
import { fetchSourceFeed } from "./source-feed";
import { translateToPersian } from "./translator";
import { getNewsStore } from "./store-provider";
import { newsIsLocalOnly } from "./local-mode";
import { isAllowedImageUrl } from "./image-allowlist";
import { scrapeArticle } from "./article-scraper";
import { readArticleHeroImages } from "./body-store";

/** A pause, used where this process must not ask a stranger's server twice at once. */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
import type { NewsDeskStatus, NewsStore, StoredArticle } from "./store";

/** Where the articles are kept. Resolved once, so every refresh agrees. */
const newsStore: NewsStore = getNewsStore();

/** An article, translated, and labelled with the source it came from. */
/**
 * Whether a string is Persian.
 *
 * The tell is a letter Persian has and English does not: an English headline can
 * contain digits, punctuation and the occasional accented name, but never one of
 * these. Used to tell "translated" apart from "the translator gave the original back",
 * which on this page look identical to a reader who does not read the language.
 */
function isPersian(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

export interface NewsArticle {
  /** Stable across refreshes: the link, which does not change once published. */
  id: string;
  title: string;
  summary: string;
  /** The English text as published, kept so the reader can see what it was. */
  titleOriginal: string;
  link: string;
  sourceId: string;
  sourceName: string;
  sourceLabel: string;
  sourceAccent: string;
  publishedAt: string | null;
  /**
   * When the administrator published this story, or null while it is a draft.
   *
   * Distinct from `publishedAt` above, which is the publisher's own date: one says when
   * the story was written, the other when this site chose to show it.
   *
   * A reader never receives a null here — the reader's feed is built from approved rows
   * only — but the field is on the type because the desk needs the whole archive, drafts
   * included, and one shape for both is easier than two that have to be kept in step.
   */
  approvedAt: string | null;
  /** A picture to show on the card, when the feed gave one this site will fetch. */
  imageUrl: string | null;
  /**
   * Whether the headline is in Persian rather than the English it arrived in.
   *
   * The reader's feed drops the untranslated ones; the desk shows them because they are
   * exactly what the scrape's retry pass is working on, and a row the administrator
   * cannot see is a row nobody can decide about.
   */
  isTranslated: boolean;
  /** When DeepSeek last rewrote this card, or null for scraped/translated text. */
  rewrittenAt: string | null;
}

export interface NewsFeedResult {
  articles: NewsArticle[];
  sources: NewsSource[];
  /** When this snapshot was built, as ISO 8601. */
  fetchedAt: string;
  /**
   * Whether this snapshot was past its window when it was served.
   *
   * Surfaced rather than hidden: the page can say the list may be a few minutes old
   * instead of quietly presenting something stale as fresh.
   */
  stale: boolean;
  /** Feeds that could not be read on this pass, so one dead source does not empty the page. */
  failedSourceIds: string[];
  /**
   * How many articles this refresh added to the store.
   *
   * Shown as "new" rather than shown as the length of the list, because the list is the
   * accumulated archive and its length says nothing about what arrived.
   */
  newArticleCount: number;
  /** How many articles are stored in total, for the page's summary line. */
  storedCount: number;
  /**
   * Whether the window that was served ends before the archive does.
   *
   * Carried on the response rather than left to be worked out from `storedCount`, which is
   * a different number: that is everything kept, this is everything that can be listed.
   */
  hasMore: boolean;
}

/** How long a snapshot is considered current. */
const FRESH_FOR_MS = 10 * 60 * 1000;

/**
 * How many articles one snapshot holds.
 *
 * Bigger than a page on purpose, and the reason the archive can be walked: the snapshot is
 * built once per ten minutes and shared by every reader, so the cost of holding three
 * hundred rows is paid once, while slicing them per request costs nothing. Bounded all the
 * same, because the store is kept forever and this is what it would be if it were not.
 */
const SNAPSHOT_SIZE = 300;

/** Never more than this in one response, however large a limit the caller sends. */
export const MAX_LIMIT = SNAPSHOT_SIZE;

/**
 * The window a caller gets when it asks for none.
 *
 * The first screenful — what a visitor sees before pressing anything, rather than the size
 * of the archive. Exported for the route rather than written out again there: the two
 * numbers have to be the same, or the page's default and the server's default quietly
 * disagree and the difference only shows up as a list that skips or repeats stories.
 */
export const FEED_SIZE = 40;

/** How many article pages one refresh may open looking for a picture. */
const IMAGE_LOOKUPS_PER_REFRESH = 4;

/** The pause between two of them, so a publisher's server is not asked in a burst. */
const IMAGE_LOOKUP_GAP_MS = 1_500;

/** How many new articles one refresh will translate and store. */
const MAX_NEW_PER_REFRESH = 40;

/** How old an article may be and still be worth translating. */
const RELEVANT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/** Longest an article's teaser is shown. */
const SUMMARY_MAX_CHARS = 320;

/** How long any one feed has to answer before it is written off for this pass. */
const FEED_TIMEOUT_MS = 9000;

/**
 * The one snapshot this process is holding.
 *
 * Module scope rather than a database because the news list is the same for every reader
 * and changes on a ten-minute clock: there is nothing per-user about it to persist, and a
 * table would only add a migration and a place for stale rows to hide.
 */
let snapshot: { result: NewsFeedResult; builtAt: number } | null = null;

/**
 * One feed, read end to end.
 *
 * A feed that fails contributes no items and logs why, because the four are fetched
 * together and one publisher being down is not a reason to show the reader nothing.
 */
async function readSource(source: NewsSource): Promise<FeedItem[]> {
  const result = await fetchSourceFeed(source, { timeoutMs: FEED_TIMEOUT_MS });
  if (result.error) {
    console.warn(`[news] ${source.label} feed: ${result.error}`);
  }
  return result.items;
}

/**
 * The key two articles are judged the same by.
 *
 * Lowercased and stripped of everything that is not a letter or a digit, so
 * "Carlsen Wins" and "carlsen-wins!" are recognised as one story. Titles differ that way
 * between a feed and the same story in another one often enough to matter.
 */
function articleKey(title: string, link: string): string {
  const fromLink = link.trim().toLowerCase().replace(/\?.*$/, "");
  if (fromLink) return fromLink;
  return title.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, "");
}

/**
 * Sorts newest first, with undated articles last but never dropped.
 *
 * A feed that gives no date is still news, and a list that quietly loses those entries
 * would read as though those publishers had stopped writing.
 */
function byNewest(a: NewsArticle, b: NewsArticle): number {
  if (a.publishedAt && b.publishedAt) {
    return Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
  }
  if (a.publishedAt) return -1;
  if (b.publishedAt) return 1;
  return 0;
}

/**
 * Scrapes the feeds, translates only what is new, and stores the result.
 *
 * The order of these steps is the whole design. Deduplication happens *before* the
 * translation, not after, because translating is the expensive half and the one that gets
 * rate-limited. An article already in the store is not translated again, so a refresh that
 * finds nothing new costs four feed fetches and no translation requests at all.
 */
async function buildFeed(): Promise<NewsFeedResult> {
  const fetchedAt = new Date().toISOString();

  const results = await Promise.all(
    NEWS_SOURCES.map(async (source) => {
      const items = await readSource(source);
      return { source, items };
    }),
  );

  const known = await newsStore.getKnownKeys();

  // Deduplicated against the store as well as within this pass, so a story one publisher
  // carries and another also ran is stored once whichever order they arrive in.
  const seen = new Set<string>();
  const candidates: NewsArticle[] = [];
  const picturesToFill: Array<{ key: string; imageUrl: string }> = [];

  for (const { source, items } of results) {
    for (const item of items) {
      const key = articleKey(item.title, item.link);
      if (seen.has(key)) continue;
      seen.add(key);
      if (known.has(key)) {
        // Already stored, and the feed has just said where its picture is. Only that
        // one field is filled in later, and in one batch at the end: the stored copy
        // keeps its translation, which is the point of not reading the article again.
        if (item.imageUrl && isAllowedImageUrl(item.imageUrl)) {
          picturesToFill.push({ key, imageUrl: item.imageUrl });
        }
        continue;
      }

      candidates.push({
        id: key,
        title: item.title,
        // Everything the scraper finds is a draft until an administrator says otherwise.
        // This is the only place in the pipeline that knows a story exists, and it is
        // deliberately not the place that decides anybody should read it.
        approvedAt: null,
        isTranslated: false,
        rewrittenAt: null,
        titleOriginal: item.title,
        // Cut at a word boundary: a teaser sliced mid-word ends in half a word in a
        // language where that is much more visible than in English.
        summary:
          item.summary.length > SUMMARY_MAX_CHARS
            ? `${item.summary.slice(0, SUMMARY_MAX_CHARS).replace(/\s+\S*$/, "")}…`
            : item.summary,
        link: item.link,
        // Only a host this site will fetch on a reader's behalf, so a card never
        // points a browser at a server that would answer it with a broken image.
        imageUrl:
          item.imageUrl && isAllowedImageUrl(item.imageUrl)
            ? item.imageUrl
            : null,
        sourceId: source.id,
        sourceName: source.name,
        sourceLabel: source.label,
        sourceAccent: source.accent,
        publishedAt: item.publishedAt,
      });
    }
  }

  candidates.sort(byNewest);

  // How old an article may be and still be worth translating.
  //
  // ChessBase's feed is a live blog that goes back a year, so without this the first run
  // would translate a hundred and fifty articles to show forty, and every later run would
  // find the rest and translate those too. Old items are dropped without being stored,
  // which means they are looked at again on the next refresh and dropped again — a set
  // lookup each, against skipping a translation request.
  //
  // Undated articles are kept regardless: there is no way to tell how old they are, and a
  // feed that stops giving dates should not silently empty the page.
  const withinWindow = candidates.filter(
    (article) =>
      article.publishedAt === null ||
      Date.now() - Date.parse(article.publishedAt) <= RELEVANT_WINDOW_MS,
  );

  // Bounded so one refresh cannot queue an unbounded number of translation requests, which
  // is what would turn a slow morning of news into a page that loads for a minute.
  const fresh = withinWindow.slice(0, MAX_NEW_PER_REFRESH);

  // Which article and which of its two fields each string to translate belongs to.
  //
  // Carried alongside rather than assumed to be `index * 2`, because not every article has
  // a summary: one with an empty teaser would shift every string after it, and the feed
  // would end up with headlines swapped for other headlines' headlines — a page that looks
  // perfectly plausible and is quietly wrong.
  const pending: Array<{
    article: NewsArticle;
    field: "title" | "summary";
    text: string;
  }> = [];
  for (const article of fresh) {
    pending.push({ article, field: "title", text: article.title });
    if (article.summary)
      pending.push({ article, field: "summary", text: article.summary });
  }

  const translated = await translateToPersian(
    pending.map((entry) => entry.text),
  );
  pending.forEach((entry, index) => {
    const persian = translated[index];
    if (persian) entry.article[entry.field] = persian;
  });

  // A headline that came back in English is not a headline this page can show: the list
  // is Persian, and one English line among Persian ones reads as a fault rather than as
  // news. It is stored anyway, untranslated: the reader's feed drops it until a
  // translation or a rewrite exists, and storing it is what stops every later refresh
  // from scraping and translating the same story again.
  const presentable = fresh.filter(
    (article) =>
      article.title !== article.titleOriginal || isPersian(article.title),
  );
  if (presentable.length < fresh.length) {
    console.warn(
      `[news] ${fresh.length - presentable.length} of ${fresh.length} new articles are still untranslated; stored, but left out of this refresh`,
    );
  }

  // Pictures the feeds did not carry. Chess.com's feed has none at all, and the picture
  // is on the article's own page — which is why a few cards used to show nothing while
  // the story plainly had a photograph on it.
  //
  // Claimed a few at a time and opened one after another with a gap, for the same
  // reason translations are batched: a publisher's server is not ours to lean on, and a
  // page per article is a request per article.
  try {
    const picturesToFetch = await newsStore.claimImageChecks(
      IMAGE_LOOKUPS_PER_REFRESH,
      fetchedAt,
    );
    const found: Array<{ key: string; imageUrl: string }> = [];
    for (const article of picturesToFetch) {
      try {
        const scraped = await scrapeArticle(article.link, article.sourceId);
        if (scraped.heroImage && isAllowedImageUrl(scraped.heroImage)) {
          found.push({ key: article.key, imageUrl: scraped.heroImage });
        }
      } catch (error) {
        console.warn(
          `[news] could not look for a picture on ${article.link}`,
          error,
        );
      }
      await sleep(IMAGE_LOOKUP_GAP_MS);
    }
    const filled = await newsStore.fillMissingImages([
      ...picturesToFill,
      ...found,
    ]);
    if (filled > 0) console.warn(`[news] filled in ${filled} stored pictures`);
  } catch (error) {
    console.warn("[news] could not fill in stored pictures", error);
  }

  // Stored before the page reads them back, so what is shown is what survives a restart.
  // A store that refuses the write is not fatal: the page still gets this refresh's
  // articles, they are just not kept, and the next refresh will translate them again.
  try {
    await newsStore.addArticles(
      fresh.map((article) => ({
        key: article.id,
        title: article.title,
        titleOriginal: article.titleOriginal,
        summary: article.summary,
        link: article.link,
        sourceId: article.sourceId,
        sourceName: article.sourceName,
        sourceLabel: article.sourceLabel,
        sourceAccent: article.sourceAccent,
        imageUrl: article.imageUrl,
        // Checked in the only sense that matters here: the feed it came from has just
        // been read, and whatever picture the feed carried is already on it.
        imageCheckedAt: article.imageUrl ? fetchedAt : null,
        publishedAt: article.publishedAt,
        fetchedAt,
      })),
    );
  } catch (error) {
    console.warn("[news] could not store the new articles", error);
  }

  // Read back rather than assembled from `fresh`, because the page's list is the stored
  // one: it is what a second reader sees, and what this server will serve after a restart.
  // Reading it back is also what keeps the two paths honest — the list a reader sees is
  // literally the list that is on disk, not a copy of it made just now.
  const visible = await toFeedArticles(await newsStore.listArticles(SNAPSHOT_SIZE));

  const failedSourceIds = results
    .filter(({ items }) => items.length === 0)
    .map(({ source }) => source.id);

  return {
    articles: visible,
    sources: NEWS_SOURCES,
    fetchedAt,
    stale: false,
    failedSourceIds,
    newArticleCount: fresh.length,
    storedCount: await newsStore.count(),
    // A whole-snapshot answer. The route narrows it to whatever window it served, which is
    // the only place that knows how wide that was.
    hasMore: false,
  };
}

/**
 * The build currently running, if any.
 *
 * Held so that requests arriving while a build is in progress wait for that one rather
 * than starting another. This is not a rare courtesy: React runs effects twice in
 * development, so every page load fired two requests, and on a cold process both of them
 * found no snapshot, and both started a full scrape and a full translation pass at the
 * same time. The second is pure waste and it is the waste that is most likely to get a
 * reader rate-limited by the translator and left looking at English headlines.
 *
 * `finally` is what releases it: a build that failed has to release the slot too, or the
 * next request would wait on a promise that has already settled for nothing.
 */
let building: Promise<NewsFeedResult> | null = null;

/** Runs one build, shared by every caller that asks for one at the same time. */
function buildFeedOnce(): Promise<NewsFeedResult> {
  if (building === null) {
    building = buildFeed().finally(() => {
      building = null;
    });
  }
  return building;
}

/**
 * The current feed, built at most once per refresh window.
 *
 * A stale snapshot is returned immediately and a rebuild is started in the background, so
 * the reader never waits on the slow path for anything but the very first load of a cold
 * process. The `force` flag is what the refresh button sends, and it means "do not wait
 * for what is cached" rather than "skip the cache", so pressing refresh always shows
 * something newer than what was on screen.
 */
/**
 * The stored articles, as a feed result, without scraping anything.
 *
 * This is what a process serves while it has nothing in memory. Without it, a restart
 * costs every reader the time to scrape four publishers and translate whatever is new —
 * around ten seconds — even though the last snapshot's articles are on disk the whole time
 * and the only thing missing is news published in the last few minutes.
 */
async function storedFeed(): Promise<NewsFeedResult | null> {
  const stored = await newsStore.listArticles(SNAPSHOT_SIZE);
  if (stored.length === 0) return null;

  return {
    articles: await toFeedArticles(stored),
    sources: NEWS_SOURCES,
    fetchedAt: new Date().toISOString(),
    stale: true,
    failedSourceIds: [],
    newArticleCount: 0,
    storedCount: await newsStore.count(),
    hasMore: false,
  };
}

/** The in-memory shape from a stored row. */
function toArticle(article: {
    key: string;
    title: string;
    titleOriginal: string;
    summary: string;
    link: string;
    sourceId: string;
    sourceName: string;
    sourceLabel: string;
    sourceAccent: string;
    publishedAt: string | null;
    approvedAt?: string | null;
    rewrittenAt?: string | null;
    imageUrl: string | null;
  },
  fallbackImageUrl: string | null = null,
): NewsArticle {
  return {
    id: article.key,
    title: article.title,
    titleOriginal: article.titleOriginal,
    summary: article.summary,
    link: article.link,
    sourceId: article.sourceId,
    sourceName: article.sourceName,
    sourceLabel: article.sourceLabel,
    sourceAccent: article.sourceAccent,
    imageUrl: article.imageUrl ?? fallbackImageUrl,
    publishedAt: article.publishedAt,
    approvedAt: article.approvedAt ?? null,
    isTranslated:
      isPersian(article.title) || article.title !== article.titleOriginal,
    rewrittenAt: article.rewrittenAt ?? null,
  };
}

/**
 * Hero pictures that are already on disk, for articles whose own card has none.
 *
 * A card's picture and an article's picture are two fields written by two different
 * things: the card is filled from the publisher's feed and then, slowly and a few at a
 * time, from a backfill that opens the article's page; the article's own picture is found
 * the moment anyone opens that page. Nothing carried one to the other, so an article that
 * had been read kept its photograph on the detail page and showed a bare card in the list —
 * the two halves of the same story disagreeing with each other, side by side on the same
 * screen.
 *
 * Reading the body store closes that gap for everything already scraped, at the cost of a
 * few small file reads and no requests to anybody: these articles have been fetched and
 * the answer is sitting on this disk. Those pictures are written back to the article list
 * so the next build reads them straight from the list and the body store is not opened
 * again — the fallback is how the list gets healed, and once healed it is not needed.
 */
async function readStoredHeroImages(
  articles: StoredArticle[],
): Promise<Map<string, string>> {
  const heroes = new Map<string, string>();
  const withoutOne = articles.filter((article) => !article.imageUrl);
  if (withoutOne.length === 0) return heroes;

  // One read for all of them rather than one per article: the store may be a hosted
  // database, where a few hundred separate round trips is a page that takes half a
  // minute. A stored picture the allowlist would refuse is dropped here, so a card
  // never points a browser at a host this site will not fetch from.
  const stored = await readArticleHeroImages(withoutOne.map((article) => article.key));
  for (const [key, heroImage] of stored) {
    if (isAllowedImageUrl(heroImage)) heroes.set(key, heroImage);
  }

  if (heroes.size > 0) {
    try {
      await newsStore.fillMissingImages(
        [...heroes].map(([key, imageUrl]) => ({ key, imageUrl })),
      );
    } catch (error) {
      // The pictures are in the feed either way; only the healing is lost, and the next
      // build tries again.
      console.warn("[news] could not store pictures already scraped", error);
    }
  }

  return heroes;
}

/**
 * Stored articles as a feed, with a picture on every card that can be given one.
 *
 * Used by both paths that produce a feed, so a process that has just restarted shows the
 * same pictures as one that has been running.
 *
 * ## Drafts never reach a reader
 *
 * The filter takes published rows only. This is the one place the reader's feed is built,
 * and both paths that build it go through here, so a draft cannot leak by being served
 * from the snapshot one way and from disk the other.
 *
 * The pictures are read for the whole archive and only then filtered. That is
 * deliberate: `readStoredHeroImages` opens a cached body per article to find a picture,
 * and it heals what it finds by writing the picture back. Filtering first would mean the
 * next publish shows a card whose picture is still missing, for no reason a draft caused.
 *
 * An article whose headline never came back translated is dropped rather than shown in
 * English. Nothing is lost by leaving it out — it is not cached anywhere, so the next
 * build asks again and shows it when the answer comes — and on a list that is otherwise
 * Persian, one English headline reads as a fault rather than as news.
 */
async function toFeedArticles(articles: StoredArticle[]): Promise<NewsArticle[]> {
  const heroes = await readStoredHeroImages(articles);

  return articles
    .map((article) => toArticle(article, heroes.get(article.key) ?? null))
    .filter((article) => article.approvedAt !== null)
    .filter((article) => article.isTranslated);
}

export interface NewsDeskOptions {
  limit?: number;
  offset?: number;
  query?: string;
  status?: NewsDeskStatus;
  sourceId?: string;
  sort?: "newest" | "oldest";
}

export interface NewsDeskResult {
  articles: NewsArticle[];
  /** Rows matching the active status, search and source; the pager's number. */
  total: number;
  /** Rows matching search and source, regardless of status, for the tabs. */
  publishedCount: number;
  draftCount: number;
}

/** How many rows the desk asks for at most; more than this is a page nobody reads. */
const DESK_MAX_LIMIT = 96;

/**
 * A page of the archive for the administrator's desk, drafts included.
 *
 * Deliberately not `getNewsFeed`: that one answers a reader's question and so has to
 * return only what a reader may see. This one answers the administrator's, which is the
 * opposite question — what is waiting to be decided — and it must not filter by
 * publication, or the desk could not show what has not been published yet.
 *
 * Bypasses the snapshot on purpose. The desk is where a decision is made about a row
 * that the snapshot was built before, so reading a cached answer here would show a
 * publish that has already happened as still pending until the ten minutes are up.
 *
 * Untranslated rows are kept too. The reader's feed hides them because one English
 * headline among Persian ones reads as a fault; the desk needs them because they are
 * what the scrape's retry pass is working on, and a row nobody can see is a row nobody
 * can decide about.
 */
export async function getNewsDesk(
  options: NewsDeskOptions = {},
): Promise<NewsDeskResult> {
  const limit = Math.min(
    DESK_MAX_LIMIT,
    Math.max(1, Math.floor(options.limit ?? 24)),
  );
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const page = await newsStore.searchArticles({
    limit,
    offset,
    query: options.query?.trim() || undefined,
    status: options.status ?? "all",
    sourceId: options.sourceId || undefined,
    sort: options.sort ?? "newest",
  });

  const heroes = await readStoredHeroImages(page.articles);
  return {
    articles: page.articles.map((article) =>
      toArticle(article, heroes.get(article.key) ?? null),
    ),
    total: page.matching,
    publishedCount: page.published,
    draftCount: page.drafts,
  };
}

/** The feed a server with no archive yet can still render: empty, and honest about it. */
function emptyFeed(): NewsFeedResult {
  return {
    articles: [],
    sources: NEWS_SOURCES,
    fetchedAt: new Date().toISOString(),
    stale: false,
    failedSourceIds: [],
    newArticleCount: 0,
    storedCount: 0,
    hasMore: false,
  };
}

export async function getNewsFeed(
  options: { force?: boolean } = {},
): Promise<NewsFeedResult> {
  // On the hosted site the collecting happens on the administrator's laptop, which
  // writes to this same database. Scraping here as well would mean two machines
  // translating the same stories and the server's copy winning without a body beside
  // it, so this process only ever reads what is already stored.
  if (newsIsLocalOnly()) {
    return (await storedFeed()) ?? emptyFeed();
  }

  const now = Date.now();
  const isFresh = snapshot !== null && now - snapshot.builtAt < FRESH_FOR_MS;

  if (isFresh && !options.force) {
    return reappliedPublication(snapshot!.result);
  }

  // The refresh button means "do not wait", and it is the one case where waiting would be
  // the right thing to do: the reader has asked to see something newer, and a list they
  // already have while it loads is not what they asked for.
  if (options.force) {
    const result = await buildFeedOnce();
    snapshot = { result, builtAt: Date.now() };
    return reappliedPublication(result);
  }

  // A process that has just started has nothing in memory, but the store almost always has
  // the last snapshot's articles on disk. Reading them is a file read rather than a network
  // round trip to four publishers, and it is what turns a ten-second first page into a
  // tenth-of-a-second one. The refresh happens behind it either way.
  if (snapshot === null) {
    const stored = await storedFeed();
    if (stored) {
      void buildFeedOnce()
        .then((result) => {
          snapshot = { result, builtAt: Date.now() };
        })
        .catch(() => {
          // Nothing to do: the stored list is already on screen.
        });
      return reappliedPublication(stored);
    }
  }

  if (snapshot !== null && now - snapshot.builtAt >= FRESH_FOR_MS) {
    // Serve what is already here and refresh behind it. The rebuild is deliberately not
    // awaited: a visitor opening the page should see the last good list immediately.
    void buildFeedOnce()
      .then((result) => {
        snapshot = { result, builtAt: Date.now() };
      })
      .catch(() => {
        // Nothing to do but keep the old snapshot, which is still better than an error.
      });
    return reappliedPublication({ ...snapshot.result, stale: true });
  }

  // Only reached when there is genuinely nothing stored — the very first run, before any
  // article has ever been fetched. There is nothing to show until the feeds answer, so
  // waiting is the only honest option.
  const result = await buildFeedOnce();
  snapshot = { result, builtAt: Date.now() };
  return reappliedPublication(result);
}

/**
 * Re-reads which stories are published and rebuilds the list around that.
 *
 * The snapshot exists so a cold process answers in a file read rather than four network
 * round trips, and it is held for ten minutes. That is the right trade for the scraper,
 * whose work is what is expensive — but publishing is not the scraper's work. It is a
 * single key written to the store, and a reader who has just watched the administrator
 * publish a story should not be told, for ten minutes, that nothing has changed.
 *
 * So every answer is checked against the store before it goes out, and the snapshot is
 * only trusted for the part it is actually a cache of: which articles exist and what they
 * say. The filter runs on the article list, so an article taken down stops being served
 * just as promptly as one newly published starts.
 *
 * A read that fails here falls back to the cached answer rather than throwing: the store
 * being briefly unreadable is not a reason to take the news page down, and a list that is
 * ten minutes stale is much better than an error.
 */
async function reappliedPublication(result: NewsFeedResult): Promise<NewsFeedResult> {
  try {
    // Rebuilt from the store rather than filtered against `result`. The snapshot is a
    // cache of the scraper's work — which articles exist and what they say — and
    // publication is not the scraper's work: an article published a second ago is in the
    // store and not in any snapshot, so a filter could only ever take stories away and
    // the newly published one would never appear until the ten minutes were up.
    //
    // So the store is the answer, and the snapshot is only kept for the counts and the
    // `stale` flag, which are about the scrape rather than about what is visible.
    const articles = await toFeedArticles(
      await newsStore.listArticles(SNAPSHOT_SIZE),
    );

    return { ...result, articles, storedCount: articles.length };
  } catch (error) {
    console.warn('[news] could not re-read publication state; serving the snapshot', error);
    return result;
  }
}

/**
 * Drops the snapshot, so the next read comes from the store.
 *
 * For a change made to a stored article after the snapshot was taken. Opening an article
 * fills in its card's picture, and the reader who then goes back to the list is the one
 * who has to see it: left cached, the card they just gave a picture would stay bare for
 * the rest of the window, which is the whole fault this was fixed for.
 *
 * It discards rather than edits the snapshot because nothing else about it has changed.
 * The next read is a file read, and it rebuilds in the background as it would anyway.
 */
export function invalidateNewsFeed(): void {
  snapshot = null;
}
