import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { consumeQuota, resolveViewer } from '@/lib/plans/entitlements'

/**
 * The usage beacon, and the one place a key press is counted.
 *
 * Opening the analysis page is counted here for the panel; the analysis quota itself
 * is spent by the review route, because only that route knows whether the review was
 * already stored. A key press is different: the page may answer it in the browser,
 * so the server never sees the search. The press is therefore counted here before
 * the line starts, and the key's continuation searches reuse the same event id so
 * they do not each spend a key.
 *
 * The feature names are whitelisted: an open counter is a defacement magnet (a rebuild
 * of the numbers through a bogus feature name would be ever so harmless yet ever so
 * wrong), and a small known list keeps the beacon cheap to think about.
 */
const FEATURES = new Set(['analysis.open', 'best-move.key'])

async function incrementFeatureUsage(feature: string): Promise<boolean> {
  const admin = getSupabaseAdmin()
  if (!admin) return false
  const { error } = await (admin.rpc as unknown as (
    name: 'prune_stale_games',
    args: { p_feature: string }
  ) => Promise<{ error: { message: string } | null }>)(
    'increment_feature_usage' as 'prune_stale_games',
    { p_feature: feature }
  )
  if (error) {
    console.warn('[usage] feature counter failed', { feature, message: error.message })
    return false
  }
  return true
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<{
      feature?: string
      clientId?: string
      eventId?: string
    }>(request)
    const feature = typeof body.feature === 'string' ? body.feature : ''
    if (!FEATURES.has(feature)) {
      return jsonResponse(
        { error: { code: 'bad_request', message: 'چنین شمارنده‌ای ثبت نشده است.' } },
        400
      )
    }

    let quota: { used: number; limit: number; resetAt: string | null } | null = null
    if (feature === 'best-move.key') {
      const viewer = await resolveViewer(request, { clientId: body.clientId })
      quota = await consumeQuota(viewer, 'key', {
        eventId:
          typeof body.eventId === 'string' && body.eventId.length > 0 && body.eventId.length <= 80
            ? body.eventId
            : null,
      })
    }

    const counted = await incrementFeatureUsage(feature)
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
