import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { ChessApiError } from '@/lib/chess/http'
import { Chess } from 'chess.js'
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
function readSeat(seat: unknown): {
  id: string | null
  name: string | null
  rating: number | null
} {
  if (!seat || typeof seat !== 'object') return { id: null, name: null, rating: null }
  const value = seat as { id?: unknown; name?: unknown; rating?: unknown }
  return {
    id: typeof value.id === 'string' ? value.id : null,
    name: typeof value.name === 'string' ? value.name : null,
    rating: deltaOf(value.rating),
  }
}

/** The `2|1` form, which is how chess.com writes a clock: minutes, a pipe, increments. */
export function formatTimeControl(minutesMs: number, incrementMs: number): string {
  const minutes = Math.round(minutesMs / 60_000)
  const seconds = Math.round(incrementMs / 1000)
  return `${minutes}|${seconds}`
}

/**
 * A provider's clock string, in the same shape the site's own rows show.
 *
 * Both PGN-exporting providers spell TimeControl in seconds (`180+0`, `600`), which is
 * the standard but not what the history rows above the site's own read as — a history
 * where one source says `3|0` and the other says `180+0` is a history showing one clock
 * in two units. The correspondence form `1/259200` is one move in so many days, and is
 * shown as them rather than folded into a minute count it is not.
 */
export function formatPgnTimeControl(raw: string | null): string | null {
  if (!raw) return null
  const trimmed = raw.trim()

  const daysPerMove = /^1\/(\d+)$/.exec(trimmed)
  if (daysPerMove) {
    const days = Number(daysPerMove[1]) / 86_400
    if (Number.isFinite(days) && days >= 1) {
      return `${Number.isInteger(days) ? days : Math.round(days * 10) / 10}d`
    }
    return raw
  }

  const seconds = /^(\d+)(?:\+(\d+))?$/.exec(trimmed)
  if (!seconds) return raw
  const base = Number(seconds[1])
  const increment = Number(seconds[2] ?? 0)
  if (!Number.isFinite(base)) return raw
  if (base >= 60) {
    const minutes = base / 60
    const shown = Number.isInteger(minutes) ? minutes : Math.round(minutes * 10) / 10
    return `${shown}|${increment}`
  }
  return `${Math.round(base)}s|${Math.round(increment)}s`
}

/** The seats carry the number somewhere; a null column is no change to report. */
function deltaOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** The ladder says what a seat rated before this room opened: after minus the change. */
function ratingBeforeFromRatings(
  afterRatings: Record<string, number | unknown>,
  key: unknown,
  seatDelta: unknown
): number | null {
  const after = afterRatings[String(key)]
  if (typeof after !== 'number') return null
  return after - (deltaOf(seatDelta) ?? 0)
}

/**
 * A finished game of ours, in the list's own shape.
 *
 * `move_count > 0` is the filter that matters most here. A room that closes because
 * nobody made the first move is finished in the table and is not a game in any sense a
 * reader cares about — it would otherwise sit at the top of a history as a draw against
 * an opponent who never moved. The count is maintained by a trigger on `game_moves`, so
 * this is an indexable comparison rather than a join.
 *
 * `afterRatings` is the room's own ladder rows, keyed by seat id: the history records
 * each rated game's post-game rating, so the seat's rating when the game began is that
 * number minus the recorded change — the "(810)" chess.com prints before its diff.
 */
