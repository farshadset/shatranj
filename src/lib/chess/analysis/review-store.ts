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

/**
 * Bumped when the review's own shape or the way it is built changes.
 *
 * The stored version is compared on read, so a review produced by older code stops
 * being served the moment this changes rather than lingering beside a row the current
 * code would not produce.
 * Depth is stored separately for the same reason: it is a number that gets tuned, and a
 * change to it should not leave old rows describing what the engine used to say.
 */
export const REVIEW_VERSION = 'review-v7'

/**
 * The depth the review's own engine pass runs at, and the second half of what a stored
 * review has to match to be served.
 *
 * Nineteen, and not the twelve the anti-cheat analyser uses, because a classification
 * is only as good as the search behind it. Measured on real positions: depth twelve
 * disagrees with sixteen on four moves out of five, and sixteen agrees with eighteen on
 * all five. At twelve, moves the engine would change its mind about were being reported
 * as its own choice, which put a block of wrong Best moves on the review — the classes
 * that looked wrong on screen were the depth, not the bands.
 *
 * Nineteen is where this was set by measurement against Chess.com rather than by taste.
 * Running one real 103-ply game through both: at depth sixteen this review called three
 * more moves Best and Excellent than Chess.com did and reported no Miss at all where
 * Chess.com reported five, and Chess.com's own analysis board was reading that game at
 * "depth=19/21 Stockfish 19 Lite". The classes that were wrong were the ones that
 * depend on seeing a move the shallower search had not found yet.
 *
 * It costs seconds per position rather than fractions, paid once per game in the
 * background and then kept, which is the trade Chess.com describes for its own review.
 * Measured here, the whole pass over that 103-ply game took 143 seconds at sixteen and
 * 340 at nineteen, and the route that serves it has a budget of 300 seconds — the
 * ceiling a Hobby plan allows a function to run for, and this project is on one.
 *
 * Sixteen is therefore the depth that always finishes. Nineteen at 340 seconds for that
 * game does not, and a game that runs long is not a game that arrives quickly: the pass
 * is proportional to the number of plies, so a hundred-and-forty ply game at sixteen
 * costs 195 seconds and the same game at nineteen costs 464. A review that answers with
 * a timeout is worse than a slightly shallower one that always completes, and the
 * difference between sixteen and nineteen is a difference in how often a move is called
 * Best rather than Excellent — not a difference between an answer and no answer.
 *
 * Raising this back to nineteen needs a plan whose functions may run longer than 300
 * seconds, and nothing else: the measurement above already says what it costs.
 */
export const REVIEW_ENGINE_DEPTH = 16

/** What a stored review has to match to be served. */
export interface ReviewIdentity {
  engineDepth: number
  reviewVersion: string
}

/**
 * The prefix that marks a review key as a provider game's.
 *
 * The history review route builds its keys on this prefix, and this store reads it back
 * to decide which table the row lives in: `game_reviews` is keyed by a foreign key to
 * `games`, which a provider game has no row on, so its reviews get their own table with
 * the same columns. One prefix, two homes, and the rest of the review pipeline can
 * receive either key and ask the same four questions.
 */
export const PROVIDER_REVIEW_KEY_PREFIX = 'game2:'

/** The table one key's rows live on, chosen by what the key names. */
function tableOf(roomOrGameKey: string): string {
  return roomOrGameKey.startsWith(PROVIDER_REVIEW_KEY_PREFIX)
    ? 'provider_game_reviews'
    : 'game_reviews'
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

  try {
    // The generated types only list the tables the schema knows about, and
    // `tableOf` picks between `game_reviews` and its provider twin at runtime,
    // so the relation narrows to the reviewed shape here and the runtime check
    // stays in `tableOf`.
    const table = tableOf(roomId) as 'game_reviews'
    const { data, error } = await client
      .from(table)
      .select('payload')
      .eq('room_id', roomId)
      .eq('engine_depth', identity.engineDepth)
      .eq('review_version', identity.reviewVersion)
      // A read of one row rather than `maybeSingle`, because two requests can race the
      // delete-then-insert below and leave two rows for one key. The newest is the one
      // the row is meant to describe, and a duplicate is a wasted row rather than a
      // failed read — which is what `maybeSingle` would turn it into.
      .order('computed_at', { ascending: false })
      .limit(1)
    const row = (data ?? [])[0]
    if (error || !row) return null
    // The column is jsonb and the payload is written only by this module, from a value
    // that was a GameAnalysis when it was stored, so the cast restores the type the
    // round trip preserved rather than asserting anything new.
    return row.payload as unknown as GameAnalysis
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
    const table = tableOf(roomId) as 'game_reviews'
    // Delete, then insert — not an upsert.
    //
    // `game_reviews` is keyed by its primary key, but the hosted project's
    // `provider_game_reviews` and `engine_answers` tables came up without the unique
    // constraints the code assumes: every `on conflict` write answered 42P10 and was
    // dropped, so each analysis of a provider game was paid for again on the next
    // visit. On 2026-11-10 a six-ply game was re-analysed on three consecutive
    // requests for exactly this reason. Replacing the row needs no constraint and
    // behaves the same on a database that has one.
    const { error: clearError } = await client.from(table).delete().eq('room_id', roomId)
    if (clearError) {
      console.warn(
        `[analysis] review for room ${roomId} was not cached: ${clearError.message}`
      )
      return
    }
    const { error } = await client.from(table).insert({
      room_id: roomId,
      payload: payload as unknown as Json,
      engine_depth: identity.engineDepth,
      review_version: identity.reviewVersion,
      computed_at: new Date().toISOString(),
    })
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
    await client
      .from(tableOf(roomId) as 'game_reviews')
      .delete()
      .eq('room_id', roomId)
  } catch {
    // As above: nothing here is worth failing a request over. The row leaves with its
    // game anyway, by the foreign key.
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
  const client = admin()
  if (!client) return false
  try {
    // The key column only: this is asked on a poll, and asking it by reading the
    // payload would transfer a whole review to learn that one exists.
    const { data, error } = await client
      .from(tableOf(roomId) as 'game_reviews')
      .select('room_id')
      .eq('room_id', roomId)
      .eq('engine_depth', identity.engineDepth)
      .eq('review_version', identity.reviewVersion)
      .limit(1)
    if (error) return false
    return (data ?? []).length > 0
  } catch {
    return false
  }
}
