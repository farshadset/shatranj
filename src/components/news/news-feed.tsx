"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { NewsArticle, NewsFeedResult } from "@/lib/news/aggregator";
import {
  formatPersianDate,
  formatRelativeTime,
  toPersianDigits,
} from "@/lib/news/format";
import { slugFor } from "@/lib/news/slug";
import { PageRail } from "@/components/home/page-rail";
import { AdminSignOut } from "@/components/admin/admin-sign-out";

/** The filters, in the order they are offered. `all` first, then each source in order. */
type FilterId = "all" | string;

/**
 * How many stories the archive gives at a time.
 *
 * The same number the server uses when it is not told otherwise, so the first load and
 * every "load more" after it are the same size and the reader is not left wondering why
 * the second press gave twice as many as the first.
 */
const PAGE_SIZE = 40;

interface NewsFeedState {
  articles: NewsArticle[];
  sources: NewsFeedResult["sources"];
  fetchedAt: string | null;
  stale: boolean;
  failedSourceIds: string[];
  /** How many articles this refresh added. Shown so "nothing new" is not silent. */
  newArticleCount: number;
  /** How many articles are kept in total, which is more than the page shows. */
  storedCount: number;
  /**
   * Whether the archive has anything past what this response carried.
   *
   * The server's answer rather than something worked out here: the store's own count
   * includes articles that could not be translated and are never listed, so counting
   * against it offers "load more" for ever on a button that can only return nothing.
   */
  hasMore: boolean;
}

/**
 * Reading the feed from the API rather than importing the aggregator.
 *
 * The aggregator scrapes four publishers and calls a translation service, and none of that
 * should happen in a browser bundle — it would expose the endpoint and put a scraping loop
 * on every visitor. The route does the same work and this only sees the finished list.
 */
async function readFeed(
  options: { refresh?: boolean; offset?: number; limit?: number } = {},
): Promise<NewsFeedResult> {
  const query = new URLSearchParams();
  if (options.refresh) query.set("refresh", "1");
  // The archive is a window: `offset` says how far back this request starts, and the
  // server clamps both. Sent as a query rather than as a page number because the feed is
  // sorted by date and articles arrive all the time — a page number would make the list
  // shift under the reader, and "load more" would start skipping.
  if (options.offset) query.set("offset", String(options.offset));
  if (options.limit) query.set("limit", String(options.limit));

  const suffix = query.toString();
  const response = await fetch(`/api/news${suffix ? `?${suffix}` : ""}`, {
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error("خبرها در دسترس نیست.");
  }
  return (await response.json()) as NewsFeedResult;
}

/**
 * The colour behind a source's badge.
 *
 * The accent travels as a hex string from the API rather than as a class name, because a
 * class name cannot be built from data at runtime and Tailwind would not generate it.
 */
function SourceBadge({
  article,
  large = false,
}: {
  article: NewsArticle;
  large?: boolean;
}) {
  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold",
        large ? "sm:text-xs" : "",
      ].join(" ")}
      style={{
        color: article.sourceAccent,
        backgroundColor: `${article.sourceAccent}1a`,
        boxShadow: `inset 0 0 0 1px ${article.sourceAccent}33`,
      }}
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: article.sourceAccent }}
      />
      <span
        dir={
          article.sourceId === "chess-com" || article.sourceId === "chessbase"
            ? "ltr"
            : "rtl"
        }
      >
        {article.sourceLabel}
      </span>
    </span>
  );
}

/**
 * How long ago this was.
 *
 * No hydration guard is needed and none is used: an article only reaches the page after the
 * feed has been fetched, which happens in an effect, so this text is never part of the
 * server-rendered markup and there is nothing for the browser's first paint to disagree
 * with. Rendering it only after mount instead would cost a layout shift on every card to
 * protect against a mismatch that cannot happen.
 */
function PublishedAt({ isoDate }: { isoDate: string | null }) {
  if (!isoDate) return null;
  return (
    <time
      dateTime={isoDate}
      data-testid="news-published-at"
      className="text-xs font-medium text-slate-500"
    >
      {formatRelativeTime(isoDate)}
    </time>
  );
}

