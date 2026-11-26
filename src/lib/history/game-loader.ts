import { Chess } from 'chess.js'
import { ChessApiError } from '@/lib/chess/http'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { syncContactEmail, lichessUserAgent } from '@/lib/sync/providers/lichess'
import { chesscomUserAgent } from '@/lib/sync/providers/chesscom'
import { toTermination } from './site-games'
import type { HistoryEntry, HistorySource } from './types'

/**
 * One game's moves, in the three shapes a board can be driven from.
 *
 * Every source is reduced to the same thing before it leaves the server: a starting
 * position and a list of moves in standard notation. That is deliberate. A viewer driven
 * by a PGN would need a PGN parser in the browser and would then have to cope with three
 * providers' dialects of it; a viewer driven by moves needs neither, and a game of ours
 * has no PGN at all to give it.
 *
 * The PGN is parsed here, on the server, where chess.js is already a dependency and where
 * a parse failure is a response rather than a stack trace in someone's face.
 */
export interface PlayableGameMove {
  san: string
  /** What each clock read after the move, where the source records them. */
  whiteTimeMs: number | null
  blackTimeMs: number | null
}

export interface PlayableGame {
  /** The position the game began from, which is not always the opening position. */
  startFen: string
  /**
   * Moves in standard algebraic notation, in order, from `startFen`.
   *
   * Carried with their clocks rather than as bare strings because our own move table
   * and a provider PGN with clock comments both record them per move. A PGN without
   * them leaves the fields null, and the viewer draws no clock rather than a column of
   * zeros that says less than showing nothing there does.
   */
  moves: PlayableGameMove[]
  /** How the game ended, as the machine tag the history row dresses up. */
  termination: HistoryEntry['termination']
  /** The headers worth showing, in the same names whichever platform they came from. */
  header: {
    event: string | null
    site: string | null
    date: string | null
    white: string | null
    black: string | null
    whiteElo: number | null
    blackElo: number | null
    result: string | null
    timeControl: string | null
    eco: string | null
    opening: string | null
    termination: string | null
  }
  /** Where to watch it where it was actually played. */
  externalUrl: string | null
}

/** The opening position, spelled out because a game that started here has to say so. */
const STANDARD_START =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

function readNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** Builds the header from a PGN's tags, skipping the ones the platforms spell differently. */
function headerFromPgn(pgn: string): PlayableGame['header'] {
  const tag = (name: string) => {
    const value = new RegExp(`\\[${name}\\s+"([^"]*)"\\]`).exec(pgn)?.[1]?.trim()
    return value ? value : null
  }
  return {
    event: tag('Event'),
    site: tag('Site'),
    date: tag('Date'),
    white: tag('White'),
    black: tag('Black'),
    whiteElo: readNumber(tag('WhiteElo')),
    blackElo: readNumber(tag('BlackElo')),
    result: tag('Result'),
    timeControl: tag('TimeControl'),
    eco: tag('ECO'),
    opening: tag('Opening'),
    termination: tag('Termination'),
  }
}

/**
 * The clock a PGN comment leaves behind, in milliseconds.
 *
 * Both providers write this as `{ [%clk 0:03:00] }` after the move it belongs to, and
 * chess.com also writes fractions of a second. The value is time remaining, not time
 * spent, which is what the strips and the move list draw.
 */
export function readClockMs(comment: string | undefined): number | null {
  if (!comment) return null
  const match = /\[%clk\s+(\d+):(\d{2}):(\d{2}(?:\.\d+)?)\]/.exec(comment)
  if (!match) return null
  return Math.round(
    (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])) * 1000
  )
}

/**
 * Turns a PGN into moves, replaying them to prove they are a game.
 *
 * The replay is not decoration. A PGN that fails to parse is a provider sending something
 * the viewer cannot show, and returning a half-played position would present it as though
 * it were the game. Failing here says the game cannot be shown, which is honest.
 *
 * Provider PGNs can carry clock comments, and when they do the reader gets the clock
 * each move left behind. chess.js keys comments by the position after the move; a game
 * that repeats a position would overwrite the earlier reading, but the live clock is
 * the useful one at that point and the replay here is in move order anyway.
 */
