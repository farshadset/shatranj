import type { NewsSource } from "./sources";
import { fetchFeed, type FeedFetchResult } from "./feed-fetch";
import { fetchGuardianFeed } from "./guardian-api";

/**
 * Reads a source through the best contract it offers.
 *
 * The Guardian has a free, documented Content API that works where its RSS endpoint
 * refuses the server. If the key is absent or the API fails, the RSS feed is still tried:
 * an old deployment without the key keeps working, and a failed API is not a reason to
 * skip a feed that may answer.
 */
export async function fetchSourceFeed(
  source: NewsSource,
  options: { timeoutMs?: number } = {},
): Promise<FeedFetchResult> {
  if (source.id === "guardian") {
    const apiKey = process.env.GUARDIAN_API_KEY?.trim();
    if (apiKey) {
      const api = await fetchGuardianFeed(apiKey, options);
      if (!api.error) return api;

      const fallback = await fetchFeed(source.feedUrl, options);
      if (!fallback.error) return fallback;

      return {
        items: fallback.items,
        error: `API: ${api.error}؛ RSS: ${fallback.error ?? "خطای نامشخص"}`,
        status: fallback.status ?? api.status,
      };
    }
  }

  return fetchFeed(source.feedUrl, options);
}
