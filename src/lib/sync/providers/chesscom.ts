import { randomBytes } from 'node:crypto'
import { ChessApiError } from '@/lib/chess/http'
import { syncContactEmail } from './lichess'
import type {
  GameResult,
  ImportedGame,
  LinkedAccountProfile,
  LinkedRating,
  TimeClass,
} from '../types'

/**
 * chess.com, over its Published Data API.
 *
 * The platform's OAuth is closed to applications that have not been through an approval
 * process, so there is no sign-in to inherit. What it does publish is enough to run a
 * proof: a one-time code placed in the profile's public location field, read back through
 * the same PubAPI call that reads the profile. The code is generated here, checked here,
 * and never stands as a password; the link records that the profile was verified rather
 * than merely named.
 *
 * The games are all public, and reading them is what the API exists for. Nothing here
 * scrapes the website, and every request is a documented PubAPI endpoint.
 */

const CHESSCOM_HOST = 'https://api.chess.com/pub'

/**
 * How this site identifies itself to chess.com.
 *
 * chess.com's terms are explicit that a recognisable user-agent carrying contact
 * information is expected of anything calling the PubAPI, because they rate-limit by
 * caller and need a way to reach whoever is being limited. That address is shared with
 * the lichess client, so one setting changes both.
 */
export function chesscomUserAgent(): string {
  return `chillichess/1.0 (${syncContactEmail()})`
}

/**
 * chess.com user names: lowercase letters, digits and the underscore, at least three and
 * at most twenty-five characters.
 */
const CHESSCOM_USERNAME_PATTERN = /^[a-z0-9_]{3,25}$/

/**
 * The alphabet a verification code is drawn from.
 *
 * Thirty-two characters, so a random byte maps onto it without a modulo bias. The
 * letters that look like digits are left out because the code is read off one screen
 * and typed or pasted into another.
 */
const VERIFICATION_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const VERIFICATION_LENGTH = 6

export function normalizeChesscomUsername(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@/, '')
}

/**
 * A one-time code the reader puts in a public chess.com profile field.
 *
 * The prefix makes it recognisable as ours in a profile, and the six random characters
 * make guessing another reader's challenge impractical while it lasts. The code is not
 * a secret from the reader: it is the thing they copy into their own profile.
 */
export function createChesscomVerificationCode(): string {
  const bytes = randomBytes(VERIFICATION_LENGTH)
  let body = ''
  for (const byte of bytes) {
    body += VERIFICATION_ALPHABET[byte % VERIFICATION_ALPHABET.length]
  }
  return `CC-${body}`
}

/**
 * Whether a public profile field contains the code.
 *
 * Presence rather than equality: chess.com's location field is also a real location,
 * and a reader should be able to append the code to the city already there instead of
 * replacing it. Case is ignored because the profile field is free text.
 */
export function chesscomFieldHasCode(value: string | null | undefined, code: string): boolean {
  if (!value || !code) return false
  return value.toUpperCase().includes(code.toUpperCase())
}

/** Removes the verification code from a field that is stored on the link (the name). */
export function stripChesscomCode(value: string, code: string): string {
  const index = value.toUpperCase().indexOf(code.toUpperCase())
  if (index === -1) return value
  return `${value.slice(0, index)} ${value.slice(index + code.length)}`.replace(/\s+/g, ' ').trim()
}

/** Rejects a name chess.com could never accept, before a request is made. */
export function assertChesscomUsername(raw: string): string {
  const username = normalizeChesscomUsername(raw)
  if (!CHESSCOM_USERNAME_PATTERN.test(username)) {
    throw new ChessApiError(400, 'INVALID_USERNAME', 'نام کاربری chess.com معتبر نیست.')
  }
  return username
}

/**
 * One request, with chess.com's error codes turned into ours.
 *
 * Every call goes through here so the status handling is written once. Their codes each
 * mean something specific — 404 is "no such user", 410 is "will never be here again", 429
 * is "you are asking too fast" — and losing which one was which would turn a username
 * typo and a throttle into the same message for the reader.
 */
