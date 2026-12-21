import { cookies } from 'next/headers'
import { jsonResponse } from '@/lib/chess/http'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'
import { getNewsStore } from '@/lib/news/store-provider'
import { getNewsDesk, invalidateNewsFeed } from '@/lib/news/aggregator'
import { newsIsLocalOnly } from '@/lib/news/local-mode'
import { NEWS_SOURCES } from '@/lib/news/sources'

/**
 * The administrator's desk over the news archive: every article, published or not, and
 * the one call that moves an article between the two.
 *
 * `GET` is one page of the archive, narrowed by the desk's own filters — search text,
 * publication state, source, order, limit and offset — because the question this answers
 * is "what is waiting to be decided", which is the opposite of the reader's question on
 * `/api/news`. Paging belongs here rather than in the browser: the archive is kept
 * forever, so filtering a downloaded slice would quietly stop finding older rows.
 *
 * `POST` is the only way publication changes, and it re-reads the archive through the
 * desk rather than trusting the body it was sent, so a client cannot claim a row is
 * published without the store saying so.
 */

export const dynamic = 'force-dynamic'

/** Refuse the request unless this browser holds the administrator's cookie. */
async function isAdminRequest(): Promise<boolean> {
  const jar = await cookies()
  return verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)
}

export async function GET(request: Request): Promise<Response> {
  if (!(await isAdminRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  const parameters = new URL(request.url).searchParams

  const limitRaw = parameters.get('limit')
  const limitValue = limitRaw === null ? Number.NaN : Number(limitRaw)
  const limit =
    Number.isFinite(limitValue) && limitValue > 0
      ? Math.min(96, Math.floor(limitValue))
      : 24

  const offsetRaw = parameters.get('offset')
  const offsetValue = offsetRaw === null ? Number.NaN : Number(offsetRaw)
  const offset =
    Number.isFinite(offsetValue) && offsetValue > 0
      ? Math.floor(offsetValue)
      : 0

  const query = (parameters.get('q') ?? '').trim().slice(0, 80)

  const statusRaw = parameters.get('status')
  const status =
    statusRaw === 'draft' || statusRaw === 'published' ? statusRaw : 'all'

  // Only a configured source is a filter. An arbitrary string would be answered with
  // zero rows and look like an empty archive rather than a bad link.
  const sourceRaw = (parameters.get('source') ?? '').trim()
  const sourceId = NEWS_SOURCES.some((source) => source.id === sourceRaw)
    ? sourceRaw
    : undefined

  const sort = parameters.get('sort') === 'oldest' ? 'oldest' : 'newest'

  try {
    const page = await getNewsDesk({
      limit,
      offset,
      query: query || undefined,
      status,
      sourceId,
      sort,
    })
    return jsonResponse(
      {
        articles: page.articles,
        total: page.total,
        publishedCount: page.publishedCount,
        draftCount: page.draftCount,
        limit,
        offset,
        // Whether this server refuses to scrape by itself. The desk uses it to say
        // where a backfill would run instead of offering a button that cannot.
        localOnly: newsIsLocalOnly(),
        sources: NEWS_SOURCES.map((source) => ({
          id: source.id,
          label: source.label,
        })),
      },
      200,
    )
  } catch (error) {
    console.warn('[admin/news] could not read the archive', error)
    return jsonResponse(
      { error: { code: 'NEWS_DESK_UNAVAILABLE', message: 'خبرها در دسترس نیست.' } },
      503,
    )
  }
}

/**
 * Publishes or withdraws articles.
 *
 * Body: `{ publish?: string[], unpublish?: string[] }` — both lists are optional and both
 * may be sent at once, because the desk ticks a row and unticks another in the same
 * breath and there is no reason to make it two round trips to say so.
 */
export async function POST(request: Request): Promise<Response> {
  if (!(await isAdminRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  let publish: unknown
  let unpublish: unknown
  try {
    const body = (await request.json()) as {
      publish?: unknown
      unpublish?: unknown
    }
    publish = body.publish
    unpublish = body.unpublish
  } catch {
    return jsonResponse(
      { error: { code: 'BAD_REQUEST', message: 'بدنه‌ی درخواست خوانده نشد.' } },
      400,
    )
  }

  const rows = [
    ...asKeys(publish).map((key) => ({ key, approvedAt: new Date().toISOString() })),
    ...asKeys(unpublish).map((key) => ({ key, approvedAt: null })),
  ]

  if (rows.length === 0) {
    return jsonResponse(
      { error: { code: 'BAD_REQUEST', message: 'هیچ خبری برای تغییر وضعیت انتخاب نشده است.' } },
      400,
    )
  }

  try {
    const changed = await getNewsStore().setPublication(rows)
    // The reader's feed is built from a ten-minute snapshot, and a publish that does not
    // clear it leaves a story that was just published sitting behind one that was not.
    invalidateNewsFeed()
    return jsonResponse({ changed }, 200)
  } catch (error) {
    console.warn('[admin/news] could not change publication state', error)
    return jsonResponse(
      { error: { code: 'NEWS_DESK_UNAVAILABLE', message: 'خبرها در دسترس نیست.' } },
      503,
    )
  }
}

/**
 * A list of article keys, or nothing.
 *
 * Anything that is not an array of strings becomes an empty list rather than an error, so
 * one malformed key in a batch does not lose the decisions that were correct.
 */
function asKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
}