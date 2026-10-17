import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { ChessApiError } from '@/lib/chess/http'
import type { SyncOwner } from '@/lib/sync/owner'
import type { GameResult, TimeClass } from '@/lib/sync/types'
import type { HistoryEntry } from './types'

/**
 * The games this site played, read out of the same table the rooms themselves live in.
 *
 * No new table and no second copy: a game already carries its players, its clock, its
 * result and when it ended, and a history that has to be kept in step with the board is a
 * history that will drift from it.
 */

/** The statuses `games_status_check` allows that mean the game is over. */
const FINISHED_STATUSES = ['checkmate', 'draw', 'timeout'] as const

/**
 * How a finished game's status becomes a result from one player's side.
 *
 * `timeout` is a loss for whoever was on the clock, and the table only records who won.
 * Which player that was is settled by the seat rather than by the row, so a game that
 * timed out with no winner recorded cannot honestly be scored and is left `unknown` — the
 * board is in no position to say who was late, and a history that guesses is worse than
 * one that admits the gap.
 */
function toResult(
  status: string,
  winner: string | null,
  playerColor: 'white' | 'black'
): GameResult {
  if (status === 'draw') return 'draw'
  if (!winner) return 'unknown'
  return winner === playerColor ? 'win' : 'loss'
}

/**
 * Puts a game of ours into the same categories a provider's is filed under.
 *
 * From the millisecond clock, the way every ladder on both providers computes it: a game
 * is bullet under a minute, blitz under three, rapid under ten, and classical above.
 */
function toTimeClass(timeControlMs: number): TimeClass {
  const minutes = timeControlMs / 60_000
  if (minutes < 1) return 'bullet'
  if (minutes < 3) return 'blitz'
  if (minutes < 10) return 'rapid'
  return 'classical'
}

/** The names of a game's two players, as the seat columns hold them. */
function readSeat(seat: unknown): { id: string | null; name: string | null } {
  if (!seat || typeof seat !== 'object') return { id: null, name: null }
  const value = seat as { id?: unknown; name?: unknown }
  return {
    id: typeof value.id === 'string' ? value.id : null,
    name: typeof value.name === 'string' ? value.name : null,
  }
}

/** The `10+5` form, which is how every ladder on both providers writes a clock. */
export function formatTimeControl(minutesMs: number, incrementMs: number): string {
  const minutes = Math.round(minutesMs / 60_000)
  const seconds = Math.round(incrementMs / 1000)
  return `${minutes}+${seconds}`
}

/**
 * A finished game of ours, in the list's own shape.
 *
 * `move_count > 0` is the filter that matters most here. A room that closes because
 * nobody made the first move is finished in the table and is not a game in any sense a
 * reader cares about — it would otherwise sit at the top of a history as a draw against
 * an opponent who never moved. The count is maintained by a trigger on `game_moves`, so
 * this is an indexable comparison rather than a join.
 */
function toEntry(row: Record<string, unknown>, wanted: string): HistoryEntry {
  const isWhite = row.white_player_id === wanted
  const opponentSeat = readSeat(isWhite ? row.black_player : row.white_player)

  return {
    id: String(row.room_id),
    source: 'site',
    // `ended_at` rather than `created_at`: a history sorted by when a room opened puts a
    // three-hour game before one that started afterwards and finished earlier. The column
    // is null for a room still open, and those are not in this list anyway.
    playedAt: (row.ended_at as string | null) ?? (row.created_at as string | null) ?? null,
    result: toResult(
      String(row.status ?? ''),
      (row.winner as string | null) ?? null,
      isWhite ? 'white' : 'black'
    ),
    playerColor: isWhite ? 'white' : 'black',
    opponentUsername: opponentSeat.name,
    opponentRating: null,
    playerRating: null,
    timeClass: toTimeClass(Number(row.time_control_ms ?? 0)),
    timeControl: formatTimeControl(
      Number(row.time_control_ms ?? 0),
      Number(row.increment_ms ?? 0)
    ),
    // A game only counts towards a rating once it has been applied, and that flag is the
    // honest answer to "was this rated" for a game whose type is not stored.
    rated: row.rated_applied === true,
    url: `/game/site/${encodeURIComponent(String(row.room_id))}`,
    opening: null,
    eco: null,
    accuracy: null,
    moveCount: Number(row.move_count ?? 0) || null,
  }
}

