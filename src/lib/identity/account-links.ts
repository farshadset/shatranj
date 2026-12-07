import type { Viewer } from '@/lib/plans/entitlements'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { browserIdFromRequest, networkKeyFromRequest } from '@/lib/security/network-key'

/**
 * Records that this account was seen in this browser on this network.
 *
 * This is evidence for the fair-play desk, not a verdict: two accounts in one
 * browser is strong, two accounts behind one school address is weak. The call is
 * best-effort and never blocks the room the player asked for; a failure is logged
 * because a detector that silently never runs is worse than no detector.
 */
export async function recordViewerIdentity(
  request: Request,
  viewer: Viewer,
  source: 'room' | 'classroom',
): Promise<void> {
  if (!viewer.username) return
  const browserId = browserIdFromRequest(request)
  const networkKey = networkKeyFromRequest(request)
  if (!browserId && !networkKey) return

  const admin = getSupabaseAdmin()
  if (!admin) return

  const { data, error } = await admin
    .from('profiles')
    .select('rating_key')
    .eq('normalized_username', viewer.username)
    .maybeSingle()
  if (error || !data) {
    if (error) console.warn('[identity] profile lookup failed', error.message)
    return
  }

  const ratingKey = (data as { rating_key?: string | null }).rating_key
  if (!ratingKey) return

  const { error: recordError } = await (
    admin.rpc as unknown as (
      fn: 'prune_abandoned_rooms',
      args: Record<string, unknown>,
    ) => Promise<{ error: { message: string } | null }>
  )('record_player_identity' as 'prune_abandoned_rooms', {
    p_player_key: `u:${ratingKey}`,
    p_username: viewer.username,
    p_browser_id: browserId,
    p_network_key: networkKey,
    p_source: source,
  })
  if (recordError) console.warn('[identity] link record failed', recordError.message)
}
