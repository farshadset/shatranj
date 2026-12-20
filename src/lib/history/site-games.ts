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
 * Puts a game of ours into the same pool the rating cards count it in.
 *
 * The rule is the one `002_category_ratings.sql` applies when it writes the result: the
 * estimated total time — base plus 40 moves of increment — decides the pool, and
 * correspondence is daily. That is also the mapping the lobby offers (5|0 is listed under
 * BLITZ, 10|0 under RAPID), and the history has to agree with both or a 5|0 game shows a
 * rapid icon above a card that filed it as blitz.
 *
 * The previous reading of the raw base time — bullet under a minute, blitz under three,
 * rapid under ten, classical above — put every 1|0 game in blitz (a minute is not *under*
 * a minute), 3|0 and 5|0 in rapid, and 10|0 in classical.
 */
export function toTimeClass(
  correspondence: boolean,
  timeControlMs: number,
  incrementMs: number
): TimeClass {
  if (correspondence) return 'daily'
  const estimated = timeControlMs + 40 * incrementMs
  if (estimated < 180_000) return 'bullet'
  if (estimated < 600_000) return 'blitz'
  return 'rapid'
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
  afterRatings: Partial<Record<SeatColor, number>>,
  key: SeatColor,
  seatDelta: unknown
): number | null {
  const after = afterRatings[key]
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
 * `afterRatings` is the room's own ladder rows, keyed by seat colour: the history records
 * each rated game's post-game rating, so the seat's rating when the game began is that
 * number minus the recorded change — the "(810)" chess.com prints before its diff.
 */
function toEntry(
  row: Record<string, unknown>,
  playerColor: SeatColor,
  afterRatings: Partial<Record<SeatColor, number>> = {},
  lastFen: string | null = null
): HistoryEntry {
  const isWhite = playerColor === 'white'
  const opponentSeat = readSeat(isWhite ? row.black_player : row.white_player)
  const whiteSeat = readSeat(row.white_player)
  const blackSeat = readSeat(row.black_player)

  const ratingBefore = (key: SeatColor, seatDelta: unknown, seatRating: number | null): number | null => {
    const fromLadder = ratingBeforeFromRatings(afterRatings, key, seatDelta)
    return fromLadder ?? seatRating
  }
  const whiteBefore = ratingBefore('white', row.rating_white_delta, whiteSeat.rating)
  const blackBefore = ratingBefore('black', row.rating_black_delta, blackSeat.rating)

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
    timeClass: toTimeClass(
      row.correspondence === true,
      Number(row.time_control_ms ?? 0),
      Number(row.increment_ms ?? 0)
    ),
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
 * signed-in player and `g:<client id>` for a browser. It lives on `game_sessions.client_id`,
 * not on the seat: `games.white_player_id` is minted per room (`randomUUID()` in
 * `createRoom`), so it cannot be matched across games. The session row also carries the
 * colour the identity sat on, which is the only place that answer survives.
 */
export interface SitePlayerIdentity {
  /**
   * The `u:<key>` and/or `g:<id>` strings `game_sessions.client_id` holds.
   *
   * A signed-in reader is looked up as `u:<rating key>` only. The browser's `g:<id>` is a
   * guest's identity and is read only while that guest is the one looking; the two are
   * never unioned, so one account can never inherit another player's games.
   */
  playerIds: string[]
}

type SeatColor = 'white' | 'black'

/**
 * The rooms these identities sat in, and on which colour.
 *
 * Read from `game_sessions` because that is the one table where the cross-room identity
 * exists. A bot game has no opponent session, which is fine: the human still has one.
 */
async function seatsForIdentity(
  identity: SitePlayerIdentity
): Promise<Map<string, SeatColor>> {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new ChessApiError(503, 'PERSISTENCE_UNAVAILABLE', 'تاریخچه در دسترس نیست.')
  }
  if (identity.playerIds.length === 0) return new Map()

  const { data, error } = await admin
    .from('game_sessions')
    .select('room_id, color, client_id')
    .in('client_id', identity.playerIds)

  if (error) {
    throw new ChessApiError(500, 'HISTORY_FAILED', error.message)
  }

  const seats = new Map<string, SeatColor>()
  const colorsByIdentity = new Map<string, Map<string, SeatColor>>()
  for (const row of (data ?? []) as Array<{
    room_id: string
    color: string | null
    client_id: string | null
  }>) {
    if (row.color !== 'white' && row.color !== 'black') continue
    if (!row.client_id) continue
    const perIdentity = colorsByIdentity.get(row.room_id) ?? new Map<string, SeatColor>()
    if (!perIdentity.has(row.client_id)) perIdentity.set(row.client_id, row.color)
    colorsByIdentity.set(row.room_id, perIdentity)
  }

  for (const [roomId, perIdentity] of colorsByIdentity) {
    // The account identity is listed first, so a room played on this browser while
    // signed in is never mistaken for one of the guest games underneath it.
    for (const playerId of identity.playerIds) {
      const color = perIdentity.get(playerId)
      if (color) {
        seats.set(roomId, color)
        break
      }
    }
  }
  return seats
}

/**
 * Works out which of those two a reader is, from the owner the browser gave us.
 *
 * An account is looked up rather than composed, because the rating key is the whole point
 * of having one: renaming an account must not orphan its games. A guest is read from the
 * browser's own client id, because the seats were written under `g:<client id>`, not under
 * the `guest-…` owner key the sync store keeps.
 *
 * The two are kept apart on purpose. Reading a browser's games into whichever account is
 * signed in looked harmless — "guest games survive registration" — but it also handed a
 * new account every game ever played in that browser, including games whose seats named
 * somebody else. On 2026-11-10 an account created that morning showed two games it never
 * played, one of them a win by another player on the same laptop.
 *
 * An empty list means there is nothing of ours to show: a signed-in account with no
 * rating key yet, or a guest whose browser id was not sent.
 */
export async function resolveSiteIdentities(
  owner: SyncOwner,
  browserClientId: string | null
): Promise<string[]> {
  const identities: string[] = []

  if (owner.kind === 'account') {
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
    if (key) identities.push(`u:${key}`)
  }

  // The browser key belongs to a browser, not to an account. Folding it into an account
  // made every new account on a shared laptop inherit every game ever played there: on
  // 2026-11-10 a brand-new account saw two games, one of them another player's. Accounts
  // are read by their own `u:` key alone; only a guest reads the browser's `g:` games.
  if (owner.kind === 'guest' && browserClientId) identities.push(`g:${browserClientId}`)
  return identities
}

const HISTORY_COLUMNS =
  'room_id, created_at, ended_at, status, winner, draw_reason, start_fen, move_count, white_player_id, black_player_id, white_player, black_player, time_control_ms, increment_ms, correspondence, rated_applied, rating_white_delta, rating_black_delta'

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
  // A room closed without a contest is not a draw, whatever status column it
  // carries: the opening window ran out, one side never moved, or the room was
  // abandoned. Labeling it «تساوی» in the history is the same lie the game-over
  // card stopped telling.
  if (drawReason?.startsWith('aborted:')) return 'aborted'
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

/** Every seat's `client_id` for these rooms, keyed by room then colour. */
async function clientIdsByRoom(
  roomIds: string[]
): Promise<Map<string, Partial<Record<SeatColor, string>>>> {
  const admin = getSupabaseAdmin()
  const seats = new Map<string, Partial<Record<SeatColor, string>>>()
  if (!admin || roomIds.length === 0) return seats

  const { data } = await admin
    .from('game_sessions')
    .select('room_id, color, client_id')
    .in('room_id', roomIds)

  for (const row of (data ?? []) as Array<{
    room_id: string
    color: string | null
    client_id: string | null
  }>) {
    if (row.color !== 'white' && row.color !== 'black') continue
    const perRoom = seats.get(row.room_id) ?? {}
    if (row.client_id) perRoom[row.color] = row.client_id
    seats.set(row.room_id, perRoom)
  }
  return seats
}

/** The scoped query, so the count and the page agree on what "this player" means. */
export async function listSiteHistory(
  identity: SitePlayerIdentity,
  limit: number,
  offset: number,
  result?: string | null,
  since?: string | null
): Promise<{ entries: HistoryEntry[]; total: number }> {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new ChessApiError(503, 'PERSISTENCE_UNAVAILABLE', 'تاریخچه در دسترس نیست.')
  }

  // The rooms are found through the session identity, not the seat ids: those are
  // per-room UUIDs, so matching them against a rating key finds nothing.
  const seats = await seatsForIdentity(identity)
  const roomIds = Array.from(seats.keys())
  if (roomIds.length === 0) return { entries: [], total: 0 }

  let scoped = admin
    .from('games')
    .select(HISTORY_COLUMNS, { count: 'exact' })
    .in('status', [...FINISHED_STATUSES])
    // Bot games are practice against the engine, not the quick and lobby games the
    // profile's history is a record of. They stay in the rooms table and the admin view,
    // but a ladder win against a bot has no place beside a game against a person.
    .eq('opponent_is_bot', false)
    .gt('move_count', 0)

  if (result === 'draw') {
    scoped = scoped.in('room_id', roomIds).eq('status', 'draw')
  } else if (result === 'win' || result === 'loss') {
    // The result belongs to the seat, and a room can put this player on either
    // colour, so the filter is one `winner` clause per colour they sat on.
    const whiteRooms = roomIds.filter((roomId) => seats.get(roomId) === 'white')
    const blackRooms = roomIds.filter((roomId) => seats.get(roomId) === 'black')
    const whiteWinner = result === 'win' ? 'white' : 'black'
    const blackWinner = result === 'win' ? 'black' : 'white'
    const clauses: string[] = []
    if (whiteRooms.length > 0) {
      clauses.push(`and(room_id.in.(${whiteRooms.join(',')}),winner.eq.${whiteWinner})`)
    }
    if (blackRooms.length > 0) {
      clauses.push(`and(room_id.in.(${blackRooms.join(',')}),winner.eq.${blackWinner})`)
    }
    if (clauses.length === 0) return { entries: [], total: 0 }
    scoped = scoped.or(clauses.join(','))
  } else {
    scoped = scoped.in('room_id', roomIds)
  }

  if (since) scoped = scoped.gte('ended_at', since)

  const { data, error, count } = await scoped
    .order('ended_at', { ascending: false, nullsFirst: false })
    .range(offset, offset + limit - 1)

  if (error) {
    throw new ChessApiError(500, 'HISTORY_FAILED', error.message)
  }

  const rows = (data ?? []) as Array<Record<string, unknown>>
  const pageRoomIds = rows.map((row) => String(row.room_id))

  // The ladder's own history holds each rated game's post-game rating per player key,
  // so the "(810)" each tagline prints — the rating when play began — comes from
  // these rows rather than from another column the games table does not carry. The
  // ladder keys on `u:`/`g:` ids, so the sessions say which colours those ids sat on.
  const ratingsByRoom = new Map<string, Partial<Record<SeatColor, number>>>()
  if (pageRoomIds.length > 0) {
    // The generated client's table union does not list the ladder's history table,
    // so this read is typed through unknown; the columns it selects are the truth.
    const [{ data: ladder }, clientIds] = await Promise.all([
      admin
        .from('player_category_rating_history' as never)
        .select('player_key, rating, room_id')
        .in('room_id', pageRoomIds),
      clientIdsByRoom(pageRoomIds),
    ])
    for (const row of ((ladder ?? []) as unknown) as Array<{
      player_key: string
      rating: number
      room_id: string
    }>) {
      const perRoom = ratingsByRoom.get(row.room_id) ?? {}
      for (const color of ['white', 'black'] as const) {
        if (clientIds.get(row.room_id)?.[color] === row.player_key) {
          perRoom[color] = row.rating
        }
      }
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
    entries: rows.flatMap((row) => {
      const roomId = String(row.room_id)
      const color = seats.get(roomId)
      if (!color) return []
      return [
        toEntry(
          row,
          color,
          ratingsByRoom.get(roomId) ?? {},
          finalFens.get(roomId) ?? null
        ),
      ]
    }),
    total: count ?? rows.length,
  }
}

/** Replays each room's plies from its opening position and returns the FEN it ended in. */
export async function finalFensForRooms(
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
  const seats = await seatsForIdentity(identity)
  const color = seats.get(roomId)
  if (!color) return null

  const { data, error } = await getSupabaseAdmin()!
    .from('games')
    .select(HISTORY_COLUMNS)
    .eq('room_id', roomId)
    .in('status', [...FINISHED_STATUSES])
    .maybeSingle()

  if (error) {
    throw new ChessApiError(500, 'HISTORY_FAILED', error.message)
  }
  return data ? toEntry(data as Record<string, unknown>, color, {}) : null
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
 * Games with no scoreable result (a timeout nobody won, or an aborted room) count as
 * played but award neither side anything.
 */
export async function listSiteHeadToHead(
  identity: SitePlayerIdentity,
  since?: string | null
): Promise<SiteHeadToHeadEntry[]> {
  const admin = getSupabaseAdmin()
  if (!admin) return []

  const seats = await seatsForIdentity(identity)
  if (seats.size === 0) return []

  let scoped = admin
    .from('games')
    .select(HISTORY_COLUMNS)
    .in('room_id', Array.from(seats.keys()))
    .in('status', [...FINISHED_STATUSES])
    // The same reason the list leaves bots out: a match record is against people.
    .eq('opponent_is_bot', false)
    .gt('move_count', 0)

  if (since) scoped = scoped.gte('ended_at', since)

  const { data } = await scoped.range(0, 999)

  const rows = (data ?? []) as Array<Record<string, unknown>>
  const groups = new Map<string, SiteHeadToHeadEntry>()
  for (const row of rows) {
    const color = seats.get(String(row.room_id))
    if (!color) continue
    const isWhite = color === 'white'
    const otherSeat = readSeat(isWhite ? row.black_player : row.white_player)
    if (!otherSeat.name) continue

    const result = toResult(
      String(row.status ?? ''),
      (row.winner as string | null) ?? null,
      isWhite ? 'white' : 'black'
    )
    // An aborted room is played but not scored: the status column says draw, yet
    // nobody drew anything. Awarding ½ here would let rooms that closed without a
    // contest pad the match score.
    const aborted = String(row.draw_reason ?? '').startsWith('aborted:')
    const points = aborted ? 0 : result === 'win' ? 1 : result === 'draw' ? 0.5 : 0

    const timeClass = toTimeClass(
      row.correspondence === true,
      Number(row.time_control_ms ?? 0),
      Number(row.increment_ms ?? 0)
    )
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
    entry.opponentPoints += aborted || result === 'unknown' ? 0 : 1 - points
  }

  return Array.from(groups.values()).sort(
    (a, b) => b.games - a.games || a.opponent.localeCompare(b.opponent)
  )
}