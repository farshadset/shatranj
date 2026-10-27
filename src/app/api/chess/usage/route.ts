import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'

/**
 * The usage beacon.
 *
 * Interactive features whose use no table already records (opening the analysis page,
 * pressing the best-move key and getting a line) each post here once per use, and this
 * endpoint increments a per-feature counter. Deliberately a client-driven count rather
 * than something derived from server endpoints: the review route stores one row per
 * game, a repeat analysis of the same game would read as zero new uses, and the key's
 * answers are served from cache without a fresh search — neither route can tell "used"
 * from "used again", and that difference is the whole thing the panel wants.
 *
 * The feature names are whitelisted: an open counter is a defacement magnet (a rebuild
 * of the numbers through a bogus feature name would be ever so harmless yet ever so
 * wrong), and a small known list keeps the beacon cheap to think about.
 */
const FEATURES = new Set(['analysis.open', 'best-move.key'])

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<{ feature?: string }>(request)
    const feature = typeof body.feature === 'string' ? body.feature : ''
    if (!FEATURES.has(feature)) {
      return jsonResponse(
        { error: { code: 'bad_request', message: 'چنین شمارنده‌ای ثبت نشده است.' } },
        400,
      )
    }
    const admin = getSupabaseAdmin()
    if (!admin) {
      // Without a database there is nothing to count in, and the beacon has no output
      // the reader waits for: acknowledge and move on rather than surfacing a 503 on
      // something the caller was never hanging on.
      return jsonResponse({ ok: true, counted: false })
    }
    const { error } = await (admin.rpc as unknown as (
      name: 'prune_stale_games',
      args: { p_feature: string },
    ) => Promise<{ error: { message: string } | null }>)(
      'increment_feature_usage' as 'prune_stale_games',
      {
        p_feature: feature,
      },
    )
    if (error) throw new Error(error.message)
    return jsonResponse({ ok: true, counted: true })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status,
    )
  }
}
