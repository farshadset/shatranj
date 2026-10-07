/**
 * Making a fresh identity expensive rather than trying to prevent it.
 *
 * A player who has been warned can open an incognito window and get a new guest
 * identity, which is one click and defeats any per-account marker. No amount of
 * work on the account table prevents that, because there is no account: the marker
 * has nothing to attach to.
 *
 * Both large platforms face the same limit and both answer it outside the detector.
 * Chess.com closes accounts and analyses "suspicious periods of play" across a
 * player's history. Lichess does not ban at all; a flagged player is quietly matched
 * only against other flagged players, and the rating lost to them is refunded.
 *
 * The lesson taken here is the refund. It costs an honest player nothing, needs no
 * identity to work, and cannot be evaded by making a new account, because the
 * refund depends on the opponent being flagged rather than on who the flagged
 * player is.
 *
 * So the responses here are deliberately not bans, and deliberately not tied to an
 * account where possible:
 *
 *  - a reported or flagged game's rating does not count, so the honest player who
 *    lost to a possible cheater keeps their points
 *  - play against a flagged opponent stops raising your own rating, which is the
 *    part that stops the account-farming loop from being profitable
 *
 * None of it accuses anyone. That is what makes it safe to run before the detector
 * is calibrated, which is the situation right now.
 */

import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

function admin() {
  const client = getSupabaseAdmin()
  if (!client) throw new Error('Supabase is not configured on this server.')
  return client
}

/**
 * Whether this seat has ever been warned.
 *
 * Used at match time to decide whether the game can raise the player's rating. A
 * player who keeps making new accounts still meets flagged opponents, because the
 * flagged ones are the ones who were caught.
 */
export async function isSeatFlagged(playerKey: string | null): Promise<boolean> {
  if (!playerKey) return false
  const { data, error } = await admin()
    .from('player_strength_profiles')
    .select('warnings_issued')
    .eq('player_key', playerKey)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return ((data as { warnings_issued?: number } | null)?.warnings_issued ?? 0) > 0
}

/**
 * Whether a game between two seats may change their ratings.
 *
 * A game counts only if neither side has been warned.
 *
 * Two flagged players playing each other is also excluded, which is the opposite of
 * what might seem fair. Allowing it would let a flagged account bank rating inside a
 * pool of its own kind, since the rating moving between them was earned by cheating
 * on both sides and would inflate both. Excluding it costs nothing real, because a
 * flagged player has nothing honest left to protect.
 */
export async function ratingMayChange(
  whiteKey: string | null,
  blackKey: string | null
): Promise<boolean> {
  const [white, black] = await Promise.all([
    isSeatFlagged(whiteKey),
    isSeatFlagged(blackKey),
  ])
  return !white && !black
}

/**
 * Puts back the rating a game would have taken away.
 *
 * Called when a game is reported or comes back flagged. The delta that was added is
 * subtracted from both sides, so an honest player who lost to a suspected cheater
 * ends up where they were before the game counted.
 */
export async function refundGameRating(
  roomId: string,
  reason: string
): Promise<boolean> {
  const { data, error } = await admin().rpc('void_game_rating', {
    p_room_id: roomId,
    p_reason: reason,
  })
  if (error) {
    console.warn('[anti-cheat] could not void rating for', roomId, error.message)
    return false
  }
  return data === true
}