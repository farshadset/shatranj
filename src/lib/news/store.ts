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
   * The newest stored articles, most recent first.
   *
   * Bounded by `limit` because the store is kept forever: the page wants forty rows, not
   * every article ever scraped.
   */
  listArticles(limit: number): Promise<StoredArticle[]>;
  /** How many articles are stored, for the page's own summary line. */
  count(): Promise<number>;
}
