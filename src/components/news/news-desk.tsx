"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { NewsArticle } from "@/lib/news/aggregator";
import { slugFor } from "@/lib/news/slug";

/**
 * The administrator's desk: every scraped article, and a tick on the ones a reader sees.
 *
 * ## Why this is a separate screen from the news page
 *
 * `/news` answers "what has been published". This answers "what is waiting to be
 * published", which is the other half and cannot be derived from the first — a draft is
 * invisible there by design, so the page could not even list what it is missing. They
 * read the same store and nothing else; the only difference is the filter.
 *
 * ## The tick, and what it does not do
 *
 * Ticking an article publishes it. Unticking takes it down. Neither touches the article's
 * own text, its picture, or when the publisher wrote it — `publishedAt` here is the
 * moment the site chose to show it, which is a different date from the one on the card.
 *
 * No confirmation dialog. Removing a story from a public page is one tick that the same
 * person can untick, and a dialog on it would be a habit rather than a safeguard — the
 * thing worth being careful about is the publish, and that one is deliberate enough on
 * its own. What is not undoable here is nothing: both directions are reversible from this
 * same screen.
 */

type DeskArticle = NewsArticle;

interface DeskResponse {
  articles: DeskArticle[];
  publishedCount: number;
  draftCount: number;
}

/**
 * One answer from the backfill endpoint: the batch it just stored, and how much of the
 * six-month walk it is still holding back. The desk keeps answering "yes, go on" while
 * `remaining` is above zero.
 */
interface BackfillOutcomeResponse {
  collected: number;
  processed: number;
  stored: number;
  retried: number;
  remaining: number;
  rateLimited: boolean;
}

type LoadState = "loading" | "ready" | "error";

const BACKFILL_WAIT_MS = 20000;