/**
 * The identity our own games are filed under.
 *
 * `buildPlayerIdentity` in the client is what writes these: `u:<rating key>` for a
 * signed-in player and `g:<client id>` for a browser. A game is this player's when either
 * seat carries that string, and the seat that matches is also the colour they played —
 * which is the only place the answer exists, since the row stores two opaque ids.
 */
export interface SitePlayerIdentity {
  /** The `u:<key>` or `g:<id>` string the seats hold. */
  playerId: string
}

/**
 * Works out which of those two a reader is, from the owner the browser gave us.
 *
 * A guest key is stored in this browser without the `g:` the seats carry, so it is put
 * back on here. An account is looked up rather than composed, because the rating key is
 * the whole point of having one: renaming an account must not orphan its games.
 *
 * Null when a signed-in account has no rating key yet, which is a real state between
 * registering and the first rated game, and means there is nothing of ours to show.
 */
export async function resolveSiteIdentity(owner: SyncOwner): Promise<string | null> {
  if (owner.kind === 'guest') {
    return owner.username.startsWith('guest-') ? `g:${owner.username}` : null
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new ChessApiError(503, 'PERSISTENCE_UNAVAILABLE', 'تاریخچه در دسترس نیست.')
  }

  const { data, error } = await admin
    .from('profiles')
    .select('rating_key')
    .eq('normalized_username', owner.username)
    .maybeSingle()
  if (error) {
    throw new ChessApiError(500, 'HISTORY_FAILED', error.message)
  }

  const key = (data as { rating_key: string | null } | null)?.rating_key
  return key ? `u:${key}` : null
}

const HISTORY_COLUMNS =
  'room_id, created_at, ended_at, status, winner, move_count, white_player_id, black_player_id, white_player, black_player, time_control_ms, increment_ms, rated_applied'

/** The scoped query, so the count and the page agree on what "this player" means. */
export async function listSiteHistory(
  identity: SitePlayerIdentity,
  limit: number,
  offset: number
): Promise<{ entries: HistoryEntry[]; total: number }> {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new ChessApiError(503, 'PERSISTENCE_UNAVAILABLE', 'تاریخچه در دسترس نیست.')
  }

  const { data, error, count } = await admin
    .from('games')
    .select(HISTORY_COLUMNS, { count: 'exact' })
    .in('status', [...FINISHED_STATUSES])
    .gt('move_count', 0)
    // Either seat counts, which is why this is one query over both columns rather than
    // two. The filter is scoped to the finished statuses so the rooms still in progress
    // are never counted as history.
    .or(`white_player_id.eq.${identity.playerId},black_player_id.eq.${identity.playerId}`)
    .order('ended_at', { ascending: false, nullsFirst: false })
    .range(offset, offset + limit - 1)

  if (error) {
    throw new ChessApiError(500, 'HISTORY_FAILED', error.message)
  }

  const rows = (data ?? []) as Array<Record<string, unknown>>
  return {
    entries: rows.map((row) => toEntry(row, identity.playerId)),
    total: count ?? rows.length,
  }
}

/** One finished game of ours, for the viewer, or null when it is not this player's. */
export async function findSiteGame(
  identity: SitePlayerIdentity,
  roomId: string
): Promise<HistoryEntry | null> {
  const { data, error } = await getSupabaseAdmin()!
    .from('games')
    .select(HISTORY_COLUMNS)
    .eq('room_id', roomId)
    .in('status', [...FINISHED_STATUSES])
    .or(`white_player_id.eq.${identity.playerId},black_player_id.eq.${identity.playerId}`)
    .maybeSingle()

  if (error) {
    throw new ChessApiError(500, 'HISTORY_FAILED', error.message)
  }
  return data ? toEntry(data as Record<string, unknown>, identity.playerId) : null
}