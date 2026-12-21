import { readFile, writeFile, mkdir, rename, stat, unlink } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import type {
  NewsDeskPage,
  NewsDeskQuery,
  NewsRewriteInput,
  NewsStore,
  StoredArticle,
  StoredNewsRewrite,
} from "./store";
import type { ArticleBlock } from "./article-scraper";

/**
 * News on the local disk, as a JSON file.
 *
 * This is a stopgap, and a deliberate one: the site owner has not signed off on the
 * database schema yet, so news is kept in `.news-data/` next to the existing
 * `.profile-data/`, which is the same trade the profile store made before Supabase was
 * available. It is a real store, not a cache — the articles are really there after a
 * restart and really are not fetched or translated twice.
 *
 * What it cannot do is survive a serverless deployment, where the filesystem is thrown
 * away between invocations, or be shared between two instances. That is why everything
 * goes through the `NewsStore` interface rather than reaching for the file from the news
 * pipeline: swapping this file for a Supabase one changes nothing else.
 *
 * The file format is a version and a list, both deliberately boring. A version is there
 * so a future format change can be told apart from a corrupt file, and the articles are
 * kept in the order they were added so the newest is at the end of the file rather than
 * sorted on every read.
 */

const DATA_DIR = path.resolve(
  /*turbopackIgnore: true*/ process.cwd(),
  process.env.NEWS_DATA_DIR ?? ".news-data",
);
const DATA_FILE = path.join(DATA_DIR, "news.json");
const TEMP_FILE = path.join(DATA_DIR, "news.json.tmp");
const REWRITE_FILE = path.join(DATA_DIR, "rewrites.json");
const REWRITE_TEMP_FILE = path.join(DATA_DIR, "rewrites.json.tmp");

/** The shape on disk. Bumped only when the article shape itself changes. */
const FILE_VERSION = 1;

interface NewsFile {
  version: number;
  articles: StoredArticle[];
}

interface DiskRewrite extends StoredNewsRewrite {
  previousSummary: string | null;
}

interface RewriteFile {
  version: number;
  rewrites: Record<string, DiskRewrite>;
}

/**
 * Writes are serialised through this chain.
 *
 * Two refreshes at once would otherwise both read the file, each add its own articles,
 * and each write the whole thing back — and whichever wrote last would erase the other's.
 * The chain makes each write wait for the one before it, so the file only ever grows.
 * A single process is the whole problem: the aggregator already collapses concurrent
 * refreshes into one, and this covers the paths that reach the store without going
 * through it.
 */
let writeQueue: Promise<unknown> = Promise.resolve();

/** Runs work after everything already queued, without letting a rejection escape. */
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(work, work);
  writeQueue = next.catch(() => undefined);
  return next;
}

function emptyFile(): NewsFile {
  return { version: FILE_VERSION, articles: [] };
}

/**
 * Reads the file, treating anything unreadable as no articles rather than as an error.
 *
 * A store that has never been written, a store whose directory is not writable, and a
 * store whose file was truncated by a crash all answer the same way here: news still
 * works for this refresh, it just gets built again. That is the right answer for all
 * three, and stopping the page instead would be wrong for the first two.
 */
async function readFile_(): Promise<NewsFile> {
  if (!existsSync(DATA_FILE)) return emptyFile();

  try {
    const raw = await readFile(DATA_FILE, "utf-8");
    const parsed = JSON.parse(raw) as Partial<NewsFile>;
    if (parsed?.version !== FILE_VERSION || !Array.isArray(parsed.articles)) {
      console.warn("[news] news file is in an unknown format; starting over");
      return emptyFile();
    }
    return { version: FILE_VERSION, articles: parsed.articles };
  } catch (error) {
    console.warn(
      "[news] news file could not be read; the feed will be rebuilt",
      error,
    );
    return emptyFile();
  }
}

/**
 * Writes the file so that it is never half-written.
 *
 * Straight to the path, a crash mid-write leaves a truncated file and every article in it
 * is lost — which would mean scraping and translating all of them again. Written beside
 * the target and renamed over it, the rename is atomic, so what is on disk is either the
 * old file or the new one.
 */