export function parsePgn(pgn: string, label: string): {
  startFen: string
  moves: PlayableGameMove[]
  chess: Chess
} {
  const chess = new Chess()
  try {
    chess.loadPgn(pgn)
  } catch {
    throw new ChessApiError(422, 'PGN_UNREADABLE', `بازی ${label} قابل خواندن نیست.`)
  }
  const comments = new Map(chess.getComments().map((entry) => [entry.fen, entry.comment]))
  const moves = chess.history({ verbose: true }).map((move) => {
    const remainingMs = readClockMs(comments.get(move.after))
    return {
      san: move.san,
      whiteTimeMs: move.color === 'w' ? remainingMs : null,
      blackTimeMs: move.color === 'b' ? remainingMs : null,
    }
  })
  return {
    startFen: chess.header().FEN || STANDARD_START,
    moves,
    chess,
  }
}

/**
 * How a provider game ended, from its PGN, as the machine tag the row dresses up.
 *
 * chess.com's own `Termination` header spells the ending out (`Hikaru won by
 * resignation`, `Game drawn by repetition`), so it is matched word for word. lichess
 * publishes almost nothing (`Normal`, `Time forfeit`), so the replayed position answers
 * what it can — mate and stalemate off the board, a split `Result` for a draw — and a
 * decisive game left unmarked a resignation: a flag fall writes `Time forfeit`, and the
 * remainder (`cheat`, `desertion`) is rare enough to be worth not inventing a label for.
 */
function deriveTermination(
  chess: Chess,
  tag: string | null,
  decisiveUnmarked: HistoryEntry['termination']
): HistoryEntry['termination'] {
  const trait = (tag ?? '').trim()
  if (trait) {
    if (/resign/i.test(trait)) return 'resignation'
    if (/forfeit|on time|out of time/i.test(trait)) return 'timeout'
    if (/checkmate/i.test(trait)) return 'checkmate'
    if (/stalemate/i.test(trait)) return 'stalemate'
    if (/insufficient material/i.test(trait)) return 'insufficient-material'
    if (/repetition/i.test(trait)) return 'threefold-repetition'
    if (/fifty/i.test(trait)) return 'fifty-move-rule'
    if (/agreement/i.test(trait)) return 'agreed-draw'
    if (/aborted|unterminated/i.test(trait)) return null
  }
  if (chess.isCheckmate()) return 'checkmate'
  if (chess.isStalemate()) return 'stalemate'
  if (String(chess.header().Result ?? '') === '1/2-1/2') return 'draw'
  return decisiveUnmarked
}

/* -------------------------------------------------------------------------- */
/* Our own games                                                               */
/* -------------------------------------------------------------------------- */

/**
 * A game of ours, rebuilt from `game_moves` and the position it started from.
 *
 * There is no PGN to read: `games.pgn` has never held one — `create_game` does not write
 * it and the only candidate writer receives a single-ply fragment, because loading a FEN
 * into chess.js clears the history that `pgn()` would otherwise serialise. The move table
 * is the real record and is read directly.
 *
 * Pairing the players' clocks with the move is not asked for here. `game_moves` stores
 * both, and a viewer that wants a per-move clock can have it, but the column is only
 * meaningful for a game that ended on time and it costs a wider read.
 */
export async function loadSiteGame(roomId: string): Promise<PlayableGame> {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new ChessApiError(503, 'PERSISTENCE_UNAVAILABLE', 'بازی در دسترس نیست.')
  }

  const { data: game, error: gameError } = await admin
    .from('games')
    .select(
      'room_id, created_at, ended_at, status, winner, draw_reason, start_fen, white_player, black_player, time_control_ms, increment_ms'
    )
    .eq('room_id', roomId)
    .maybeSingle()
  if (gameError) {
    throw new ChessApiError(500, 'HISTORY_FAILED', gameError.message)
  }
  if (!game) {
    throw new ChessApiError(404, 'GAME_NOT_FOUND', 'این بازی پیدا نشد.')
  }

  // The clocks come with the moves rather than being a second read. `game_moves` records
  // both per ply, which is the same thing the live board shows beside a move, so a game
  // reopened here reads the way it was played.
  const { data: moves, error: movesError } = await admin
    .from('game_moves')
    .select('san, white_time_ms, black_time_ms')
    .eq('room_id', roomId)
    .order('ply', { ascending: true })

  if (movesError) {
    throw new ChessApiError(500, 'HISTORY_FAILED', movesError.message)
  }

  // Rows with no SAN are the ones the timeout settle writes; they are a move that was
  // never played and are dropped rather than shown as an empty turn.
  const played = ((moves ?? []) as Array<{
    san: string | null
    white_time_ms: number | null
    black_time_ms: number | null
  }>).filter((move): move is { san: string; white_time_ms: number | null; black_time_ms: number | null } =>
    Boolean(move.san)
  )

  const seatName = (seat: unknown) => {
    if (!seat || typeof seat !== 'object') return null
    const value = (seat as { name?: unknown }).name
    return typeof value === 'string' ? value : null
  }

  const white = seatName(game.white_player)
  const black = seatName(game.black_player)
  const result =
    game.winner === 'white' ? '1-0' : game.winner === 'black' ? '0-1' : '1/2-1/2'

  // The position a game started from is not always the opening one: a rematch offered at
  // a position, or a puzzle-like setup, both begin elsewhere. `start_fen` is where the
  // room began, and reading the moves from anywhere else would desynchronise the replay.
  const startFen = game.start_fen || STANDARD_START

  return {
    startFen,
    moves: played.map((move) => ({
      san: move.san,
      whiteTimeMs: move.white_time_ms,
      blackTimeMs: move.black_time_ms,
    })),
    termination: toTermination(String(game.status ?? ''), (game.draw_reason as string | null) ?? null),
    header: {
      event: 'Realtime Chess Arena',
      site: `https://this-site/game/site/${roomId}`,
      date: (game.ended_at ?? game.created_at ?? '').slice(0, 10) || null,
      white,
      black,
      whiteElo: null,
      blackElo: null,
      result,
      timeControl: `${Math.round((game.time_control_ms ?? 0) / 60_000)}+${Math.round(
        (game.increment_ms ?? 0) / 1000
      )}`,
      eco: null,
      opening: null,
      termination: game.status,
    },
    externalUrl: null,
  }
}