function toEntry(
  row: Record<string, unknown>,
  wanted: string,
  afterRatings: Record<string, number | unknown> = {},
  lastFen: string | null = null
): HistoryEntry {
  const isWhite = row.white_player_id === wanted
  const opponentSeat = readSeat(isWhite ? row.black_player : row.white_player)
  const whiteSeat = readSeat(row.white_player)
  const blackSeat = readSeat(row.black_player)

  const ratingBefore = (key: unknown, seatDelta: unknown, seatRating: number | null): number | null => {
    const fromLadder = ratingBeforeFromRatings(afterRatings, key, seatDelta)
    return fromLadder ?? seatRating
  }
  const whiteBefore = ratingBefore(row.white_player_id, row.rating_white_delta, whiteSeat.rating)
  const blackBefore = ratingBefore(row.black_player_id, row.rating_black_delta, blackSeat.rating)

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
    opponentRating: isWhite ? blackBefore : whiteBefore,
    playerRating: isWhite ? whiteBefore : blackBefore,
    // Each seat's own rating change, from wherever the row records it; the seat
    // that is not the reader's gets the number on their side of the board.
    opponentRatingDelta: isWhite
      ? deltaOf(row.rating_black_delta)
      : deltaOf(row.rating_white_delta),
    playerRatingDelta: isWhite
      ? deltaOf(row.rating_white_delta)
      : deltaOf(row.rating_black_delta),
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
    termination: toTermination(String(row.status ?? ''), (row.draw_reason as string | null) ?? null),
    lastFen,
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
  'room_id, created_at, ended_at, status, winner, draw_reason, start_fen, move_count, white_player_id, black_player_id, white_player, black_player, time_control_ms, increment_ms, rated_applied, rating_white_delta, rating_black_delta'

/**
 * How a finished game of ours ended, as the machine tag `HistoryEntry` carries.
 *
 * The status is not the whole answer: a resignation is written under `checkmate`
 * with the reason carrying who gave up, so the reason is checked first and the
 * status is the fallback. A draw whose reason did not survive rounds down to the
 * plain tag rather than being guessed into a specific one.
 */
export function toTermination(
  status: string,
  drawReason: string | null
): HistoryEntry['termination'] {
  if (drawReason) {
    if (/resigned/i.test(drawReason)) return 'resignation'
    if (/ran out of time/i.test(drawReason)) return 'timeout'
    if (drawReason === 'Stalemate') return 'stalemate'
    if (drawReason === 'Insufficient material') return 'insufficient-material'
    if (drawReason === 'Threefold repetition') return 'threefold-repetition'
    if (drawReason === 'Fifty-move rule') return 'fifty-move-rule'
    if (drawReason === 'Draw by agreement') return 'agreed-draw'
  }
  if (status === 'checkmate') return 'checkmate'
  if (status === 'timeout') return 'timeout'
  if (status === 'draw') return 'draw'
  return null
}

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

  // The ladder's own history holds each rated game's post-game rating per seat key,
  // so the "(810)" each tagline prints — the rating when play began — comes from
  // these rows rather than from another column the games table does not carry.
  const roomIds = rows.map((row) => String(row.room_id))
   const ratingsByRoom = new Map<string, Record<string, number>>()
  if (roomIds.length > 0) {
    // The generated client's table union does not list the ladder's history table,
    // so this read is typed through unknown; the columns it selects are the truth.
    const { data: ladder } = await admin
      .from('player_category_rating_history' as never)
      .select('player_key, rating, room_id')
      .in('room_id', roomIds)
    for (const row of ((ladder ?? []) as unknown) as Array<{
      player_key: string
      rating: number
      room_id: string
    }>) {
      const perRoom = ratingsByRoom.get(row.room_id) ?? {}
      perRoom[row.player_key] = row.rating
      ratingsByRoom.set(row.room_id, perRoom)
    }
  }

  // The preview wants the position the room ended in, and only the plies know
  // it: the games table carries no fen column. One bulk read of the move table
  // for this page's rooms is one round trip rather than one per game, and the
  // replay cost is a few milliseconds a game on chess.js. A room whose plies
  // fail to replay keeps its null preview rather than sinking the list.
  const finalFens = await finalFensForRooms(
    rows.map((row) => ({
      id: String(row.room_id),
      startFen: typeof row.start_fen === 'string' && row.start_fen ? row.start_fen : null,
    }))
  )
  return {
    entries: rows.map((row) =>
      toEntry(
        row,
        identity.playerId,
        ratingsByRoom.get(String(row.room_id)) ?? {},
        finalFens.get(String(row.room_id)) ?? null
      )
    ),
    total: count ?? rows.length,
  }
}

