import type { ArticleBlock } from './article-scraper'

/**
 * Where fetched news is kept between refreshes.
 *
 * The interface is the point of this file. News has to survive a restart, and "a restart"
 * means something different depending on where the app is running: a machine with a disk
 * keeps a file, and a serverless deployment keeps nothing. Rather than write the news
 * pipeline against either, it is written against these five methods, so moving to a
 * database later is one new file and no change to anything that reads or writes articles.
 *
 * Nothing outside a store implementation needs to know which one is in use, which is why
 * this returns a concrete store rather than a flag to branch on.
 */

/** One article as it is stored. The shape the page reads, and nothing more. */
export interface StoredArticle {
  /**
   * The article's identity, and the thing duplicates are judged by.
   *
   * The link without its query string: two feeds pointing at the same story with
   * different tracking parameters are one story, and a `?utm_source` in the URL would
   * otherwise make it two.
   */
  key: string;
  title: string;
  /** The English headline as published, kept so a reader can search by it. */
  titleOriginal: string;
  summary: string;
  link: string;
  sourceId: string;
  sourceName: string;
  sourceLabel: string;
  sourceAccent: string;
  /** ISO 8601, or null when the publisher gave no usable date. */
  publishedAt: string | null;
  /** A picture for the card, or null. Kept across refreshes so the list does not refetch it. */
  imageUrl: string | null;
  /**
   * When the article's own page was last opened looking for a picture, or null when it
   * never has been.
   *
   * Feeds do not always carry pictures — Chess.com's carries none at all — and the page
   * is where the picture is. Without this the same article would be fetched again on
   * every refresh for as long as it stays on the page, which is a great deal of requests
   * to a publisher who sent a feed precisely so we would not have to.
   */
  imageCheckedAt: string | null;
  /** When this server first saw the article. ISO 8601. */
  fetchedAt: string;
  /**
   * When the administrator published this article, or null while it is still a draft.
   *
   * Named `approvedAt` rather than `publishedAt` because the article already has one of
   * those, and they are different dates: `publishedAt` is when the publisher wrote it,
   * which is the date on the card and the thing the archive sorts by. This one is when
   * the site decided to show it. Overloading one name for both would make a withdrawal
   * look like an unpublishing.
   *
   * Absent on articles stored before publishing existed, which the file's two-space
   * format makes likely rather than unlikely: `JSON.stringify` drops an `undefined`, and
   * these rows were written by a build that had no such field. So every read treats
   * "missing" as "not published", and a row only needs the key written once — when it is
   * published — to become visible.
   *
   * Publication is not a status this pipeline sets. The scraper stores what the feeds
   * carry and stops there; a reader sees nothing until a person has decided this is
   * worth showing, because a machine publishing a headline is a machine nobody chose to
   * read.
   */
  approvedAt?: string | null;
  /**
   * When the card text was last rewritten by DeepSeek, or null for scraped/translated
   * text. The desk shows a badge from this; the reader only sees the result.
   */
  rewrittenAt?: string | null;
  /** Which rewriter produced the current text, when `rewrittenAt` is set. */
  rewriteSource?: string | null;
}

/** A rewritten article body, as the reader's article page needs it. */
export interface StoredNewsRewrite {
  key: string;
  title: string;
  blocks: ArticleBlock[];
  heroImage: string | null;
  byline: string | null;
  publishedAt: string | null;
  rewrittenAt: string;
  source: string;
  /** The headline that was on the card before the latest rewrite, when one exists. */
  previousTitle: string | null;
  /** The body that was shown before the latest rewrite; null when there is no earlier rewrite. */
  previousBlocks: ArticleBlock[] | null;
}

/** What the local DeepSeek job writes after one successful rewrite. */
export interface NewsRewriteInput {
  key: string;
  title: string;
  summary: string;
  blocks: ArticleBlock[];
  heroImage: string | null;
  byline: string | null;
  publishedAt: string | null;
  source?: string;
}

/** How the desk filters the archive by publication state. */
export type NewsDeskStatus = "all" | "draft" | "published";

/** One page request from the administrator's desk. */
export interface NewsDeskQuery {
  limit: number;
  offset: number;
  /** Searched in the Persian title, the original title and the summary. */
  query?: string;
  status?: NewsDeskStatus;
  /** One source id, or nothing for all of them. */
  sourceId?: string;
  sort?: "newest" | "oldest";
}

/**
 * A page of the archive and the counts the status tabs show.
 *
 * `matching` is the number the pager walks: it obeys the status filter. `published` and
 * `drafts` deliberately do not, because the tabs have to keep both numbers visible while
 * one of them is selected.
 */
export interface NewsDeskPage {
  articles: StoredArticle[];
  matching: number;
  published: number;
  drafts: number;
}