async function writeFile_(file: NewsFile): Promise<void> {
  if (!existsSync(DATA_DIR)) {
    await mkdir(DATA_DIR, { recursive: true });
  }
  await writeFile(TEMP_FILE, JSON.stringify(file, null, 2), "utf-8");
  await rename(TEMP_FILE, DATA_FILE);
}

async function readRewrites(): Promise<RewriteFile> {
  if (!existsSync(REWRITE_FILE)) return { version: 1, rewrites: {} };
  try {
    const parsed = JSON.parse(await readFile(REWRITE_FILE, "utf-8")) as Partial<RewriteFile>;
    if (parsed?.version !== 1 || !parsed.rewrites) return { version: 1, rewrites: {} };
    return { version: 1, rewrites: parsed.rewrites };
  } catch {
    return { version: 1, rewrites: {} };
  }
}

async function writeRewrites(file: RewriteFile): Promise<void> {
  if (!existsSync(DATA_DIR)) {
    await mkdir(DATA_DIR, { recursive: true });
  }
  await writeFile(REWRITE_TEMP_FILE, JSON.stringify(file, null, 2), "utf-8");
  await rename(REWRITE_TEMP_FILE, REWRITE_FILE);
}

/**
 * Newest first, with undated articles after dated ones. Mirrors the aggregator's order.
 *
 * The key breaks a tie so two articles with the same timestamps cannot swap places
 * between requests; a pager that reorders its own rows loses an article between pages.
 */
function byNewest(a: StoredArticle, b: StoredArticle): number {
  let order = 0;
  if (a.publishedAt && b.publishedAt) {
    order = Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
  } else if (a.publishedAt) {
    order = -1;
  } else if (b.publishedAt) {
    order = 1;
  }
  if (order !== 0) return order;
  const fetched = Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt);
  return fetched !== 0 ? fetched : a.key.localeCompare(b.key);
}

/** Oldest first, with undated articles last and the same stable tie-break. */
function byOldest(a: StoredArticle, b: StoredArticle): number {
  let order = 0;
  if (a.publishedAt && b.publishedAt) {
    order = Date.parse(a.publishedAt) - Date.parse(b.publishedAt);
  } else if (a.publishedAt) {
    order = 1;
  } else if (b.publishedAt) {
    order = -1;
  }
  if (order !== 0) return order;
  const fetched = Date.parse(a.fetchedAt) - Date.parse(b.fetchedAt);
  return fetched !== 0 ? fetched : a.key.localeCompare(b.key);
}

/** Whether a stored article contains the search text anywhere a reader may have read it. */
function matchesSearch(article: StoredArticle, needle: string): boolean {
  if (!needle) return true;
  return [article.title, article.titleOriginal, article.summary].some((text) =>
    text.toLowerCase().includes(needle),
  );
}

/**
 * How old an article may be and still be worth opening a page to look for its picture.
 *
 * A picture on a card is worth having; opening forty publisher pages to fill in an
 * archive nobody scrolls is not. Inside a week the story is still on the front page of
 * the list, which is where a picture is read.
 */
const IMAGE_LOOKUP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Whether a headline has made it out of English and into Persian. */
function isPersian(text: string): boolean {
  return /[؀-ۿ]/.test(text);
}