export function NewsDesk() {
  const [state, setState] = useState<LoadState>("loading");
  const [articles, setArticles] = useState<DeskArticle[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Keys with a request in flight, so one slow row does not lock the whole desk. */
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [showDrafts, setShowDrafts] = useState(true);
  /** The scrape's live progress, shown while it walks the six months. */
  const [scrape, setScrape] = useState<{
    running: boolean;
    completed: number;
    remaining: number;
    done: boolean;
  } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch("/api/admin/news?limit=200", {
        cache: "no-store",
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(payload?.error?.message ?? "خبرها در دسترس نیست.");
      }
      const payload = (await response.json()) as DeskResponse;
      setArticles(payload.articles ?? []);
      setState("ready");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "خبرها در دسترس نیست.");
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * The six-month scrape, run to completion from one click.
   *
   * The endpoint does one batch per call and reports what is left, so a walk that would
   * die on the request wall as one request instead becomes several calls the desk makes
   * with a pause between them — the same pacing the translation endpoint asked of the
   * offline script, paid here in waiting rather than in JavaScript. Refreshing the list
   * once at the end, not every batch, keeps the desk from re-rendering a grid of cards it
   * is only half-deciding about.
   */
  const runBackfill = useCallback(async () => {
    setScrape({ running: true, completed: 0, remaining: 0, done: false });
    let completed = 0;

    for (;;) {
      try {
        const response = await fetch("/api/admin/news/backfill", {
          method: "POST",
        });
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          throw new Error(payload?.error?.message ?? "اسکرپ اخبار انجام نشد.");
        }
        const payload = (await response.json()) as BackfillOutcomeResponse;
        completed += payload.processed;
        setScrape({
          running: true,
          completed,
          remaining: payload.remaining,
          done: false,
        });

        if (payload.processed === 0 && payload.remaining > 0) {
          if (payload.rateLimited) {
            // A wholesale refusal clears on its own; waiting here is cheaper than a
            // message that ends the walk.
            await new Promise((resolve) =>
              setTimeout(resolve, BACKFILL_WAIT_MS),
            );
            continue;
          }
          break;
        }
        if (payload.remaining <= 0) {
          setScrape({ running: false, completed, remaining: 0, done: true });
          break;
        }
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "اسکرپ اخبار انجام نشد.",
        );
        setScrape({ running: false, completed, remaining: 0, done: false });
        await load();
        return;
      }
    }

    await load();
  }, [load]);

  const toggle = useCallback(
    async (article: DeskArticle) => {
      const key = article.id;
      const publishing = article.approvedAt === null;

      // Optimistic: a tick that waits for a round trip before it moves reads as a broken
      // control. The revert below puts the row back if the store disagrees.
      setArticles((current) =>
        current.map((row) =>
          row.id === key
            ? {
                ...row,
                approvedAt: publishing ? new Date().toISOString() : null,
              }
            : row,
        ),
      );
      setBusy((current) => new Set(current).add(key));

      try {
        const response = await fetch("/api/admin/news", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            publishing ? { publish: [key] } : { unpublish: [key] },
          ),
        });
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          throw new Error(payload?.error?.message ?? "تغییر وضعیت انجام نشد.");
        }
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "تغییر وضعیت انجام نشد.",
        );
        // Put the row back the way the store still has it.
        await load();
      } finally {
        setBusy((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
      }
    },
    [load],
  );

  const published = useMemo(
    () => articles.filter((article) => article.approvedAt !== null).length,
    [articles],
  );
  const drafts = articles.length - published;
  const shown = showDrafts
    ? articles
    : articles.filter((a) => a.approvedAt !== null);

  if (state === "loading") {
    return (
      <div
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
        data-testid="news-desk-loading"
      >
        {Array.from({ length: 6 }).map((_, index) => (
          <div
            key={index}
            className="h-40 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/40"
          />
        ))}
      </div>
    );
  }

  if (state === "error") {
    return (
      <div
        className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center"
        data-testid="news-desk-error"
      >
        <p className="text-sm font-bold text-red-200">{error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-4 rounded-full bg-red-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-red-300"
        >
          تلاش دوباره
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="news-desk">
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/40 p-3"
        data-testid="news-desk-scrape"
      >
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void runBackfill()}
            disabled={scrape?.running === true}
            data-testid="news-desk-scrape-btn"
            className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {scrape?.running ? "در حال جمع‌آوری…" : "اسکرپ ۶ ماه اخیر"}
          </button>
          {scrape?.running ? (
            <span
              className="text-xs text-amber-300"
              data-testid="news-desk-scrape-progress"
            >
              {scrape.completed.toLocaleString("fa-IR")} خبر اضافه شد
              {scrape.remaining > 0
                ? " · " + scrape.remaining.toLocaleString("fa-IR") + " مانده"
                : ""}
            </span>
          ) : null}
          {scrape?.done ? (
            <span
              className="text-xs text-emerald-300"
              data-testid="news-desk-scrape-done"
            >
              {/* The walk that stored nothing is a success, not a failure: it found the
                  archives already held. Said plainly, so a stored month is not mistaken
                  for a lost one. */}
              {scrape.completed > 0
                ? `تمام شد — ${scrape.completed.toLocaleString("fa-IR")} خبر به پیش‌نویس‌ها اضافه شد`
                : "چیز تازه‌ای نبود — خبرهای ۶ ماه اخیر قبلاً ذخیره شده‌اند."}
            </span>
          ) : null}
        </div>
        <p className="text-xs leading-5 text-slate-500">
          منبع اخبار: Chess.com، ChessBase، فیده و گاردیان — آخرین بازهٔ ۶ ماه.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-400">
          <span className="font-bold text-emerald-300">
            {published.toLocaleString("fa-IR")}
          </span>{" "}
          منتشرشده ·{" "}
          <span className="font-bold text-amber-300">
            {drafts.toLocaleString("fa-IR")}
          </span>{" "}
          پیش‌نویس
        </p>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={showDrafts}
            onChange={(event) => setShowDrafts(event.target.checked)}
            data-testid="news-desk-show-drafts"
            className="h-4 w-4 accent-cyan-400"
          />
          نمایش پیش‌نویس‌ها
        </label>
      </div>

      {error ? (
        <p
          className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-200"
          data-testid="news-desk-inline-error"
        >
          {error}
        </p>
      ) : null}

      {shown.length === 0 ? (
        <p
          className="rounded-2xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400"
          data-testid="news-desk-empty"
        >
          {articles.length === 0
            ? "هنوز خبری جمع نشده است. همین صفحه را تازه کنید."
            : "همه‌ی خبرها منتشر شده‌اند."}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((article) => {
            const isPublished = article.approvedAt !== null;
            return (
              <article
                key={article.id}
                className={[
                  "flex flex-col overflow-hidden rounded-2xl border transition",
                  isPublished
                    ? "border-emerald-500/40 bg-emerald-500/[0.06]"
                    : "border-slate-800 bg-slate-900/40",
                ].join(" ")}
                data-testid={`news-desk-row-${article.id}`}
              >
                <div className="aspect-[16/9] w-full overflow-hidden bg-slate-800">
                  {article.imageUrl ? (
                    // The proxy, same as the reader's card: publishers' pictures are not
                    // ours to hotlink and most refuse a direct request anyway.
                    <img
                      src={`/api/news/image?url=${encodeURIComponent(article.imageUrl)}`}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover"
                    />
                  ) : null}
                </div>

                <div className="flex flex-1 flex-col gap-2 p-3">
                  <p className="text-xs font-medium text-slate-400">
                    {article.sourceLabel}
                  </p>
                  <h3 className="line-clamp-3 text-sm font-bold leading-6 text-slate-100">
                    {article.title}
                  </h3>
                  <p className="line-clamp-2 text-xs leading-5 text-slate-500">
                    {article.summary}
                  </p>

                  <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                    <a
                      href={`/news/${slugFor(article.id)}`}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-xs text-slate-500 underline-offset-2 hover:text-slate-300 hover:underline"
                    >
                      پیش‌نمایش
                    </a>
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-bold">
                      <input
                        type="checkbox"
                        checked={isPublished}
                        disabled={busy.has(article.id)}
                        onChange={() => void toggle(article)}
                        data-testid={`news-desk-toggle-${article.id}`}
                        className="h-4 w-4 accent-emerald-400 disabled:opacity-50"
                      />
                      <span
                        className={
                          isPublished ? "text-emerald-300" : "text-slate-400"
                        }
                      >
                        {busy.has(article.id)
                          ? "…"
                          : isPublished
                            ? "منتشر شده"
                            : "پیش‌نویس"}
                      </span>
                    </label>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
