import { parseFeed, type FeedItem } from "./feed-parser";

/**
 * The result of one feed read, including why it failed.
 *
 * A feed that times out and a feed that is simply empty used to look the same to the
 * backfill: both returned an empty list, so the desk reported "nothing new" while two
 * publishers were unreachable. The error is part of the answer now, so that cannot
 * happen silently again.
 */
export interface FeedFetchResult {
  items: FeedItem[];
  /** Null when the feed answered with a readable document. */
  error: string | null;
  /** The HTTP status when there was a response, null when the request never landed. */
  status: number | null;
}

// No explicit Accept header. The Guardian's chess RSS answers 403 when one is sent, even
// `*/*`, while the same request without it is a normal feed; the other publishers do not
// need it either.
const FEED_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (compatible; chillichess-news/1.0; +https://chillichess)",
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function describeFetchError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return "پاسخی نداد (timeout)";
    }
  }
  return "اتصال برقرار نشد";
}

/**
 * Reads one RSS/Atom feed and says what went wrong when it cannot.
 *
 * The timeout is per request rather than per scrape: four sources are read independently,
 * and one blocked host must not consume the whole request budget before the others have
 * even been asked.
 */
export async function fetchFeed(
  url: string,
  options: { timeoutMs?: number } = {},
): Promise<FeedFetchResult> {
  const timeoutMs = options.timeoutMs ?? 15000;
  let response: Response;

  for (let attempt = 0; ; attempt += 1) {
    try {
      response = await fetch(url, {
        headers: FEED_HEADERS,
        redirect: "follow",
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      return { items: [], error: describeFetchError(error), status: null };
    }

    // The Guardian's chess feed answers 403 to the same request intermittently, then 200
    // on the next one. One quiet retry keeps a publisher's WAF from looking like an outage.
    if ((response.status === 403 || response.status === 429) && attempt === 0) {
      await sleep(900);
      continue;
    }
    break;
  }

  if (!response.ok) {
    return {
      items: [],
      error: `پاسخ HTTP ${response.status}`,
      status: response.status,
    };
  }

  let body: string;
  try {
    body = await response.text();
  } catch {
    return { items: [], error: "بدنهٔ پاسخ خوانده نشد", status: response.status };
  }

  let items: FeedItem[];
  try {
    items = parseFeed(body);
  } catch {
    return { items: [], error: "فید قابل خواندن نبود", status: response.status };
  }
  const contentType = response.headers.get("content-type") ?? "";

  // A 200 that carries an HTML block page is not an empty feed. It is the shape several
  // publishers and intermediary networks use for a refusal, and treating it as success
  // is how an unreachable source stays invisible.
  if (items.length === 0 && /text\/html/i.test(contentType)) {
    return { items: [], error: "پاسخ HTML بود، نه فید", status: response.status };
  }

  return { items, error: null, status: response.status };
}
