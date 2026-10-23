import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

/**
 * Records that a user looked at another user's profile.
 *
 * The database dedupes one row per (profile, viewer, day), so a refresh-heavy
 * visitor cannot pump the number up; the count is a read of distinct viewers on
 * days. A missing or self-matching viewer records nothing: your own visits to
 * your profile are not news to you.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<{ profileUsername?: string; viewerUsername?: string }>(request)
    const profileUsername = (body.profileUsername ?? '').trim().toLowerCase()
    const viewerUsername = (body.viewerUsername ?? '').trim().toLowerCase()

    if (profileUsername.length < 3 || viewerUsername.length < 3) {
      return jsonResponse({ ok: false, reason: 'INVALID_USERS' }, 400)
    }
    const admin = getSupabaseAdmin()
    if (!admin) {
      return jsonResponse({ ok: false, reason: 'PERSISTENCE_UNAVAILABLE' }, 200)
    }

    const { data, error } = await admin
      .from('profiles')
      .select('normalized_username, rating_key')
      .in('normalized_username', [profileUsername, viewerUsername])
    if (error) {
      return jsonResponse({ ok: false, reason: 'READ_FAILED' }, 200)
    }

    const rows = (data ?? []) as Array<{ normalized_username: string; rating_key: string | null }>
    const keyFor = (username: string): string | null => {
      const match = rows.find((row) => row.normalized_username === username)
      return match?.rating_key ? `u:${match.rating_key}` : null
    }
    const profileKey = keyFor(profileUsername)
    const viewerKey = keyFor(viewerUsername)

    if (!profileKey || !viewerKey || profileKey === viewerKey) {
      return jsonResponse({ ok: true, recorded: false }, 200)
    }

    const { error: recordError } = await admin.rpc('record_profile_view', {
      p_profile_key: profileKey,
      p_viewer_key: viewerKey,
    })
    if (recordError) {
      return jsonResponse({ ok: false, reason: 'RECORD_FAILED' }, 200)
    }
    return jsonResponse({ ok: true, recorded: true }, 200)
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