/* -------------------------------------------------------------------------- */
/* lichess                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * One game from lichess, read at the moment it is asked for.
 *
 * The path is `/game/export/{id}` and not `/api/game/export/{id}` — the latter answers
 * 404 with a web page, which is a confusing way to learn the shape of the API. The format
 * comes from the Accept header rather than a parameter.
 */
export async function loadLichessGame(gameId: string): Promise<PlayableGame> {
  // The export omits clocks unless asked, and the viewer needs them to show the time
  // beside each move instead of a column of zeros.
  const response = await fetch(
    `https://lichess.org/game/export/${encodeURIComponent(gameId)}?clocks=true`,
    {
      headers: { Accept: 'application/x-chess-pgn', 'User-Agent': lichessUserAgent() },
      cache: 'no-store',
    }
  )
  if (response.status === 404) {
    throw new ChessApiError(404, 'GAME_NOT_FOUND', 'این بازی در lichess پیدا نشد.')
  }
  if (response.status === 429) {
    throw new ChessApiError(
      429,
      'LICHESS_RATE_LIMITED',
      'lichess درخواست‌ها را محدود کرده است. کمی بعد دوباره تلاش کنید.'
    )
  }
  if (!response.ok) {
    throw new ChessApiError(502, 'LICHESS_UNAVAILABLE', 'دریافت بازی از lichess ممکن نشد.')
  }

  const pgn = await response.text()
  const { startFen, moves, chess } = parsePgn(pgn, 'lichess')

  return {
    startFen,
    moves,
    // lichess's header never names a resignation, so the unmarked-decisive case
    // is left to `deriveTermination` and settles on one.
    termination: deriveTermination(chess, headerFromPgn(pgn).termination, 'resignation'),
    header: headerFromPgn(pgn),
    externalUrl: `https://lichess.org/${gameId}`,
  }
}

/* -------------------------------------------------------------------------- */
/* chess.com                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * One game from chess.com, read at the moment it is asked for.
 *
 * chess.com publishes no endpoint for a single game — the smallest unit is a month's
 * archive — so this fetches that month and picks the game out of it. That is why the row's
 * own date is needed: it is what says which month to ask for, and getting it wrong costs
 * a download that returns nothing.
 *
 * The month is then kept for a few minutes in this process, so paging through a history
 * from the same month costs one download rather than one per game. A serverless
 * invocation cannot promise the cache will be there next time, which is why nothing
 * depends on it: every call falls back to fetching.
 */
const MONTH_CACHE_TTL_MS = 5 * 60 * 1000
const MONTH_CACHE_MAX = 8
const monthCache = new Map<string, { at: number; games: Array<Record<string, unknown>> }>()

/** The month a game was played in, as the two path segments chess.com archives use. */
function monthOf(isoDate: string | null, fallback: string | null): string | null {
  const date = isoDate ?? fallback
  if (!date) return null
  const parsed = Date.parse(date)
  if (Number.isNaN(parsed)) return null
  const at = new Date(parsed)
  return `${at.getUTCFullYear()}/${String(at.getUTCMonth() + 1).padStart(2, '0')}`
}