/**
 * One article in the list.
 *
 * The whole card is the link. A card whose only link is its headline is a small target, and
 * the reader's intent when they tap a news card is unambiguous — they are not choosing
 * between "open the story" and "open the publisher".
 */
function NewsCard({ article }: { article: NewsArticle }) {
  const persianDate = formatPersianDate(article.publishedAt);

  return (
    <Link
      href={`/news/${slugFor(article.id)}`}
      data-testid="news-card"
      className="group flex flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60 transition hover:border-slate-600 hover:bg-slate-900/90"
    >
      {/* The picture first, flush to the edges of the card: a news list is scanned,
          and a headline is recognised by its picture a good deal faster than it is
          read. The flat block underneath it is what is shown while the picture is on
          its way, so the card never jumps when it arrives. */}
      {article.imageUrl ? (
        <span
          className="relative block w-full overflow-hidden bg-slate-800"
          style={{ aspectRatio: "16 / 9" }}
          data-testid="news-card-media"
        >
          <span
            aria-hidden="true"
            className="absolute inset-0 animate-pulse bg-slate-800"
          />
          <img
            src={`/api/news/image?url=${encodeURIComponent(article.imageUrl)}`}
            alt=""
            loading="lazy"
            decoding="async"
            data-testid="news-card-image"
            className="relative h-full w-full object-cover animate-fade-in"
          />
        </span>
      ) : null}

      <div className="card-body flex flex-col gap-2 p-4">
        <h3 className="text-base font-bold leading-7 text-slate-100 transition group-hover:text-cyan-200">
          {article.title}
        </h3>

        {article.summary ? (
          <p className="line-clamp-3 text-xs leading-6 text-slate-400">
            {article.summary}
          </p>
        ) : null}

        {/* The publisher as a tag and the day it was published, which is what a reader
            deciding whether to open something needs before the paragraph does. */}
        <div className="meta mt-1 flex items-center gap-2">
          <div className="tags-wrap flex flex-wrap items-center gap-1.5">
            <SourceBadge article={article} />
          </div>
          {persianDate ? (
            <div aria-hidden="true" className="sep h-3 w-px bg-slate-700" />
          ) : null}
          {persianDate ? (
            <span className="date text-xs font-medium text-slate-500">
              {persianDate}
            </span>
          ) : null}
        </div>
      </div>
    </Link>
  );
}

/** Placeholder cards shown while the first load is in flight. */
function NewsSkeleton() {
  return (
    <div
      data-testid="news-skeleton"
      className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/40 p-4"
    >
      <div className="h-5 w-24 animate-pulse rounded-full bg-slate-800" />
      <div className="h-4 w-full animate-pulse rounded bg-slate-800/80" />
      <div className="h-4 w-5/6 animate-pulse rounded bg-slate-800/80" />
      <div className="h-3 w-full animate-pulse rounded bg-slate-800/50" />
      <div className="h-3 w-2/3 animate-pulse rounded bg-slate-800/50" />
    </div>
  );
}

/**
 * Chess news, scraped from the publishers' own feeds and translated to Persian.
 *
 * This is a page of its own rather than another tab of the home shell, because unlike the
 * other sections it is not a mode of playing: it is somewhere to go, with its own URL, and
 * the reader can come back to it without going through the home screen.
 *
 * The layout is the one the rest of the site uses — a right-hand rail on a desktop, a
 * bottom bar on a phone — so the news page is not the one screen in the app that navigates
 * somewhere else.
 */
