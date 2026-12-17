"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { useRouter } from "next/navigation";
import type { NewsArticle } from "@/lib/news/aggregator";
import { slugFor } from "@/lib/news/slug";
import {
  formatPersianDate,
  formatRelativeTime,
  toPersianDigits,
} from "@/lib/news/format";
import { DeepSeekBar } from "./deepseek-bar";
import { useDeepSeekRewrite } from "./use-deepseek-rewrite";

/**
 * The administrator's desk: every scraped article, and the decisions about which
 * readers see.
 *
 * ## Why this is a separate screen from the news page
 *
 * `/news` answers "what has been published". This answers "what is waiting to be
 * published", which is the other half and cannot be derived from the first — a draft is
 * invisible there by design, so the page could not even list what it is missing. They
 * read the same store and nothing else; the only difference is the filter.
 *
 * ## Why the desk asks the server for pages
 *
 * The archive is kept forever, and the scrape can add six months in one sitting. The
 * desk therefore sends its search, status, source, order and page to the API rather
 * than fetching a large list and filtering in the browser: a client-side filter would
 * silently stop finding rows past the first hundred, and reading the whole archive on
 * every keystroke is the opposite of what a search box should do.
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
 *
 * An untranslated article cannot be published: the reader's feed drops it, so the tick
 * would look like it worked while nothing appeared. It can still be withdrawn, because
 * a row that was published before its translation failed must be removable.
 */

type DeskArticle = NewsArticle;
type DeskStatus = "all" | "draft" | "published";
type DeskSort = "newest" | "oldest";
type LoadState = "loading" | "ready" | "error";

interface DeskSource {
  id: string;
  label: string;
}

interface DeskResponse {
  articles: DeskArticle[];
  /** Rows matching the active status, search and source. */
  total: number;
  /** Rows matching search and source, regardless of status. */
  publishedCount: number;
  draftCount: number;
  limit: number;
  offset: number;
  /** The server refuses to scrape by itself; the laptop's bridge has to do it. */
  localOnly?: boolean;
  sources: DeskSource[];
}

/**
 * One answer from the backfill endpoint: the batch it just stored, how much of this
 * piece it is still holding back, and the FIDE cursor for the next call. The desk keeps
 * going while either `remaining` or `fideHasMore` says there is more.
 */
interface BackfillSourceResponse {
  id: string;
  label: string;
  items: number;
  error: string | null;
  status: number | null;
}

interface BackfillOutcomeResponse {
  collected: number;
  processed: number;
  stored: number;
  retried: number;
  remaining: number;
  rateLimited: boolean;
  sources: BackfillSourceResponse[];
  nextFidePage: number;
  fideHasMore: boolean;
  skipped: number;
}

const PAGE_SIZES = [24, 48, 96] as const;
const SELECT_ALL_PAGE_SIZE = 96;
const BACKFILL_WAIT_MS = 20000;
const BACKFILL_MAX_WAITS = 6;
const SEARCH_DEBOUNCE_MS = 300;

const STATUS_TABS: ReadonlyArray<{ id: DeskStatus; label: string }> = [
  { id: "all", label: "همه" },
  { id: "draft", label: "پیش‌نویس" },
  { id: "published", label: "منتشرشده" },
];

function persianNumber(value: number): string {
  return toPersianDigits(value.toLocaleString("fa-IR"));
}

