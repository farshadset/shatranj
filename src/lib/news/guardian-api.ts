import { stripMarkup } from "./html-text";
import type { FeedItem } from "./feed-parser";

/**
 * The Guardian's own Content API, used when a key is configured.
 *
 * Their public RSS endpoint answers 403 to the site's server, while the API answers
 * normally from the same address. The API is free for this kind of use, returns the
 * fields the cards need, and is a documented contract rather than a page shape that can
 * change without notice.
 */

const GUARDIAN_API_URL = "https://content.guardianapis.com/search";
const PAGE_SIZE = 50;
const MAX_PAGES = 12;

interface GuardianResult {
  webTitle?: unknown;
  webUrl?: unknown;
  webPublicationDate?: unknown;
  fields?: {
    headline?: unknown;
    trailText?: unknown;
    thumbnail?: unknown;
  };
}

interface GuardianPayload {
  response?: {
    status?: unknown;
    pages?: unknown;
    results?: unknown;
  };
}

export interface GuardianFeedResult {
  items: FeedItem[];
  error: string | null;
  status: number | null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function toFeedItem(result: GuardianResult): FeedItem | null {
  const title = stripMarkup(
    text(result.fields?.headline) || text(result.webTitle),
  );
  const link = text(result.webUrl);
  if (!title || !link) return null;

  const summaryHtml = text(result.fields?.trailText);
  return {
    title,
    summary: summaryHtml ? stripMarkup(summaryHtml) : "",
    link,
    publishedAt: text(result.webPublicationDate) || null,
    imageUrl: text(result.fields?.thumbnail) || null,
  };
}

/**
 * Walks the Guardian's chess tag newest-first.
 *
 * Pages stop as soon as the API says there are no more, so a quiet month does not pay for
 * twelve empty requests. The page cap is the same kind of bound as the FIDE walk: enough
 * for six months of chess coverage, not an unbounded crawl.
 */
export async function fetchGuardianFeed(
  apiKey: string,
  options: { timeoutMs?: number; maxPages?: number } = {},
): Promise<GuardianFeedResult> {
  const timeoutMs = options.timeoutMs ?? 15000;
  const maxPages = options.maxPages ?? MAX_PAGES;
  const items: FeedItem[] = [];
  const seen = new Set<string>();

  for (let page = 1; page <= maxPages; page += 1) {
    const url = new URL(GUARDIAN_API_URL);
    url.searchParams.set("tag", "sport/chess");
    url.searchParams.set("page-size", String(PAGE_SIZE));
    url.searchParams.set("page", String(page));
    url.searchParams.set("order-by", "newest");
    url.searchParams.set("show-fields", "headline,trailText,thumbnail");
    url.searchParams.set("api-key", apiKey);

    let response: Response;
    try {
      response = await fetch(url, {
        headers: { Accept: "application/json" },
        redirect: "follow",
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timedOut =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      return {
        items,
        error: timedOut ? "پاسخی نداد (timeout)" : "اتصال برقرار نشد",
        status: null,
      };
    }

    if (!response.ok) {
      return {
        items,
        error: `پاسخ HTTP ${response.status}`,
        status: response.status,
      };
    }

    let payload: GuardianPayload;
    try {
      payload = (await response.json()) as GuardianPayload;
    } catch {
      return {
        items,
        error: "پاسخ API قابل خواندن نبود",
        status: response.status,
      };
    }

    const results = payload.response?.results;
    if (!Array.isArray(results)) {
      return {
        items,
        error: "پاسخ API نامعتبر بود",
        status: response.status,
      };
    }

    for (const result of results as GuardianResult[]) {
      const item = toFeedItem(result);
      if (!item || seen.has(item.link)) continue;
      seen.add(item.link);
      items.push(item);
    }

    const pages =
      typeof payload.response?.pages === "number"
        ? payload.response.pages
        : null;
    if (results.length < PAGE_SIZE || (pages !== null && page >= pages)) {
      break;
    }
  }

  return { items, error: null, status: 200 };
}