async function chesscomGet<T>(path: string): Promise<T> {
  const response = await fetch(`${CHESSCOM_HOST}${path}`, {
    headers: {
      Accept: 'application/json',
      'User-Agent': chesscomUserAgent(),
    },
    cache: 'no-store',
  })

  if (response.status === 404) {
    throw new ChessApiError(404, 'CHESSCOM_USER_NOT_FOUND', 'این کاربر در chess.com پیدا نشد.')
  }
  if (response.status === 410) {
    throw new ChessApiError(410, 'CHESSCOM_USER_GONE', 'حساب در chess.com بسته شده است.')
  }
  if (response.status === 429) {
    throw new ChessApiError(
      429,
      'CHESSCOM_RATE_LIMITED',
      'chess.com درخواست‌ها را محدود کرده است. کمی بعد دوباره تلاش کنید.'
    )
  }
  if (!response.ok) {
    throw new ChessApiError(502, 'CHESSCOM_UNAVAILABLE', 'دسترسی به chess.com ممکن نشد.')
  }

  return (await response.json()) as T
}

/** The last two path segments of an archive URL, which are the year and month. */
function archivePeriod(url: string): { year: string; month: string } {
  const parts = url.replace(/\/+$/, '').split('/')
  return { year: parts[parts.length - 2] ?? '', month: parts[parts.length - 1] ?? '' }
}

/**
 * Reads a public profile.
 *
 * The response carries `player_id`, which is the thing worth keeping: chess.com lets a
 * player change their username, and the id does not change, so it is the only part of a
 * profile that stays true across a rename.
 */
export async function fetchChesscomProfile(username: string): Promise<{
  playerId: string
  profile: LinkedAccountProfile
  location: string | null
}> {
  const payload = await chesscomGet<{
    player_id?: number
    username?: string
    name?: string
    avatar?: string
    url?: string
    country?: string
    location?: string
    title?: string
    joined?: number
    last_online?: number
    followers?: number
    fide?: number
    status?: string
  }>(`/player/${encodeURIComponent(username)}`)

  const resolved = normalizeChesscomUsername(payload.username ?? username)

  return {
    playerId: String(payload.player_id ?? resolved),
    profile: {
      username: resolved,
      displayName: payload.name?.trim() || null,
      avatarUrl: payload.avatar ?? null,
      // Published as the API URL of the country, e.g. .../pub/country/US. The two-letter
      // code is the last segment and is what a reader wants to see; the whole URL is a
      // link that means nothing on this screen.
      country: payload.country?.replace(/\/+$/, '').split('/').pop() ?? null,
      title: payload.title ?? null,
      joinedAt: payload.joined ? new Date(payload.joined * 1000).toISOString() : null,
      lastOnlineAt: payload.last_online ? new Date(payload.last_online * 1000).toISOString() : null,
      followCount: typeof payload.followers === 'number' ? payload.followers : null,
    },
    location: typeof payload.location === 'string' ? payload.location : null,
  }
}

/**
 * The stats key a time class sits under, e.g. `chess_blitz`.
 *
 * chess.com has four and no correspondence ladder at all, so this map has four entries.
 * Its daily games are filed under `classical` — a game with no countdown belongs with the
 * long games, and the number is reported once under one name rather than twice.
 */
const STATS_KEY: Record<'bullet' | 'blitz' | 'rapid' | 'classical', string> = {
  bullet: 'chess_bullet',
  blitz: 'chess_blitz',
  rapid: 'chess_rapid',
  classical: 'chess_daily',
}

interface ChesscomStatsPayload {
  [key: string]: {
    last?: { rating?: number; rd?: number; date?: number }
    best?: { rating?: number; date?: number }
    record?: { win?: number; loss?: number; draw?: number; time_per_move?: number; timeout_percent?: number }
    tournament?: { count?: number; highest_finish?: number }
  }
}

/**
 * Reads the ratings and the record behind them.
 *
 * chess.com files daily games under `chess_daily`, which is the same pool this file's
 * `classical` and `daily` entries both point at — a daily game has no clock to speak of,
 * so it belongs with the long games rather than in a class of its own. Reporting the
 * number once is better than reporting it twice under two names.
 */