export function NewsDesk() {
  const router = useRouter();
  const [state, setState] = useState<LoadState>("loading");
  const [data, setData] = useState<DeskResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [status, setStatus] = useState<DeskStatus>("all");
  const [source, setSource] = useState("");
  const [sort, setSort] = useState<DeskSort>("newest");
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);
  const [offset, setOffset] = useState(0);

  /** Keys with a request in flight, so one slow row does not lock the whole desk. */
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectedCatalog, setSelectedCatalog] = useState<DeskArticle[] | null>(null);
  const [selectingAll, setSelectingAll] = useState(false);

  /** The scrape's live progress, shown while it walks the six months. */
  const [scrape, setScrape] = useState<{
    running: boolean;
    completed: number;
    remaining: number;
    skipped: number;
    done: boolean;
    sources: BackfillSourceResponse[];
  } | null>(null);

  /** The newest request wins; a slow earlier one must not overwrite a newer answer. */
  const request = useRef<AbortController | null>(null);
  const selectAll = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => request.current?.abort();
  }, []);

  useEffect(() => {
    const timer = setTimeout(
      () => setDebouncedQuery(query.trim()),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [query]);

  // A filter change is a new question, so it starts at the first page without a
  // selection carried over from a row that may not even be on the screen any more.
  useEffect(() => {
    setOffset(0);
  }, [debouncedQuery, status, source, sort, pageSize]);

  useEffect(() => {
    setSelected(new Set());
    setSelectedCatalog(null);
  }, [debouncedQuery, status, source, sort, pageSize, offset]);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;

    setError(null);
    setRefreshing(true);

    try {
      const parameters = new URLSearchParams({
        limit: String(pageSize),
        offset: String(offset),
        status,
        sort,
      });
      if (debouncedQuery) parameters.set("q", debouncedQuery);
      if (source) parameters.set("source", source);

      const response = await fetch(`/api/admin/news?${parameters.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(payload?.error?.message ?? "خبرها در دسترس نیست.");
      }
      const payload = (await response.json()) as DeskResponse;
      if (controller.signal.aborted) return;
      setData(payload);
      setState("ready");
    } catch (cause) {
      if (
        controller.signal.aborted ||
        (cause instanceof DOMException && cause.name === "AbortError")
      ) {
        return;
      }
      setError(cause instanceof Error ? cause.message : "خبرها در دسترس نیست.");
      setState((current) => (current === "ready" ? "ready" : "error"));
    } finally {
      if (!controller.signal.aborted) setRefreshing(false);
    }
  }, [debouncedQuery, status, source, sort, pageSize, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  const deepseek = useDeepSeekRewrite(load);
  const bridge = deepseek.bridge;

  // A row can fall off the end after a publish shrinks the filtered list; walk back to
  // the last page that still has rows rather than showing an empty screen over a pager
  // that says there are five.
  useEffect(() => {
    if (!data) return;
    if (data.total > 0 && offset >= data.total) {
      setOffset(Math.max(0, Math.floor((data.total - 1) / pageSize) * pageSize));
    }
  }, [data, offset, pageSize]);

  const articles = data?.articles ?? [];
  const localOnly = data?.localOnly === true;
  const publishedCount = data?.publishedCount ?? 0;
  const draftCount = data?.draftCount ?? 0;
  const totalMatching = data?.total ?? 0;
  const filtered = debouncedQuery !== "" || source !== "" || status !== "all";

  const allSelected =
    articles.length > 0 &&
    articles.every((article) => selected.has(article.id));
  const allMatchingSelected =
    totalMatching > 0 && selected.size === totalMatching;

  useEffect(() => {
    if (selectAll.current) {
      selectAll.current.indeterminate = selected.size > 0 && !allSelected;
    }
  }, [selected, allSelected]);

  const selectedRows = useMemo(
    () =>
      (selectedCatalog ?? articles).filter((article) =>
        selected.has(article.id),
      ),
    [articles, selected, selectedCatalog],
  );
  const selectedPublishable = selectedRows.filter(
    (article) => article.approvedAt === null && article.isTranslated,
  ).length;
  const selectedPublished = selectedRows.filter(
    (article) => article.approvedAt !== null,
  ).length;

  const toggleSelected = useCallback(
    (id: string) => {
      setSelected((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      setSelectedCatalog((current) => {
        if (!current || current.some((article) => article.id === id)) {
          return current;
        }
        const article = articles.find((entry) => entry.id === id);
        return article ? [...current, article] : current;
      });
    },
    [articles],
  );

  /**
   * The card is the link. The tick, the source link and the DeepSeek controls live inside
   * it, so a click that landed on one of those must not also navigate — otherwise ticking
   * a story would open it, and the card would fight its own buttons.
   */
  const openArticle = useCallback(
    (event: MouseEvent<HTMLElement>, id: string) => {
      if (event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("a,button,input,label,select,textarea")
      ) {
        return;
      }
      router.push(`/news/${slugFor(id)}`);
    },
    [router],
  );

  const selectAllOnPage = useCallback(
    (checked: boolean) => {
      setSelected(
        checked ? new Set(articles.map((article) => article.id)) : new Set(),
      );
      setSelectedCatalog(null);
    },
    [articles],
  );

  const fetchAllMatching = useCallback(async (): Promise<DeskArticle[]> => {
    const all: DeskArticle[] = [];
    let nextOffset = 0;

    for (;;) {
      const parameters = new URLSearchParams({
        limit: String(SELECT_ALL_PAGE_SIZE),
        offset: String(nextOffset),
        status,
        sort,
      });
      if (debouncedQuery) parameters.set("q", debouncedQuery);
      if (source) parameters.set("source", source);

      const response = await fetch(`/api/admin/news?${parameters.toString()}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(payload?.error?.message ?? "خبرها در دسترس نیست.");
      }

      const payload = (await response.json()) as DeskResponse;
      all.push(...payload.articles);
      if (payload.articles.length === 0 || all.length >= payload.total) break;
      nextOffset += payload.articles.length;
    }

    return all;
  }, [debouncedQuery, status, source, sort]);

  const selectAllResults = useCallback(
    async (checked: boolean) => {
      if (!checked) {
        setSelected(new Set());
        setSelectedCatalog(null);
        return;
      }

      setSelectingAll(true);
      setError(null);
      try {
        const all = await fetchAllMatching();
        setSelected(new Set(all.map((article) => article.id)));
        setSelectedCatalog(all);
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "انتخاب همه انجام نشد.",
        );
      } finally {
        setSelectingAll(false);
      }
    },
    [fetchAllMatching],
  );

  const toggle = useCallback(
    async (article: DeskArticle) => {
      const publishing = article.approvedAt === null;
      if (publishing && !article.isTranslated) return;

      const id = article.id;
      const approvedAt = publishing ? new Date().toISOString() : null;

      setSelected((current) => {
        if (!current.has(id)) return current;
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      setBusy((current) => new Set(current).add(id));

      // Optimistic: a tick that waits for a round trip before it moves reads as a broken
      // control. The reload below is the truth, and puts the row back if the store
      // disagrees.
      setData((current) => {
        if (!current) return current;
        const stillMatches =
          status === "all" || (status === "published") === publishing;
        return {
          ...current,
          articles: stillMatches
            ? current.articles.map((row) =>
                row.id === id ? { ...row, approvedAt } : row,
              )
            : current.articles.filter((row) => row.id !== id),
          total: stillMatches ? current.total : Math.max(0, current.total - 1),
          publishedCount: Math.max(
            0,
            current.publishedCount + (publishing ? 1 : -1),
          ),
          draftCount: Math.max(0, current.draftCount + (publishing ? -1 : 1)),
        };
      });

      try {
        const response = await fetch("/api/admin/news", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            publishing ? { publish: [id] } : { unpublish: [id] },
          ),
        });
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          throw new Error(payload?.error?.message ?? "تغییر وضعیت انجام نشد.");
        }
        // The store has it; the reload is the truth for the counts and for the row that
        // just left the active tab.
        void load();
      } catch (cause) {
        // Reload first, then speak: `load` clears the last error when it starts, so a
        // message set before it would be wiped before a person could read it.
        await load();
        setError(
          cause instanceof Error ? cause.message : "تغییر وضعیت انجام نشد.",
        );
      } finally {
        setBusy((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    },
    [load, status],
  );

  const bulkUpdate = useCallback(
    async (publishing: boolean) => {
      const keys = selectedRows
        .filter((article) =>
          publishing
            ? article.approvedAt === null && article.isTranslated
            : article.approvedAt !== null,
        )
        .map((article) => article.id);
      if (keys.length === 0) return;

      setError(null);
      setBusy((current) => new Set([...current, ...keys]));
      try {
        const response = await fetch("/api/admin/news", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            publishing ? { publish: keys } : { unpublish: keys },
          ),
        });
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          throw new Error(
            payload?.error?.message ?? "تغییر وضعیت انجام نشد.",
          );
        }
        setSelected(new Set());
        setSelectedCatalog(null);
        void load();
      } catch (cause) {
        await load();
        setError(
          cause instanceof Error ? cause.message : "تغییر وضعیت انجام نشد.",
        );
      } finally {
        setBusy((current) => {
          const next = new Set(current);
          for (const key of keys) next.delete(key);
          return next;
        });
      }
    },
    [load, selectedRows],
  );

  /**
   * The six-month scrape, run to completion from one click.
   *
   * The endpoint does one batch per call and reports what is left, so a walk that would
   * die on the request wall as one request instead becomes several calls the desk makes
   * with a pause between them. Refreshing the list once at the end, not every batch, keeps
   * the desk from re-rendering a grid of cards it is only half-deciding about.
   */
  const runBackfill = useCallback(async () => {
    setScrape({
      running: true,
      completed: 0,
      remaining: 0,
      skipped: 0,
      done: false,
      sources: [],
    });
    let completed = 0;
    let skipped = 0;
    let fideStartPage = 1;
    let rateLimitWaits = 0;

    for (;;) {
      const previousPage = fideStartPage;
      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (bridge?.token) headers["X-DeepSeek-Token"] = bridge.token;
        const response = await fetch(
          bridge ? `${bridge.url}/backfill` : "/api/admin/news/backfill",
          {
            method: "POST",
            cache: "no-store",
            headers,
            body: JSON.stringify({ fideStartPage }),
          },
        );
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          throw new Error(payload?.error?.message ?? "اسکرپ اخبار انجام نشد.");
        }
        const payload = (await response.json()) as BackfillOutcomeResponse;
        completed += payload.processed;
        skipped += payload.skipped ?? 0;
        fideStartPage = payload.nextFidePage ?? fideStartPage;
        setScrape({
          running: true,
          completed,
          remaining: payload.remaining,
          skipped,
          done: false,
          sources: payload.sources,
        });

        if (payload.processed === 0 && payload.remaining > 0) {
          if (payload.rateLimited) {
            // A wholesale refusal clears on its own; waiting here is cheaper than a
            // message that ends the walk. A permanent refusal must not spin forever.
            if (rateLimitWaits >= BACKFILL_MAX_WAITS) {
              setScrape((current) => ({
                running: false,
                completed,
                remaining: payload.remaining,
                skipped,
                done: true,
                sources: payload.sources ?? current?.sources ?? [],
              }));
              break;
            }
            rateLimitWaits += 1;
            await new Promise((resolve) => setTimeout(resolve, BACKFILL_WAIT_MS));
            continue;
          }
          setScrape((current) => ({
            running: false,
            completed,
            remaining: payload.remaining,
            skipped,
            done: true,
            sources: payload.sources ?? current?.sources ?? [],
          }));
          break;
        }
        rateLimitWaits = 0;
        if (payload.remaining <= 0 && !payload.fideHasMore) {
          setScrape((current) => ({
            running: false,
            completed,
            remaining: 0,
            skipped,
            done: true,
            sources: payload.sources ?? current?.sources ?? [],
          }));
          break;
        }
        if (
          payload.processed === 0 &&
          payload.remaining <= 0 &&
          payload.fideHasMore &&
          fideStartPage === previousPage
        ) {
          throw new Error("آرشیو فیده جلو نرفت؛ دوباره تلاش کن.");
        }
      } catch (cause) {
        setScrape((current) => ({
          running: false,
          completed,
          remaining: 0,
          skipped,
          done: false,
          sources: current?.sources ?? [],
        }));
        await load();
        setError(
          cause instanceof Error ? cause.message : "اسکرپ اخبار انجام نشد.",
        );
        return;
      }
    }

    await load();
  }, [load, bridge]);

  if (state === "loading" && !data) {
    return (
      <div
        className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-3"
        data-testid="news-desk-loading"
      >
        {Array.from({ length: 6 }).map((_, index) => (
          <div
            key={index}
            className="h-52 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/40"
          />
        ))}
      </div>
    );
  }

  if (state === "error" && !data) {
    return (
      <div
        className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center"
        data-testid="news-desk-error"
        role="alert"
      >
        <p className="text-sm font-bold text-red-200">
          {error ?? "خبرها در دسترس نیست."}
        </p>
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
            disabled={scrape?.running === true || (localOnly && !bridge)}
            data-testid="news-desk-scrape-btn"
            className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {scrape?.running ? "در حال جمع‌آوری…" : "اسکرپ ۶ ماه اخیر"}
          </button>
          <span
            className="text-[10px] text-slate-500"
            data-testid="news-desk-scrape-target"
          >
            {bridge
              ? "اجرا روی لپ‌تاپ"
              : localOnly
                ? "فقط از لپ‌تاپ — پل را وصل کنید"
                : "اجرا روی سرور"}
          </span>
          {scrape?.running ? (
            <span
              className="text-xs text-amber-300"
              data-testid="news-desk-scrape-progress"
            >
              {persianNumber(scrape.completed)} خبر اضافه شد
              {scrape.remaining > 0
                ? " · " + persianNumber(scrape.remaining) + " مانده"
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
              {scrape.remaining > 0
                ? `متوقف شد — ${persianNumber(scrape.completed)} خبر اضافه شد و ${persianNumber(scrape.remaining)} مانده${scrape.skipped > 0 ? `؛ ${persianNumber(scrape.skipped)} مورد بدون ترجمه ذخیره شد` : ""}؛ دوباره تلاش کن.`
                : scrape.completed > 0
                  ? `تمام شد — ${persianNumber(scrape.completed)} خبر به پیش‌نویس‌ها اضافه شد${scrape.skipped > 0 ? `؛ ${persianNumber(scrape.skipped)} مورد بدون ترجمه ذخیره شد` : ""}`
                  : scrape.skipped > 0
                    ? `${persianNumber(scrape.skipped)} مورد بدون ترجمه ذخیره شد؛ خبر تازهٔ دیگری نبود.`
                    : scrape.sources.some((entry) => entry.error)
                      ? "چیزی ذخیره نشد؛ بعضی منابع پاسخ ندادند — وضعیت هر منبع را ببین."
                      : "چیز تازه‌ای نبود — خبرهای ۶ ماه اخیر قبلاً ذخیره شده‌اند."}
            </span>
          ) : null}
          {scrape && scrape.sources.length > 0 ? (
            <div
              className="flex w-full flex-wrap items-center gap-1.5"
              data-testid="news-desk-scrape-sources"
            >
              {scrape.sources.map((entry) => (
                <span
                  key={entry.id}
                  title={entry.error ?? undefined}
                  data-testid={`news-desk-scrape-source-${entry.id}`}
                  className={[
                    "rounded-full border px-2 py-0.5 text-[10px] font-bold",
                    entry.error
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                      : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
                  ].join(" ")}
                >
                  {entry.label}:{" "}
                  {entry.error ?? `${persianNumber(entry.items)} مورد`}
                </span>
              ))}
            </div>
          ) : null}
        </div>
        <p className="text-xs leading-5 text-slate-500">
          منبع اخبار: Chess.com، ChessBase، فیده و گاردیان — آخرین بازهٔ ۶ ماه.
        </p>
      </div>

      <DeepSeekBar
        deepseek={deepseek}
        selectedKeys={selectedRows.map((article) => article.id)}
      />

      <div
        className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/40 p-3"
        data-testid="news-desk-filters"
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <input
              type="text"
              inputMode="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="جستجو در عنوان، عنوان اصلی یا خلاصه…"
              aria-label="جستجو در خبرها"
              data-testid="news-desk-search"
              className="w-full rounded-xl border border-slate-700 bg-slate-950/60 px-3 py-2 pe-9 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setDebouncedQuery("");
                }}
                aria-label="پاک کردن جستجو"
                className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 transition hover:text-slate-100"
              >
                ×
              </button>
            ) : null}
          </div>

          <select
            value={source}
            onChange={(event) => setSource(event.target.value)}
            aria-label="منبع خبر"
            data-testid="news-desk-source"
            className="rounded-xl border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            <option value="">همه منابع</option>
            {(data?.sources ?? []).map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>

          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as DeskSort)}
            aria-label="ترتیب نمایش"
            data-testid="news-desk-sort"
            className="rounded-xl border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            <option value="newest">تازه‌ترین</option>
            <option value="oldest">قدیمی‌ترین</option>
          </select>

          <select
            value={pageSize}
            onChange={(event) => setPageSize(Number(event.target.value))}
            aria-label="تعداد در صفحه"
            data-testid="news-desk-page-size"
            className="rounded-xl border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {persianNumber(size)} در صفحه
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void load()}
            disabled={refreshing}
            data-testid="news-desk-refresh"
            className="rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-cyan-600 hover:text-cyan-200 disabled:opacity-50"
          >
            {refreshing ? "در حال به‌روزرسانی…" : "تازه‌سازی"}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="flex flex-wrap gap-1"
            role="group"
            aria-label="وضعیت انتشار"
          >
            {STATUS_TABS.map((tab) => {
              const count =
                tab.id === "published"
                  ? publishedCount
                  : tab.id === "draft"
                    ? draftCount
                    : publishedCount + draftCount;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={status === tab.id}
                  onClick={() => setStatus(tab.id)}
                  data-testid={`news-desk-status-${tab.id}`}
                  className={[
                    "rounded-full px-3 py-1.5 text-xs font-bold transition",
                    status === tab.id
                      ? "bg-cyan-400 text-slate-950"
                      : "bg-slate-800/60 text-slate-300 hover:bg-slate-700",
                  ].join(" ")}
                >
                  {tab.label}{" "}
                  <span className="opacity-70">{persianNumber(count)}</span>
                </button>
              );
            })}
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400">
            <input
              ref={selectAll}
              type="checkbox"
              checked={allSelected}
              disabled={articles.length === 0}
              onChange={(event) => selectAllOnPage(event.target.checked)}
              data-testid="news-desk-select-all"
              className="h-4 w-4 accent-cyan-400 disabled:opacity-40"
            />
            انتخاب همه در این صفحه
          </label>
        </div>
      </div>

      {selected.size > 0 ? (
        <div
          className="flex flex-wrap items-center gap-3 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2"
          data-testid="news-desk-bulk"
        >
          <span className="text-xs font-bold text-cyan-200">
            {persianNumber(selected.size)} انتخاب‌شده
          </span>
          <button
            type="button"
            onClick={() => void bulkUpdate(true)}
            disabled={selectedPublishable === 0 || busy.size > 0}
            data-testid="news-desk-bulk-publish"
            className="rounded-lg bg-emerald-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            انتشار انتخاب‌شده‌ها ({persianNumber(selectedPublishable)})
          </button>
          <button
            type="button"
            onClick={() => void bulkUpdate(false)}
            disabled={selectedPublished === 0 || busy.size > 0}
            data-testid="news-desk-bulk-unpublish"
            className="rounded-lg border border-amber-500/50 px-3 py-1.5 text-xs font-bold text-amber-200 transition hover:bg-amber-500/10 disabled:cursor-not-allowed disabled:opacity-50"
          >
            برداشتن از انتشار ({persianNumber(selectedPublished)})
          </button>
          <button
            type="button"
            onClick={() => {
              setSelected(new Set());
              setSelectedCatalog(null);
            }}
            data-testid="news-desk-bulk-clear"
            className="text-xs text-slate-400 underline-offset-2 hover:text-slate-200 hover:underline"
          >
            لغو انتخاب
          </button>
        </div>
      ) : null}

      {error ? (
        <p
          className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-200"
          data-testid="news-desk-inline-error"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          <span data-testid="news-desk-page-info">
            {totalMatching === 0
              ? "خبری نیست"
              : `${persianNumber(offset + 1)}–${persianNumber(
                  Math.min(offset + articles.length, totalMatching),
                )} از ${persianNumber(totalMatching)}`}
          </span>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={allMatchingSelected || selectingAll}
              disabled={totalMatching === 0 || selectingAll || refreshing}
              onChange={(event) => void selectAllResults(event.target.checked)}
              data-testid="news-desk-select-all-results"
              className="h-4 w-4 accent-cyan-400 disabled:opacity-40"
            />
            {selectingAll
              ? "در حال انتخاب همه…"
              : allMatchingSelected
                ? "همهٔ نتایج انتخاب شده‌اند"
                : `انتخاب همهٔ ${persianNumber(totalMatching)} نتیجه`}
          </label>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setOffset(Math.max(0, offset - pageSize))}
            disabled={offset === 0 || refreshing}
            data-testid="news-desk-prev"
            className="rounded-lg border border-slate-700 px-3 py-1.5 font-bold text-slate-300 transition hover:border-slate-500 disabled:opacity-40"
          >
            قبلی
          </button>
          <button
            type="button"
            onClick={() => setOffset(offset + pageSize)}
            disabled={offset + pageSize >= totalMatching || refreshing}
            data-testid="news-desk-next"
            className="rounded-lg border border-slate-700 px-3 py-1.5 font-bold text-slate-300 transition hover:border-slate-500 disabled:opacity-40"
          >
            بعدی
          </button>
        </div>
      </div>

      {articles.length === 0 ? (
        <p
          className="rounded-2xl border border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400"
          data-testid="news-desk-empty"
        >
          {filtered
            ? "چیزی با این فیلترها پیدا نشد."
            : "هنوز خبری جمع نشده است. دکمهٔ اسکرپ را بزنید یا صفحه را تازه کنید."}
        </p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {articles.map((article) => {
            const isPublished = article.approvedAt !== null;
            const untranslated = !article.isTranslated;
            return (
              <article
                key={article.id}
                onClick={(event) => openArticle(event, article.id)}
                className={[
                  "flex cursor-pointer flex-col overflow-hidden rounded-2xl border transition",
                  isPublished
                    ? "border-emerald-500/40 bg-emerald-500/[0.06] hover:border-emerald-400/70"
                    : "border-slate-800 bg-slate-900/40 hover:border-slate-600",
                ].join(" ")}
                data-testid={`news-desk-row-${article.id}`}
              >
                <div className="relative">
                  <DeskThumb
                    imageUrl={article.imageUrl}
                    label={article.sourceLabel}
                  />
                  <label className="absolute start-2 top-2 flex h-6 w-6 cursor-pointer items-center justify-center rounded-md bg-slate-950/70 backdrop-blur">
                    <input
                      type="checkbox"
                      checked={selected.has(article.id)}
                      onChange={() => toggleSelected(article.id)}
                      data-testid={`news-desk-select-${article.id}`}
                      aria-label={`انتخاب ${article.title}`}
                      className="h-4 w-4 accent-cyan-400"
                    />
                  </label>
                  {isPublished ? (
                    <span className="absolute end-2 top-2 rounded-md bg-emerald-500/90 px-2 py-0.5 text-[10px] font-bold text-slate-950">
                      منتشر شده
                    </span>
                  ) : null}
                  {article.rewrittenAt ? (
                    <span
                      className="absolute bottom-2 start-2 rounded-md bg-violet-400/90 px-2 py-0.5 text-[10px] font-bold text-slate-950"
                      data-testid={`news-desk-rewritten-${article.id}`}
                    >
                      بازنویسی‌شده
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-1 flex-col gap-2 p-3">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="font-medium text-slate-400">
                      {article.sourceLabel}
                    </span>
                    {article.publishedAt ? (
                      <time
                        dateTime={article.publishedAt}
                        title={
                          formatPersianDate(article.publishedAt) ?? undefined
                        }
                      >
                        {formatRelativeTime(article.publishedAt)}
                      </time>
                    ) : null}
                  </div>

                  <h3 className="line-clamp-3 text-sm font-bold leading-6 text-slate-100">
                    {article.title}
                  </h3>

                  {untranslated ? (
                    <p className="rounded-lg bg-amber-500/10 px-2 py-1 text-[11px] leading-5 text-amber-300">
                      ترجمه نشده — ذخیره شده و بازنویسی فارسی‌اش می‌کند.
                    </p>
                  ) : null}

                  {article.titleOriginal &&
                  article.titleOriginal !== article.title ? (
                    <p
                      dir="ltr"
                      lang="en"
                      className="line-clamp-1 text-[11px] leading-5 text-slate-500"
                    >
                      {article.titleOriginal}
                    </p>
                  ) : null}

                  <p className="line-clamp-2 text-xs leading-5 text-slate-500">
                    {article.summary}
                  </p>

                  <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                    <div className="flex items-center gap-3">
                      <a
                        href={`/news/${slugFor(article.id)}`}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="text-xs text-slate-500 underline-offset-2 hover:text-slate-300 hover:underline"
                      >
                        پیش‌نمایش
                      </a>
                      <a
                        href={article.link}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="text-xs text-slate-500 underline-offset-2 hover:text-slate-300 hover:underline"
                      >
                        متن اصلی ↗
                      </a>
                      {deepseek.status?.enabled ? (
                        <button
                          type="button"
                          onClick={() => void deepseek.start([article.id])}
                          disabled={
                            !deepseek.ready || deepseek.busy || deepseek.running
                          }
                          data-testid={`news-desk-deepseek-row-${article.id}`}
                          className="text-xs text-violet-300 underline-offset-2 hover:text-violet-200 hover:underline disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          DeepSeek
                        </button>
                      ) : null}
                      {article.rewrittenAt ? (
                        <button
                          type="button"
                          onClick={() => void deepseek.undo(article.id)}
                          disabled={deepseek.busy || deepseek.running}
                          data-testid={`news-desk-undo-${article.id}`}
                          className="text-xs text-amber-300 underline-offset-2 hover:text-amber-200 hover:underline disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          بازگردانی
                        </button>
                      ) : null}
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-bold">
                      <input
                        type="checkbox"
                        checked={isPublished}
                        disabled={busy.has(article.id) || (untranslated && !isPublished)}
                        onChange={() => void toggle(article)}
                        data-testid={`news-desk-toggle-${article.id}`}
                        className="h-4 w-4 accent-emerald-400 disabled:opacity-50"
                      />
                      <span
                        className={
                          isPublished ? "text-emerald-300" : "text-slate-400"
                        }
                        title={
                          isPublished && article.approvedAt
                            ? `منتشرشده ${formatRelativeTime(article.approvedAt)} — ${formatPersianDate(article.approvedAt) ?? ""}`
                            : undefined
                        }
                      >
                        {busy.has(article.id)
                          ? "…"
                          : isPublished
                            ? "منتشر شده"
                            : untranslated
                              ? "در انتظار ترجمه"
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

/**
 * The card's picture, or the publisher's name where a picture failed.
 *
 * The proxy can fail for reasons the list cannot know — a publisher withdrew the image
 * after the feed carried it — and an empty grey box looks like a CSS bug rather than a
 * missing picture.
 */
function DeskThumb({
  imageUrl,
  label,
}: {
  imageUrl: string | null;
  label: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [imageUrl]);

  return (
    <div className="aspect-[16/9] w-full overflow-hidden bg-slate-800">
      {imageUrl && !failed ? (
        // The proxy, same as the reader's card: publishers' pictures are not ours to
        // hotlink and most refuse a direct request anyway.
        <img
          src={`/api/news/image?url=${encodeURIComponent(imageUrl)}&w=480`}
          alt=""
          loading="lazy"
          decoding="async"
          fetchPriority="low"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-[11px] font-bold text-slate-600">
          {label}
        </div>
      )}
    </div>
  );
}