export interface NewsStore {
  /** Whether articles can actually be kept between refreshes. */
  readonly isPersistent: boolean;
  /**
   * The keys of everything already stored.
   *
   * Returned as a set rather than one `has` per article because a refresh asks about a
   * hundred candidates at once, and a hundred round trips would be the slowest part of
   * the run.
   */
  getKnownKeys(): Promise<Set<string>>;
  /**
   * Adds articles, ignoring any whose key is already stored.
   *
   * Returns how many were genuinely new. Ignores rather than overwrites because the stored
   * copy is the translated one and re-running a translation over it would be the exact
   * work this store exists to avoid.
   */
  addArticles(articles: StoredArticle[]): Promise<number>;
  /**
   * Fills in pictures for articles already stored, and only for those that have none.
   *
   * Separate from `addArticles`, which ignores anything it already has: a stored
   * article's title and summary are the translated ones, and re-running a translation
   * over them is the work this store exists to avoid. A picture is not translated —
   * it is read out of the feed — so an article stored before there were pictures can
   * still be given one without touching anything else about it.
   *
   * Returns how many were filled in.
   */
  fillMissingImages(
    images: Array<{ key: string; imageUrl: string }>,
  ): Promise<number>;
  /**
   * The stored articles whose pictures have never been looked for, oldest first, and
   * records that they have now been asked about.
   *
   * Claimed rather than merely listed: two refreshes overlapping would otherwise open
   * the same article pages twice, which is the one thing the claim is there to prevent.
   */
  claimImageChecks(
    limit: number,
    checkedAt: string,
  ): Promise<Array<{ key: string; link: string; sourceId: string }>>;
  /**
   * Rewrites the Persian text of articles already stored.
   *
   * Separate from `addArticles`, which ignores anything it already has, and from
   * `fillMissingImages`. An article stored before its headline could be translated has to
   * be able to have that headline translated later without being added a second time —
   * which is the whole position a backfill ends up in: the translation endpoint was down
   * for part of the run, so a third of the archive was stored in English and nothing
   * short of a rewrite will ever put those into Persian.
   *
   * Only ever applied to an article whose stored headline is not already Persian, so a
   * translation that survives is never overwritten by a later one that did not.
   *
   * Returns how many were rewritten.
   */
  updateTranslations(
    rows: Array<{ key: string; title: string; summary: string }>,
  ): Promise<number>;
  /**
   * Publishes articles, or takes them back down.
   *
   * `approvedAt` is the moment of publication and `null` is a withdrawal, so one method
   * covers both directions rather than leaving `publishArticle` and `unpublishArticle` to
   * disagree about what a second call means. Publishing twice keeps the first timestamp:
   * the reader is told when a story appeared, and re-publishing a story that was briefly
   * taken down should not claim it appeared twice.
   *
   * Separate from `addArticles` for the same reason `updateTranslations` is: a refresh
   * carries no opinion about what should be visible, so it must not be able to set this.
   *
   * Returns how many articles changed state — keys that were not stored, or were already
   * in the state asked for, are not counted and are not an error.
   */
  setPublication(
    rows: Array<{ key: string; approvedAt: string | null }>,
  ): Promise<number>;
  /**
   * One article by key, or null when it is not stored.
   *
   * The rewrite job runs from a list of keys and needs the source, link and original
   * headline; asking the store for the row keeps that information server-side rather
   * than trusting the browser to send it back.
   */
  getArticle(key: string): Promise<StoredArticle | null>;
  /** The rewritten body for an article, or null when it has never been rewritten. */
  readRewrite(key: string): Promise<StoredNewsRewrite | null>;
  /**
   * Stores a rewrite: card title and summary, article body, and the version it replaced.
   *
   * One method rather than three so the two places a reader sees the text cannot be
   * updated separately and disagree.
   */
  saveRewrite(rewrite: NewsRewriteInput): Promise<void>;
  /**
   * Restores the version before the latest rewrite.
   *
   * Returns false when there is nothing to restore — not an error, and deliberately not
   * one, because a double click on undo should be a no-op rather than a failure message.
   */
  undoRewrite(key: string): Promise<boolean>;
  /**
   * The newest stored articles, most recent first.
   *
   * Bounded by `limit` because the store is kept forever: the page wants forty rows, not
   * every article ever scraped.
   */
  listArticles(limit: number): Promise<StoredArticle[]>;
  /**
   * A page of the archive chosen the way the desk asks: search text, publication state,
   * source and order, plus the totals the status tabs need.
   *
   * Separate from `listArticles`, which the reader's feed and the offline scripts use and
   * which has to keep answering "the newest N" without a filter. Paging has to happen in
   * the store rather than here: the archive is kept forever, so fetching it all to filter
   * in memory is a page that gets slower every month.
   */
  searchArticles(options: NewsDeskQuery): Promise<NewsDeskPage>;
  /** How many articles are stored, for the page's own summary line. */
  count(): Promise<number>;
}