export async function fetchChesscomStats(username: string): Promise<{
  ratings: Partial<Record<TimeClass, LinkedRating>>
  totalGames: number | null
}> {
  const payload = await chesscomGet<ChesscomStatsPayload>(
    `/player/${encodeURIComponent(username)}/stats`
  )

  const ratings: Partial<Record<TimeClass, LinkedRating>> = {}
  let totalGames = 0

  for (const timeClass of ['bullet', 'blitz', 'rapid', 'classical'] as const) {
    const stats = payload[STATS_KEY[timeClass]]
    if (!stats) continue

    const rating = stats.last?.rating
    if (typeof rating !== 'number') continue

    const record = stats.record ?? {}
    const win = Number(record.win) || 0
    const loss = Number(record.loss) || 0
    const draw = Number(record.draw) || 0
    totalGames += win + loss + draw

    ratings[timeClass] = {
      rating,
      deviation: typeof stats.last?.rd === 'number' ? stats.last.rd : null,
      games: win + loss + draw,
      record: { win, loss, draw },
    }
  }

  return { ratings, totalGames }
}

/* -------------------------------------------------------------------------- */
/* Games                                                                       */
/* -------------------------------------------------------------------------- */

interface ChesscomGame {
  url?: string
  pgn?: string
  fen?: string
  time_control?: string
  time_class?: string
  rated?: boolean
  rules?: string
  eco?: string
  end_time?: number
  accuracies?: { white?: number; black?: number }
  white?: { username?: string; rating?: number; result?: string; uuid?: string }
  black?: { username?: string; rating?: number; result?: string; uuid?: string }
}

/** chess.com's four time classes, named as it names them. */
const CHESSCOM_TIME_CLASS = new Set(['bullet', 'blitz', 'rapid', 'daily'])

function readTag(pgn: string, tag: string): string | null {
  const value = new RegExp(`\\[${tag}\\s+"([^"]*)"\\]`).exec(pgn)?.[1]?.trim()
  return value ? value : null
}

function readGameResult(pgn: string): string | undefined {
  return readTag(pgn, 'Result') ?? undefined
}

function toOwnerResult(result: string | undefined, ownerIsWhite: boolean): GameResult {
  if (result === '1-0') return ownerIsWhite ? 'win' : 'loss'
  if (result === '0-1') return ownerIsWhite ? 'loss' : 'win'
  if (result === '1/2-1/2') return 'draw'
  return 'unknown'
}

/**
 * The game's id, taken from its own URL.
 *
 * chess.com publishes no separate id field, but every game URL ends in one, and the pair
 * of usernames plus that number is unique forever. Using the last path segment rather
 * than the whole URL keeps the column readable and the upsert key short.
 */
function readGameId(url: string | undefined): string | null {
  if (!url) return null
  const trimmed = url.replace(/\/+$/, '')
  const id = trimmed.split('/').pop()
  return id && id.length > 0 ? id : null
}

/**
 * The number of half-moves either side played, counted from the movetext.
 *
 * The result marker is taken off first: chess.com's PGN ends in `1-0` or `1/2-1/2`, which
 * is one token more than there are moves, and a length one too long is the kind of number
 * nobody notices until it is compared against the move list of the same game.
 */
function countPlies(pgn: string): number | null {
  const movetext = pgn
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\b(1-0|0-1|1\/2-1\/2|\*)\s*$/, '')
  const tokens = movetext
    .split(/\s+/)
    .map((token) => token.replace(/^\d+\.(\.\.)?/, ''))
    .filter((token) => token.length > 0)
  return tokens.length > 0 ? tokens.length : null
}

