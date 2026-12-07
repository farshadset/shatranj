import { createHash } from 'crypto'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import type { Json } from '@/lib/profile/database.types'

/**
 * Telling a player they have been warned.
 *
 * This writes to profile_notifications, the same table the social features use.
 * That table is keyed by profile id and is fully rewritten whenever the profile
 * store is persisted, so a notification inserted directly here would survive only
 * until the next profile write. Two consequences shape the code:
 *
 *  - the warning is stored in its own table as well, so the fact survives even if
 *    the notification row does not
 *  - players without a profile (guests) are recorded but not notified, because
 *    there is no user_id to attach a notification to
 *
 * The message is deliberately vague about specifics. Telling a player exactly
 * which measurements flagged them would turn the detector into a tutorial for
 * avoiding it.
 */

const WARNING_TYPE = 'cheating_warning'

/** Stable id so re-issuing for the same room replaces rather than duplicates. */
function notificationId(playerKey: string, roomId: string): string {
  return `warn_${createHash('sha256').update(`${playerKey}:${roomId}`).digest('hex').slice(0, 32)}`
}

/** Stable id for the durable record. */
function warningId(playerKey: string, roomId: string): string {
  return `w_${createHash('sha256').update(`${roomId}:${playerKey}`).digest('hex').slice(0, 32)}`
}

function admin() {
  const client = getSupabaseAdmin()
  if (!client) throw new Error('Supabase is not configured on this server.')
  return client
}

/**
 * Records the warning and, when the player has a profile, notifies them.
 *
 * Resolves to whether the player was actually notified. A false result means the
 * warning was recorded but the player was not told, which happens for guests and
 * for a player id that no longer maps to a profile.
 */
export async function notifyPlayer(playerKey: string, roomId: string): Promise<boolean> {
  const client = admin()
  const id = warningId(playerKey, roomId)
  const createdAt = new Date().toISOString()

  const { error: warningError } = await client.from('cheating_warnings').upsert(
    {
      id,
      player_key: playerKey,
      room_id: roomId,
      acknowledged: false,
      created_at: createdAt
    },
    { onConflict: 'id' }
  )
  if (warningError) throw new Error(warningError.message)

  const profileId = await resolveProfileId(playerKey)
  if (!profileId) return false

  const username = await resolveUsername(profileId)
  if (!username) return false

  const { error } = await client.from('profile_notifications').upsert(
    {
      id: notificationId(playerKey, roomId),
      user_id: profileId,
      type: WARNING_TYPE,
      // The actor is the site's own moderation, not another player. The name is
      // fixed rather than reused from an earlier notification's shape so the UI
      // has something to render without special-casing.
      actor_username: 'داوری بازی',
      read: false,
      created_at: createdAt
    },
    { onConflict: 'id' }
  )
  if (error) throw new Error(error.message)
  return true
}

/**
 * Maps a player key to a profile row.
 *
 * Seat ids in games are auth user ids for registered players and client ids for
 * guests, and the two are stored in different columns. Both are tried, in the
 * order that avoids matching a guest's client id to an unrelated profile.
 */
async function resolveProfileId(playerKey: string): Promise<string | null> {
  const client = admin()

  // Anti-cheat keys carry the seat prefix (`u:<rating key>` / `g:<client id>`),
  // while `profiles.rating_key` stores the bare key. A guest key has no profile.
  const bareRatingKey = playerKey.startsWith('u:') ? playerKey.slice(2) : playerKey
  if (!bareRatingKey.startsWith('g:')) {
    const { data: byRatingKey } = await client
      .from('profiles')
      .select('id')
      .eq('rating_key', bareRatingKey)
      .maybeSingle()
    if (byRatingKey) return (byRatingKey as { id: string }).id
  }

  const { data: byAuthId } = await client
    .from('profiles')
    .select('id')
    .eq('auth_user_id', playerKey)
    .maybeSingle()
  if (byAuthId) return (byAuthId as { id: string }).id

  return null
}

async function resolveUsername(profileId: string): Promise<string | null> {
  const { data } = await admin()
    .from('profiles')
    .select('username')
    .eq('id', profileId)
    .maybeSingle()
  return (data as { username?: string } | null)?.username ?? null
}

/**
 * What a player is told.
 *
 * Kept as data rather than inline so the wording is in one place and can be
 * checked, and so a reviewer reading the notification knows it was written
 * deliberately.
 */
export const WARNING_MESSAGE =
  'در یکی از بازی‌های شما الگویی دیده شد که معمولاً با استفاده از موتور شطرنج همراه می‌شود. ' +
  'اگر فکر می‌کنید اشتباه شده است، می‌توانید درخواست بررسی مجدد بدهید.'

/** Whether a player has an unread warning, for a banner in the room UI. */
export async function readWarningForRoom(
  playerKey: string,
  roomId: string
): Promise<{ warned: boolean; acknowledged: boolean } | null> {
  const { data } = await admin()
    .from('cheating_warnings')
    .select('acknowledged')
    .eq('player_key', playerKey)
    .eq('room_id', roomId)
    .maybeSingle()
  if (!data) return null
  return {
    warned: true,
    acknowledged: Boolean((data as { acknowledged?: boolean }).acknowledged)
  }
}

/** Marks a warning as seen so the banner stops appearing. */
export async function acknowledgeWarning(playerKey: string, roomId: string): Promise<void> {
  const { error } = await admin()
    .from('cheating_warnings')
    .update({ acknowledged: true })
    .eq('player_key', playerKey)
    .eq('room_id', roomId)
  if (error) throw new Error(error.message)
}

export type { Json }