export function NewsFeed() {
  const [state, setState] = useState<NewsFeedState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [activeFilter, setActiveFilter] = useState<FilterId>("all");
  const [query, setQuery] = useState("");

  const load = useCallback(async (options: { refresh?: boolean } = {}) => {
    setError(null);
    if (options.refresh) setIsRefreshing(true);

    try {
      const feed = await readFeed(options);
      setState({
        articles: feed.articles,
        sources: feed.sources,
        fetchedAt: feed.fetchedAt,
        stale: feed.stale,
        failedSourceIds: feed.failedSourceIds ?? [],
        newArticleCount: feed.newArticleCount ?? 0,
        storedCount: feed.storedCount ?? feed.articles.length,
        hasMore: feed.hasMore ?? false,
      });
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "خبرها در دسترس نیست.");
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  /**
   * Adds the next window to the list rather than replacing it.
   *
   * Replaces nothing on purpose: a reader who has read forty stories and asked for forty
   * more is looking for one list, and swapping it for a second page of forty with the
   * first one gone would mean scrolling back up to remember what they had already read.
   *
   * Keyed on the article id rather than appended blindly. Two windows fetched a minute
   * apart can overlap — an article published in between shifts everything after it — and
   * without this the same card appears twice in the list, which reads as a bug in the
   * scraper rather than as an archive being walked.
   */
  const loadMore = useCallback(async () => {
    setError(null);
    setIsLoadingMore(true);

    try {
      const already = state?.articles.length ?? 0;
      const feed = await readFeed({ offset: already, limit: PAGE_SIZE });

      setState((current) =>
        current
          ? {
              ...current,
              articles: [
                ...current.articles,
                ...feed.articles.filter(
                  (article) => !current.articles.some((seen) => seen.id === article.id),
                ),
              ],
              storedCount: feed.storedCount ?? current.storedCount,
              hasMore: feed.hasMore ?? false,
            }
          : current,
      );
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "خبرها در دسترس نیست.");
    } finally {
      setIsLoadingMore(false);
    }
  }, [state?.articles.length]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * The list after the source filter and the search box.
   *
   * The search matches the Persian title and falls back to the English one, because a
   * reader who knows the story by its original name — "Nakamura", "FIDE" — should not have
   * to know what the translation called it to find it.
   */
  const visibleArticles = useMemo(() => {
    const articles = state?.articles ?? [];
    const bySource =
      activeFilter === "all"
        ? articles
        : articles.filter((a) => a.sourceId === activeFilter);
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return bySource;
    return bySource.filter(
      (article) =>
        article.title.toLowerCase().includes(trimmed) ||
        article.titleOriginal.toLowerCase().includes(trimmed),
    );
  }, [state, activeFilter, query]);

  /** The newest article, which gets the full-width card above the rest. */
  const leadArticle =
    activeFilter === "all" && !query.trim() ? visibleArticles[0] : undefined;
  const restArticles = leadArticle ? visibleArticles.slice(1) : visibleArticles;

  const counts = useMemo(() => {
    const bySource: Record<string, number> = {
      all: state?.articles.length ?? 0,
    };
    for (const article of state?.articles ?? []) {
      bySource[article.sourceId] = (bySource[article.sourceId] ?? 0) + 1;
    }
    return bySource;
  }, [state]);

  const isLoading = state === null && error === null;

  /** Whether the archive has anything past what is on screen. */
  const hasMore = state?.hasMore ?? false;

  return (
    // The rail, as every page outside the home page has it. The news page was the
    // one page that had gone without, and a reader who came to it from the rail
    // lost the one control the other pages all offer: a way back that costs
    // nothing.
    <main
      className="flex min-h-screen flex-col bg-[#080D1E] text-slate-100 lg:flex-row"
      data-testid="news-page"
    >
      <PageRail activeDestinationId="news" />
      <div className="min-w-0 flex-1">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-6 sm:py-8">
          <header className="flex items-center justify-between gap-3">
            <Link
              href="/"
              data-testid="news-back-btn"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="h-3.5 w-3.5"
              >
                <path d="M9 6l6 6-6 6" />
              </svg>
              بازگشت
            </Link>

            <button
              type="button"
              onClick={() => void load({ refresh: true })}
              disabled={isRefreshing}
              data-testid="news-refresh-btn"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className={[
                  "h-3.5 w-3.5",
                  isRefreshing ? "animate-spin" : "",
                ].join(" ")}
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6" />
              </svg>
              {isRefreshing ? "در حال به‌روزرسانی…" : "به‌روزرسانی"}
            </button>

            {/* The news section is the administrator's, so this page is where signing out
                of it belongs — there is nowhere else on the site to sign out from. */}
            <AdminSignOut />
          </header>

          <section className="relative overflow-hidden rounded-3xl border border-slate-800 bg-gradient-to-l from-cyan-500/10 via-slate-900/70 to-slate-900/70 p-5 sm:p-7">
            {/* A faint rook-grid behind the title, so the header reads as chess without
              carrying an image that has to load before it can be seen. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-16 -start-16 h-56 w-56 rounded-full bg-cyan-400/10 blur-3xl"
            />
            <div className="relative">
              <h1 className="text-2xl font-black tracking-tight text-slate-100 sm:text-3xl">
                اخبار شطرنج
              </h1>
              <p className="mt-2 max-w-xl text-sm leading-7 text-slate-400">
                تازه‌ترین خبرهای دنیای شطرنج، مستقیماً از وب‌سایت‌های خبری و
                به‌صورت خودکار به فارسی ترجمه می‌شود.
              </p>

              {state?.fetchedAt ? (
                <p className="mt-3 flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
                  <span>
                    آخرین به‌روزرسانی: {formatRelativeTime(state.fetchedAt)}
                  </span>
{/* How much arrived and how much is there. The list below is a window onto
                      the archive rather than everything there is, and without these numbers a
                      reader would assume they had seen it all.

                      `storedCount` is what the store holds, which now includes drafts — and a
                      reader is shown the number the store reported without knowing what a draft
                      is, so "۹۱ خبر ذخیره‌شده" beside six visible stories reads as ninety-one
                      stories being withheld. Counted here instead, from what actually came back:
                      a reader's count can only ever be a count of what a reader may see. */}
                  <span
                    data-testid="news-stored-count"
                    className="rounded-full bg-slate-800 px-2 py-0.5 font-bold text-slate-400"
                  >
                    {toPersianDigits(String(state.articles.length))} خبر منتشرشده
                  </span>
                  {state.stale ? (
                    <span
                      data-testid="news-stale-badge"
                      className="rounded-full bg-amber-500/15 px-2 py-0.5 font-bold text-amber-300"
                    >
                      در حال به‌روزرسانی
                    </span>
                  ) : null}
                  {state.failedSourceIds.length > 0 ? (
                    <span
                      data-testid="news-failed-sources"
                      className="rounded-full bg-slate-800 px-2 py-0.5 font-bold text-slate-400"
                    >
                      {toPersianDigits(String(state.failedSourceIds.length))}{" "}
                      منبع در دسترس نبود
                    </span>
                  ) : null}
                </p>
              ) : null}
            </div>
          </section>

          <section className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div
              className="flex flex-1 flex-wrap gap-2"
              data-testid="news-source-filters"
            >
              <button
                type="button"
                onClick={() => setActiveFilter("all")}
                data-testid="news-filter-all"
                className={[
                  "rounded-full px-3 py-1.5 text-xs font-bold transition",
                  activeFilter === "all"
                    ? "bg-cyan-400 text-slate-950"
                    : "border border-slate-700 text-slate-300 hover:border-slate-500",
                ].join(" ")}
              >
                همه
                <span className="ms-1.5 opacity-70">
                  {toPersianDigits(String(counts.all ?? 0))}
                </span>
              </button>
              {(state?.sources ?? []).map((source) => {
                const isActive = activeFilter === source.id;
                return (
                  <button
                    key={source.id}
                    type="button"
                    onClick={() => setActiveFilter(source.id)}
                    data-testid={`news-filter-${source.id}`}
                    className={[
                      "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition",
                      isActive
                        ? "text-slate-950"
                        : "border border-slate-700 text-slate-300 hover:border-slate-500",
                    ].join(" ")}
                    style={
                      isActive ? { backgroundColor: source.accent } : undefined
                    }
                  >
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full"
                      style={{
                        backgroundColor: isActive ? "#0B1120" : source.accent,
                      }}
                    />
                    <span
                      dir={
                        source.id === "chess-com" || source.id === "chessbase"
                          ? "ltr"
                          : "rtl"
                      }
                    >
                      {source.label}
                    </span>
                    <span className="opacity-70">
                      {toPersianDigits(String(counts[source.id] ?? 0))}
                    </span>
                  </button>
                );
              })}
            </div>

            <label className="relative block sm:w-56">
              <span className="sr-only">جستجو در اخبار</span>
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 end-3 my-auto h-4 w-4 text-slate-500"
              >
                <path d="M21 21l-4.35-4.35M17 11a6 6 0 1 1-12 0 6 6 0 0 1 12 0z" />
              </svg>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="جستجو در اخبار"
                data-testid="news-search-input"
                className="w-full rounded-full border border-slate-700 bg-slate-900/60 py-2 ps-4 pe-9 text-xs font-medium text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-cyan-400/60"
              />
            </label>
          </section>

          {error ? (
            <div
              data-testid="news-error"
              className="flex flex-col items-center gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-8 text-center"
            >
              <p className="text-sm font-bold text-red-200">{error}</p>
              <button
                type="button"
                onClick={() => void load({ refresh: true })}
                data-testid="news-error-retry"
                className="rounded-full bg-red-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-red-300"
              >
                تلاش دوباره
              </button>
            </div>
          ) : null}

          {isLoading ? (
            <div
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
              data-testid="news-loading"
            >
              {Array.from({ length: 6 }).map((_, index) => (
                <NewsSkeleton key={index} />
              ))}
            </div>
          ) : null}

          {!isLoading && !error && leadArticle ? (
            <Link
              href={`/news/${slugFor(leadArticle.id)}`}
              data-testid="news-lead-card"
              className="group relative block overflow-hidden rounded-3xl border border-slate-800 bg-slate-900/60 p-5 transition hover:border-slate-600 sm:p-7"
            >
              <span
                aria-hidden="true"
                className="absolute inset-0 opacity-[0.07]"
                style={{
                  background: `radial-gradient(120% 100% at 100% 0%, ${leadArticle.sourceAccent}, transparent 60%)`,
                }}
              />
              <div className="relative flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <SourceBadge article={leadArticle} large />
                  <PublishedAt isoDate={leadArticle.publishedAt} />
                </div>
                <span
                  data-testid="news-lead-link"
                  className="text-lg font-black leading-8 text-slate-100 transition group-hover:text-cyan-200 sm:text-xl sm:leading-9"
                >
                  {leadArticle.title}
                </span>
                {leadArticle.summary ? (
                  <p className="max-w-3xl text-sm leading-8 text-slate-400">
                    {leadArticle.summary}
                  </p>
                ) : null}
                <span
                  data-testid="news-lead-read-more"
                  className="mt-1 inline-flex w-fit items-center gap-1.5 rounded-full bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition group-hover:bg-cyan-300"
                >
                  خواندن متن کامل
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="h-3.5 w-3.5"
                  >
                    <path d="M14 6l-6 6 6 6" />
                  </svg>
                </span>
              </div>
            </Link>
          ) : null}

          {!isLoading && !error && restArticles.length > 0 ? (
            <div
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
              data-testid="news-list"
            >
              {restArticles.map((article) => (
                <NewsCard key={article.id} article={article} />
              ))}
            </div>
          ) : null}

          {!isLoading &&
          !error &&
          visibleArticles.length === 0 &&
          state !== null ? (
            <p
              data-testid="news-empty"
              className="rounded-2xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400"
            >
              خبری برای نمایش پیدا نشد.
            </p>
          ) : null}

          {/* The archive is a year deep and the page opens on forty of it, so the rest is
              one press away rather than forty pages of pagination. It sits below the list
              rather than at the top because the point of it is to be reached after the
              stories already on screen have been looked at. */}
          {hasMore ? (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={isLoadingMore}
                data-testid="news-load-more"
                className="rounded-full border border-slate-700 bg-slate-900/60 px-5 py-2.5 text-sm font-bold text-slate-200 transition hover:border-cyan-400 hover:text-cyan-200 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isLoadingMore ? "در حال بارگذاری…" : "خبرهای بیشتر"}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </main>
  );
}