function toImportedGame(game: ChesscomGame, username: string): ImportedGame | null {
  const id = readGameId(game.url)
  const pgn = game.pgn
  if (!id || !pgn) return null
  // chess.com's archives also carry chess960 and the variants. Nothing downstream can
  // replay them, so they are counted and left.
  if (game.rules && game.rules !== 'chess') return null

  const white = normalizeChesscomUsername(game.white?.username ?? '')
  const black = normalizeChesscomUsername(game.black?.username ?? '')
  const ownerIsWhite = white === username.toLowerCase()
  if (!ownerIsWhite && black !== username.toLowerCase()) return null

  const ownerColor = ownerIsWhite ? 'white' : 'black'
  const opponent = ownerIsWhite ? game.black : game.white

  const timeClass = game.time_class && CHESSCOM_TIME_CLASS.has(game.time_class)
    ? (game.time_class as TimeClass)
    : null

  // The ECO code is a header in the PGN and nowhere else — the `eco` field on the game
  // itself is the *URL* of the opening, whose last segment is the opening's name rather
  // than a code. Both are read out of the PGN, which is the one place both appear.
  const openingTag = readTag(pgn, 'Opening')
  const ecoUrlName = game.eco?.replace(/\/+$/, '').split('/').pop() ?? null

  return {
    externalGameId: id,
    provider: 'chesscom',
    playedAt: game.end_time ? new Date(game.end_time * 1000).toISOString() : null,
    rated: game.rated ?? null,
    timeClass,
    timeControl: game.time_control ?? null,
    result: toOwnerResult(readGameResult(pgn), ownerIsWhite),
    ownerColor,
    opponentUsername: opponent?.username ?? null,
    opponentRating: typeof opponent?.rating === 'number' ? opponent.rating : null,
    ownerRating: ownerIsWhite ? (game.white?.rating ?? null) : (game.black?.rating ?? null),
    opening: openingTag ?? ecoUrlName,
    eco: readTag(pgn, 'ECO'),
    accuracy: ownerIsWhite ? game.accuracies?.white ?? null : game.accuracies?.black ?? null,
    moveCount: countPlies(pgn),
    url: game.url ?? null,
    pgn,
  }
}

/**
 * How many months of chess.com history a finite import may reach back.
 *
 * A month's archive is a few megabytes of PGN, and chess.com's terms ask for serial
 * access with no parallel requests. The cap is what keeps one click from turning into a
 * long read of somebody else's server. The 2000-game backlog asks for ten months, so the
 * cap has to be at least that; an explicit all-history import still reads every archive,
 * one at a time, which is why the UI warns that it can take minutes.
 */
export const MAX_IMPORT_MONTHS = 12

export interface FetchedGames {
  games: ImportedGame[]
  /** Variant games, and any whose PGN was missing, that this cannot replay. */
  skipped: number
  /** The month archives that were actually read, newest first. */
  periods: string[]
}

export async function fetchChesscomGames(params: {
  username: string
  months: number | 'all'
  /** Called after each archive, so a background import can show progress. */
  onProgress?: (read: number, skipped: number) => void
}): Promise<FetchedGames> {
  const months =
    params.months === 'all'
      ? 'all'
      : Math.min(MAX_IMPORT_MONTHS, Math.max(1, Math.floor(params.months)))

  const { archives } = await chesscomGet<{ archives?: string[] }>(
    `/player/${encodeURIComponent(params.username)}/games/archives`
  )
  if (!archives || archives.length === 0) {
    return { games: [], skipped: 0, periods: [] }
  }

  // Newest first, and only the requested number of them. The API lists the archives in
  // ascending order, so the tail is the recent history and the head is childhood. `all`
  // reverses the whole list; those requests are still serial, one month at a time.
  const selected =
    months === 'all' ? [...archives].reverse() : archives.slice(-months).reverse()

  const games: ImportedGame[] = []
  const periods: string[] = []
  let skipped = 0

  // Deliberately one at a time. chess.com's terms are explicit that serial access is
  // unlimited and parallel access is what gets a caller rate-limited or blocked, and a
  // month's archives are ordered oldest-first within themselves for no other reason.
  for (const archiveUrl of selected) {
    const { year, month } = archivePeriod(archiveUrl)
    if (!year || !month) continue

    const payload = await chesscomGet<{ games?: ChesscomGame[] }>(
      `/player/${encodeURIComponent(params.username)}/games/${year}/${month}`
    )
    periods.push(`${year}-${month}`)

    for (const game of payload.games ?? []) {
      const imported = toImportedGame(game, params.username)
      if (imported) {
        games.push(imported)
      } else {
        skipped += 1
      }
    }

    params.onProgress?.(games.length + skipped, skipped)
  }

  return { games, skipped, periods }
}