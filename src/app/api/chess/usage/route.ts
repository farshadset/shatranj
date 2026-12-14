import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { consumeQuota, resolveViewer } from '@/lib/plans/entitlements'
import { resolveOwner } from '@/lib/sync/owner'

/**
 * The usage beacon, and the one place a browser-answered use is counted.
 *
 * A key press may be answered in the browser, so the server never sees the search;
 * it is counted here before the line starts, and the key's continuation searches
 * reuse the same event id so they do not each spend a key. An analysis may also be
 * answered in the browser, so the page spends it here with an event id; the review
 * route spends it again under that id when the browser falls back, which makes the
 * fallback the same use. The open counter posts no event id, so it stays a counter
 * and never spends one. The feature names are whitelisted: an open counter is a
 * defacement magnet (a rebuild of the numbers through a bogus feature name would be
 * ever so harmless yet ever so wrong), and a small known list keeps the beacon cheap
 * to think about.
 *
 * Each beacon is also written as one row in `usage_events`, so the dashboard can
 * answer "in this window" instead of only "ever" (the counter's running total).
 * `analysis.answer` is the one carrying `source`: the page sends it once a review is
 * actually shown, saying whether this browser's engine or the server's produced it.
 * The analysis spend is not written twice: it repeats an open already recorded.
 */
const FEATURES = new Set(['analysis.open', 'best-move.key', 'analysis.answer'])

/** The two features `feature_usage` keeps a running total for. */
const COUNTER_FEATURES = new Set(['analysis.open', 'best-move.key'])

async function incrementFeatureUsage(feature: string): Promise<boolean> {
  const admin = getSupabaseAdmin()
  if (!admin) return false
  const { error } = await admin.rpc('increment_feature_usage', { p_feature: feature })
  if (error) {
    console.warn('[usage] feature counter failed', { feature, message: error.message })
    return false
  }
  return true
}

/**
 * Appends one row to the timeline. A failure is logged and forgotten: the
 * counter still moved, and the reader's tool must not fail over a statistic.
 */
async function recordUsageEvent(
  feature: string,
  source: 'browser' | 'server' | null,
  eventId: string | null,
): Promise<void> {
  const admin = getSupabaseAdmin()
  if (!admin) return
  const { error } = await (admin.rpc as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ error: { message: string } | null }>)('record_usage_event', {
    p_feature: feature,
    p_source: source,
    p_event_id: eventId,
  })
  if (error) {
    console.warn('[usage] usage event failed', { feature, message: error.message })
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<{
      feature?: string
      clientId?: string
      eventId?: string
      owner?: string
      ownerKind?: string
      source?: string
    }>(request)
    const feature = typeof body.feature === 'string' ? body.feature : ''
    if (!FEATURES.has(feature)) {
      return jsonResponse(
        { error: { code: 'bad_request', message: 'چنین شمارنده‌ای ثبت نشده است.' } },
        400
      )
    }

    const eventId =
      typeof body.eventId === 'string' && body.eventId.length > 0 && body.eventId.length <= 80
        ? body.eventId
        : null
    const source =
      body.source === 'browser' || body.source === 'server' ? body.source : null

    let quota: { used: number; limit: number; resetAt: string | null } | null = null
    if (feature === 'best-move.key') {
      const viewer = await resolveViewer(request, { clientId: body.clientId })
      quota = await consumeQuota(viewer, 'key', { eventId })
    } else if (feature === 'analysis.open' && eventId) {
      // The open beacon posts no event id, so it only counts. The page's spend posts
      // one, and names a history game's owner when it has one: the history route
      // resolves that owner as the quota identity, and the same pair here keeps the
      // event id under one identity so a server fallback is the same use.
      let ownerUsername: string | null = null
      if (typeof body.owner === 'string') {
        try {
          const owner = resolveOwner(body.owner, body.ownerKind)
          if (owner.kind === 'account') ownerUsername = owner.username
        } catch {
          // The review route rejects the same malformed owner before doing any work;
          // the quota stays with the browser identity rather than a name that is not
          // a bucket.
        }
      }
      const viewer = await resolveViewer(request, {
        username: ownerUsername,
        clientId: body.clientId,
      })
      quota = await consumeQuota(viewer, 'analysis', { eventId })
    }

    // The spend call is the same open the beacon already counted; counting it again
    // would double the open metric.
    const counted = COUNTER_FEATURES.has(feature)
      ? feature === 'analysis.open' && eventId
        ? false
        : await incrementFeatureUsage(feature)
      : false
    if (!(feature === 'analysis.open' && eventId)) {
      await recordUsageEvent(feature, source, eventId)
    }
    return jsonResponse({
      ok: true,
      counted,
      ...(quota
        ? {
            used: quota.used,
            limit: quota.limit,
            remaining: Math.max(0, quota.limit - quota.used),
            resetAt: quota.resetAt,
          }
        : {}),
    })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse(
      {
        error: {
          code: apiError.code,
          message: apiError.message,
          ...(apiError.details ? { details: apiError.details } : {}),
        },
      },
      apiError.status
    )
  }
}