/** chess.com's own game id, which is the last segment of the game's URL. */
function idOf(game: Record<string, unknown>): string | null {
  const url = typeof game.url === 'string' ? game.url : ''
  const id = url.replace(/\/+$/, '').split('/').pop()
  return id && id.length > 0 ? id : null
}

async function fetchChesscomMonth(
  username: string,
  yearMonth: string
): Promise<Array<Record<string, unknown>>> {
  const key = `${username}:${yearMonth}`
  const cached = monthCache.get(key)
  if (cached && Date.now() - cached.at < MONTH_CACHE_TTL_MS) {
    return cached.games
  }

  const response = await fetch(
    `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/${yearMonth}`,
    { headers: { Accept: 'application/json', 'User-Agent': chesscomUserAgent() }, cache: 'no-store' }
  )
  if (response.status === 429) {
    throw new ChessApiError(
      429,
      'CHESSCOM_RATE_LIMITED',
      'chess.com درخواست‌ها را محدود کرده است. کمی بعد دوباره تلاش کنید.'
    )
  }
  if (!response.ok) {
    throw new ChessApiError(502, 'CHESSCOM_UNAVAILABLE', 'دریافت بازی از chess.com ممکن نشد.')
  }

  const payload = (await response.json()) as { games?: Array<Record<string, unknown>> }
  const games = payload.games ?? []

  // A plain cap rather than an LRU: the working set is a reader paging one history, and
  // the oldest entry is the first one that stops being useful.
  if (monthCache.size >= MONTH_CACHE_MAX) {
    const oldest = [...monthCache.entries()].sort((a, b) => a[1].at - b[1].at)[0]
    if (oldest) monthCache.delete(oldest[0])
  }
  monthCache.set(key, { at: Date.now(), games })

  return games
}

export async function loadChesscomGame(params: {
  gameId: string
  username: string
  playedAt: string | null
}): Promise<PlayableGame> {
  const yearMonth = monthOf(params.playedAt, null)
  if (!yearMonth) {
    throw new ChessApiError(
      400,
      'MONTH_UNKNOWN',
      'تاریخ بازی معلوم نیست، پس ماه آن پیدا نشد.'
    )
  }

  const games = await fetchChesscomMonth(params.username, yearMonth)
  const game = games.find((candidate) => idOf(candidate) === params.gameId)

  if (!game) {
    throw new ChessApiError(
      404,
      'GAME_NOT_FOUND',
      'این بازی در آرشیو آن ماه پیدا نشد.'
    )
  }

  const pgn = typeof game.pgn === 'string' ? game.pgn : ''
  const { startFen, moves, chess } = parsePgn(pgn, 'chess.com')

  const header = headerFromPgn(pgn)
  return {
    startFen,
    moves,
    // The header says nothing usable only for a game chess.com wrote without its
    // own Termination tag; chess.com's endings in that case stay unsaid rather
    // than guessed, which is why the decisive fallback is null here.
    termination: deriveTermination(chess, header.termination, null),
    // chess.com's PGN carries the names but not always the ratings, and its own JSON
    // carries both; taking the ratings from there is the difference between a viewer that
    // shows the numbers and one that shows two blanks.
    header: {
      ...header,
      whiteElo: readNumber((game.white as Record<string, unknown> | null)?.rating),
      blackElo: readNumber((game.black as Record<string, unknown> | null)?.rating),
    },
    externalUrl: typeof game.url === 'string' ? game.url : null,
  }
}

/* -------------------------------------------------------------------------- */
/* Dispatch                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Loads a game from whichever board it was played on.
 *
 * The provider routes carry the extra they need and nothing else: lichess and chess.com
 * are both identified by their own game id alone, while a game of ours is found by room id
 * and has to be checked against the reader before it is shown.
 */
export async function loadGame(
  source: HistorySource,
  params: { gameId: string; playedAt?: string | null; username?: string | null }
): Promise<PlayableGame> {
  if (source === 'lichess') return loadLichessGame(params.gameId)
  if (source === 'chesscom') {
    if (!params.username) {
      throw new ChessApiError(400, 'USERNAME_UNKNOWN', 'نام کاربری chess.com معلوم نیست.')
    }
    return loadChesscomGame({
      gameId: params.gameId,
      username: params.username,
      playedAt: params.playedAt ?? null,
    })
  }
  return loadSiteGame(params.gameId)
}

export { STANDARD_START }
export type { HistoryEntry }