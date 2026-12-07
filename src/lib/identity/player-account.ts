import { readPlayerSessionToken, verifyPlayerToken } from '@/lib/auth/session'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

export interface SignedPlayer {
  username: string
  ratingKey: string | null
  /** The key anti-cheat and play bans use: `u:<rating key>`. */
  playerKey: string
}

/**
 * The signed-in player behind a request, or null for a guest.
 *
 * The session cookie names a username; the rating key is the identity the
 * fair-play tables use, so both are read here once rather than parsed again in
 * every route.
 */
export async function readSignedPlayer(request: Request): Promise<SignedPlayer | null> {
  const token = readPlayerSessionToken(request)
  const verified = token ? await verifyPlayerToken(token) : null
  const username = verified?.trim().toLowerCase() ?? ''
  if (!username) return null

  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('Supabase is not configured on this server.')

  const { data, error } = await admin
    .from('profiles')
    .select('username, rating_key')
    .eq('normalized_username', username)
    .maybeSingle()
  if (error) throw new Error(error.message)

  const row = data as { username?: string | null; rating_key?: string | null } | null
  const ratingKey = row?.rating_key?.trim() || null
  return {
    username: row?.username?.trim().toLowerCase() || username,
    ratingKey,
    playerKey: `u:${ratingKey ?? username}`,
  }
}
