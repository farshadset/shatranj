import { jsonResponse } from '@/lib/chess/http'
import { getNewsFeed, FEED_SIZE, MAX_LIMIT } from '@/lib/news/aggregator'

/**
 * The chess news feed, scraped and translated.
 *
 * Never cached at the edge: the snapshot behind it already has a ten-minute window and a
 * browser cache on top of that would let a list of news sit unread for hours on a shared
 * machine, which is the one thing a news list must not do.
 */
export const dynamic = 'force-dynamic'

/**
 * A window into the feed, read out of a `limit` and an `offset`.
 *
 * Both are clamped rather than trusted. An archive that can be walked is walked by asking
 * for `?offset=40&limit=40`, and a caller that asks for `-1`, or for a million, or for an
 * offset past the end, gets an ordinary window rather than the whole store — the snapshot
 * is bounded, and this is the last thing between a query string and all of it.
 */
function readWindow(request: Request): { offset: number; limit: number } {
  const params = new URL(request.url).searchParams

  const rawLimit = Number(params.get('limit'))
  const rawOffset = Number(params.get('offset'))

  return {
    // `Number(null)` is 0 and `Number('nonsense')` is NaN, and both mean "not given".
    limit: Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), MAX_LIMIT) : FEED_SIZE,
    offset: Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0,
  };
}

export async function GET(request: Request): Promise<Response> {
  // The refresh button asks for `refresh=1` to skip what is cached. Anything else is an
  // ordinary read.
  const wantsFresh = new URL(request.url).searchParams.get('refresh') === '1'
  const { offset, limit } = readWindow(request)

  try {
    const feed = await getNewsFeed({ force: wantsFresh })
    const articles = feed.articles.slice(offset, offset + limit)

    // Whether the window ends before the archive does.
    //
    // Asked and answered here rather than left to the client comparing `storedCount` to
    // what it holds, because those are not the same number: `storedCount` is everything
    // kept, and the list has already dropped anything that could not be translated. A
    // client counting against the store would offer "load more" for ever, pressing a
    // button that can only ever return nothing.
    const hasMore = offset + articles.length < feed.articles.length

    return jsonResponse({ ...feed, articles, hasMore }, 200)
  } catch (error) {
    // News is not worth taking the app down for, but a caller that got nothing has to be
    // able to tell that apart from a feed that is merely empty.
    console.warn('[news] feed build failed', error)
    return jsonResponse(
      { error: { code: 'NEWS_FEED_UNAVAILABLE', message: 'خبرها در دسترس نیست.' } },
      503
    )
  }
}