export function createDiskNewsStore(): NewsStore {
  return {
    isPersistent: true,

    async getKnownKeys(): Promise<Set<string>> {
      const file = await readFile_();
      return new Set(file.articles.map((article) => article.key));
    },

    async fillMissingImages(
      images: Array<{ key: string; imageUrl: string }>,
    ): Promise<number> {
      if (images.length === 0) return 0;

      return enqueue(async () => {
        const file = await readFile_();
        const wanted = new Map(
          images.map(({ key, imageUrl }) => [key, imageUrl]),
        );
        let filled = 0;
        for (const article of file.articles) {
          if (article.imageUrl) continue;
          const imageUrl = wanted.get(article.key);
          if (!imageUrl) continue;
          article.imageUrl = imageUrl;
          filled += 1;
        }
        if (filled > 0) await writeFile_(file);
        return filled;
      });
    },

    async claimImageChecks(
      limit: number,
      checkedAt: string,
    ): Promise<Array<{ key: string; link: string; sourceId: string }>> {
      if (limit <= 0) return [];

      return enqueue(async () => {
        const file = await readFile_();
        const due = file.articles
          .filter(
            (article) =>
              !article.imageUrl &&
              !article.imageCheckedAt &&
              article.publishedAt !== null &&
              Date.now() - Date.parse(article.publishedAt) <=
                IMAGE_LOOKUP_WINDOW_MS,
          )
          .slice(0, limit)
          .map(({ key, link, sourceId }) => ({ key, link, sourceId }));
        if (due.length === 0) return [];

        // Marked in the same lock as the claim, so an overlapping refresh waits for this
        // one to finish and then finds the work already spoken for.
        const claimed = new Set(due.map((entry) => entry.key));
        for (const article of file.articles) {
          if (claimed.has(article.key)) article.imageCheckedAt = checkedAt;
        }
        await writeFile_(file);
        return due;
      });
    },

    async addArticles(articles: StoredArticle[]): Promise<number> {
      if (articles.length === 0) return 0;

      return enqueue(async () => {
        const file = await readFile_();
        const known = new Set(file.articles.map((article) => article.key));

        // Filtered here rather than by the caller as well, because this is the only place
        // that knows what is already stored: a second caller racing the first would
        // otherwise put the same article in the file twice.
        const fresh = articles.filter((article) => !known.has(article.key));
        if (fresh.length === 0) return 0;

        file.articles.push(...fresh);
        await writeFile_(file);
        return fresh.length;
      });
    },

    async updateTranslations(
      rows: Array<{ key: string; title: string; summary: string }>,
    ): Promise<number> {
      if (rows.length === 0) return 0;

      return enqueue(async () => {
        const file = await readFile_();
        const wanted = new Map(rows.map((row) => [row.key, row]));
        let rewritten = 0;

        for (const article of file.articles) {
          const replacement = wanted.get(article.key);
          if (!replacement) continue;
          // Only ever a headline that never made it out of English. Rewriting a stored
          // Persian headline would mean a later, failed translation replacing a good one.
          if (isPersian(article.title)) continue;
          article.title = replacement.title;
          article.summary = replacement.summary;
          rewritten += 1;
        }
        if (rewritten > 0) await writeFile_(file);
        return rewritten;
      });
    },

    async setPublication(
      rows: Array<{ key: string; approvedAt: string | null }>,
    ): Promise<number> {
      if (rows.length === 0) return 0;

      return enqueue(async () => {
        const file = await readFile_();
        const wanted = new Map(rows.map((row) => [row.key, row.approvedAt]));
        let changed = 0;

        for (const article of file.articles) {
          if (!wanted.has(article.key)) continue;
          const requested = wanted.get(article.key) ?? null;

          // Publishing keeps the timestamp it already had. A reader is told when a story
          // appeared, and a story that was briefly taken down and put back up did not
          // appear twice — so re-publishing must not move the date forward and make the
          // archive claim a freshness the article does not have.
          if (requested !== null && article.approvedAt) continue;

          // `?? null` rather than `|| null`: a withdrawal writes an explicit null so the
          // key is written, which is what stops the next publish from looking like a
          // first publication to a reader watching the file.
          article.approvedAt = requested ?? null;
          changed += 1;
        }
        if (changed > 0) await writeFile_(file);
        return changed;
      });
    },

    async getArticle(key: string): Promise<StoredArticle | null> {
      const file = await readFile_();
      return file.articles.find((article) => article.key === key) ?? null;
    },

    async readRewrite(key: string): Promise<StoredNewsRewrite | null> {
      const file = await readRewrites();
      const row = file.rewrites[key];
      if (!row) return null;
      return {
        key: row.key,
        title: row.title,
        blocks: row.blocks,
        heroImage: row.heroImage,
        byline: row.byline,
        publishedAt: row.publishedAt,
        rewrittenAt: row.rewrittenAt,
        source: row.source,
        previousTitle: row.previousTitle ?? null,
        previousBlocks: row.previousBlocks ?? null,
      };
    },

    async saveRewrite(rewrite: NewsRewriteInput): Promise<void> {
      return enqueue(async () => {
        const news = await readFile_();
        const article = news.articles.find((entry) => entry.key === rewrite.key);
        if (!article) throw new Error(`[news] article ${rewrite.key} is not stored`);

        const rewrites = await readRewrites();
        const previous = rewrites.rewrites[rewrite.key];
        const rewrittenAt = new Date().toISOString();
        const source = rewrite.source ?? "deepseek-browser";

        rewrites.rewrites[rewrite.key] = {
          ...rewrite,
          rewrittenAt,
          source,
          previousTitle: article.title,
          previousSummary: article.summary,
          previousBlocks: previous?.blocks ?? null,
        };

        article.title = rewrite.title;
        article.summary = rewrite.summary;
        article.rewrittenAt = rewrittenAt;
        article.rewriteSource = source;

        await writeFile_(news);
        await writeRewrites(rewrites);
      });
    },

    async undoRewrite(key: string): Promise<boolean> {
      return enqueue(async () => {
        const rewrites = await readRewrites();
        const row = rewrites.rewrites[key];
        if (!row || row.previousTitle === null) return false;

        const news = await readFile_();
        const article = news.articles.find((entry) => entry.key === key);
        if (!article) return false;

        article.title = row.previousTitle;
        article.summary = row.previousSummary ?? "";

        if (row.previousBlocks === null) {
          article.rewrittenAt = null;
          article.rewriteSource = null;
          delete rewrites.rewrites[key];
        } else {
          const rewrittenAt = new Date().toISOString();
          article.rewrittenAt = rewrittenAt;
          article.rewriteSource = "restored";
          rewrites.rewrites[key] = {
            ...row,
            title: row.previousTitle,
            blocks: row.previousBlocks,
            rewrittenAt,
            source: "restored",
            previousTitle: null,
            previousSummary: null,
            previousBlocks: null,
          };
        }

        await writeFile_(news);
        await writeRewrites(rewrites);
        return true;
      });
    },

    async listArticles(limit: number): Promise<StoredArticle[]> {
      const file = await readFile_();
      // A copy before sorting: `file.articles` is the order they were added, and sorting
      // it in place would leave the file's own ordering changed for whoever reads it next.
      return [...file.articles].sort(byNewest).slice(0, limit);
    },

    async searchArticles(options: NewsDeskQuery): Promise<NewsDeskPage> {
      const file = await readFile_();
      const needle = options.query?.trim().toLowerCase() ?? "";
      const searched = file.articles.filter((article) => {
        if (options.sourceId && article.sourceId !== options.sourceId) return false;
        return matchesSearch(article, needle);
      });

      const published = searched.filter((article) => article.approvedAt != null).length;
      const drafts = searched.length - published;
      const status = options.status ?? "all";
      const matching =
        status === "published"
          ? searched.filter((article) => article.approvedAt != null)
          : status === "draft"
            ? searched.filter((article) => article.approvedAt == null)
            : searched;

      const sorted = [...matching].sort(
        options.sort === "oldest" ? byOldest : byNewest,
      );
      return {
        articles: sorted.slice(
          options.offset,
          options.offset + options.limit,
        ),
        matching: matching.length,
        published,
        drafts,
      };
    },

    async count(): Promise<number> {
      const file = await readFile_();
      return file.articles.length;
    },
  };
}

/**
 * Where the articles are being written, for the page's footer and for debugging.
 *
 * A relative path would be less alarming, but "where did that file come from" is the
 * first question asked when news looks wrong, and an answer needs the whole path.
 */
export function getNewsDataFilePath(): string {
  return DATA_FILE;
}

/**
 * Deletes the stored articles.
 *
 * Only for the site owner changing their mind about the format or the data — it is not
 * reachable from the app. Left out of the store interface on purpose: a news page that
 * can empty its own store is a news page with a button that clears the archive.
 */
export async function resetDiskNewsStore(): Promise<void> {
  await enqueue(async () => {
    if (!existsSync(DATA_FILE)) return;
    await unlink(DATA_FILE);
  });
}

/** Whether the file exists and can be read, without reading the whole thing. */
export async function newsStoreExists(): Promise<boolean> {
  try {
    await stat(DATA_FILE);
    return true;
  } catch {
    return false;
  }
}
