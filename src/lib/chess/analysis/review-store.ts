import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import type { Json } from '@/lib/profile/database.types'
import type { GameAnalysis } from './types'

/**
 * Where a computed review is kept between requests.
 *
 * A review costs a full engine pass over the game: about seventeen seconds for a
 * fifty-three ply game at depth 12, measured on this deployment. Held in a map inside
 * one process, that cost is paid again by the next request, by every other instance,
 * and by the next deploy, even though a finished game cannot change and so neither can
 * its review. Keyed by room id in the database, it is paid once.
 *
 * Nothing here throws. A cache that can fail a page is worse than no cache, because the
 * page then works slowly instead of not at all, so a missing configuration, a missing
 * table and a read error are all reported as a miss and the caller recomputes.
 */

/** How long a stored review is served before the game is analysed again. */
const REVIEW_TTL_MS = 30 * 60_000

/**
 * Bumped when the review's own shape or the way it is built changes.
 *
 * The stored version is compared on read, so a review produced by older code stops
 * being served the moment this changes rather than lingering until its row expires.
 * Depth is stored separately for the same reason: it is a number that gets tuned, and a
 * change to it should not leave old rows describing what the engine used to say.
 */
export const REVIEW_VERSION = 'review-v3'

/** What a stored review has to match to be served. */
export interface ReviewIdentity {
  engineDepth: number
  reviewVersion: string
  ttlMs?: number
}

function admin() {
  // Deliberately not the throwing helper the anti-cheat store uses. Here a null client
  // means the review cannot be cached, and the correct response to that is to analyse
  // the game rather than to fail the request.
  return getSupabaseAdmin()
}

/**
 * The stored review for one room, or null when there is nothing usable.
 *
 * Every condition is part of the query rather than applied to the row afterwards, so a
 * stale or mismatched row is never transferred and then thrown away.
 */
export async function readCachedReview(
  roomId: string,
  identity: ReviewIdentity
): Promise<GameAnalysis | null> {
  const client = admin()
  if (!client) return null

  const cutoff = new Date(Date.now() - (identity.ttlMs ?? REVIEW_TTL_MS)).toISOString()
  try {
    const { data, error } = await client
      .from('game_reviews')
      .select('payload')
      .eq('room_id', roomId)
      .eq('engine_depth', identity.engineDepth)
      .eq('review_version', identity.reviewVersion)
      .gt('computed_at', cutoff)
      .maybeSingle()
    if (error || !data) return null
    // The column is jsonb and the payload is written only by this module, from a value
    // that was a GameAnalysis when it was stored, so the cast restores the type the
    // round trip preserved rather than asserting anything new.
    return data.payload as unknown as GameAnalysis
  } catch {
    return null
  }
}

/** Stores a review, replacing any earlier one for the same game. */
export async function writeCachedReview(
  roomId: string,
  payload: GameAnalysis,
  identity: ReviewIdentity
): Promise<void> {
  const client = admin()
  if (!client) return

  try {
    const { error } = await client.from('game_reviews').upsert(
      {
        room_id: roomId,
        payload: payload as unknown as Json,
        engine_depth: identity.engineDepth,
        review_version: identity.reviewVersion,
        computed_at: new Date().toISOString(),
      },
      { onConflict: 'room_id' }
    )
    // Not thrown. The caller has already paid for the analysis and is holding the
    // result; failing the request because it could not be written down would throw away
    // work that was successfully done.
    if (error) {
      console.warn(`[analysis] review for room ${roomId} was not cached: ${error.message}`)
    }
  } catch (error: unknown) {
    console.warn(
      `[analysis] review for room ${roomId} was not cached:`,
      error instanceof Error ? error.message : String(error)
    )
  }
}

/** Discards a stored review, so the next read analyses the game again. */
export async function dropCachedReview(roomId: string): Promise<void> {
  const client = admin()
  if (!client) return

  try {
    await client.from('game_reviews').delete().eq('room_id', roomId)
  } catch {
    // As above: nothing here is worth failing a request over. The row expires on its
    // own within the TTL even if this does not delete it.
  }
}

/**
 * Whether a review has already been computed for a room.
 *
 * This exists so a client polling for the review is not shown a spinner for work that
 * is already done, and it is asked before the review is served rather than after,
 * because afterwards the answer would always be yes.
 */
export async function hasCachedReview(
  roomId: string,
  identity: ReviewIdentity
): Promise<boolean> {
  return (await readCachedReview(roomId, identity)) !== null
}

export { REVIEW_TTL_MS }