/** Replays each room's plies from its opening position and returns the FEN it ended in. */
async function finalFensForRooms(
  rooms: Array<{ id: string; startFen: string | null }>
): Promise<Map<string, string>> {
  const admin = getSupabaseAdmin()
  const fens = new Map<string, string>()
  if (!admin || rooms.length === 0) return fens

  const { data: plies, error } = await admin
    .from('game_moves')
    .select('room_id, ply, san')
    .in('room_id', rooms.map((room) => room.id))
    .order('ply', { ascending: true })
  if (error) {
    // A preview that cannot be computed stays missing; the row keeps its place.
    return fens
  }

  const sansByRoom = new Map<string, string[]>()
  for (const ply of ((plies ?? []) as unknown) as Array<{
    room_id: string
    ply: number
    san: string | null
  }>) {
    if (!ply.san) continue
    const list = sansByRoom.get(ply.room_id) ?? []
    list.push(ply.san)
    sansByRoom.set(ply.room_id, list)
  }

  for (const room of rooms) {
    const sans = sansByRoom.get(room.id)
    if (!sans || sans.length === 0) continue
    try {
      const chess = new Chess()
      if (room.startFen) chess.load(room.startFen)
      for (const san of sans) {
        chess.move(san)
      }
      fens.set(room.id, chess.fen())
    } catch {
      // An unplayable fragment means a stored game the board disagrees with;
      // no preview is more honest than a wrong one.
    }
  }
  return fens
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
  return data ? toEntry(data as Record<string, unknown>, identity.playerId, {}) : null
}

/** What one opponent is worth to this player, on one clock. */
export interface SiteHeadToHeadEntry {
  /** The other seat's name, the key everything hangs from. */
  opponent: string
  timeClass: string
  /** Points on the match scale: a win 1, a draw ½, a loss 0. */
  playerPoints: number
  opponentPoints: number
  games: number
}

/**
 * The lifetime score against every opponent, per clock.
 *
 * chess.com keeps a match score between two players and shows it beside the name,
 * and the honest basis is every finished game these two played together, not just
 * the page on screen: a rematch last night completes the record the row belongs to.
 * Games with no scoreable result (a timeout nobody won) count as played but award
 * neither side anything.
 */
export async function listSiteHeadToHead(
  identity: SitePlayerIdentity
): Promise<SiteHeadToHeadEntry[]> {
  const admin = getSupabaseAdmin()
  if (!admin) return []

  const { data } = await admin
    .from('games')
    .select(HISTORY_COLUMNS)
    .in('status', [...FINISHED_STATUSES])
    .gt('move_count', 0)
    .or(`white_player_id.eq.${identity.playerId},black_player_id.eq.${identity.playerId}`)
    .range(0, 999)

  const rows = (data ?? []) as Array<Record<string, unknown>>
  const groups = new Map<string, SiteHeadToHeadEntry>()
  for (const row of rows) {
    const isWhite = row.white_player_id === identity.playerId
    const otherSeat = readSeat(isWhite ? row.black_player : row.white_player)
    if (!otherSeat.name) continue

    const result = toResult(
      String(row.status ?? ''),
      (row.winner as string | null) ?? null,
      isWhite ? 'white' : 'black'
    )
    const points = result === 'win' ? 1 : result === 'draw' ? 0.5 : 0

    const timeClass = toTimeClass(Number(row.time_control_ms ?? 0))
    const key = `${otherSeat.name}|${timeClass}`
    const entry =
      groups.get(key) ??
      ({
        opponent: otherSeat.name,
        timeClass,
        playerPoints: 0,
        opponentPoints: 0,
        games: 0,
      } satisfies SiteHeadToHeadEntry)
    groups.set(key, entry)
    entry.games += 1
    entry.playerPoints += points
    entry.opponentPoints += result === 'unknown' ? 0 : 1 - points
  }

  return Array.from(groups.values()).sort(
    (a, b) => b.games - a.games || a.opponent.localeCompare(b.opponent)
  )
}