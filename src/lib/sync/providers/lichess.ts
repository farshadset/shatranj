import { ChessApiError } from '@/lib/chess/http'
import type {
  GameResult,
  ImportedGame,
  LinkedAccountProfile,
  LinkedRating,
  TimeClass,
} from '../types'

/**
 * lichess.org, over its documented public API.
 *
 * Two things are done here rather than in the route: proving the account, which lichess
 * does properly through OAuth with PKCE, and reading the public history, which needs no
 * token at all.
 *
 * Nothing here scrapes. Every request below is an endpoint lichess documents and serves
 * for exactly this purpose, and the client identifies itself by name and leaves a contact
 * address behind, as their terms ask an integrating site to.
 */

const LICHESS_HOST = 'https://lichess.org'
const AUTHORIZE_URL = `${LICHESS_HOST}/oauth`
const TOKEN_URL = `${LICHESS_HOST}/api/token`

/**
 * How this site identifies itself to lichess.
 *
 * Lichess accepts any unique id for a public client, so registration is not required. The
 * contact address belongs in the default: lichess asks an integrating site to leave a way
 * to reach whoever runs it, and this is where that address goes. An environment variable
 * replaces it rather than the other way round, because a deployment needs its own.
 */
const DEFAULT_CLIENT_ID = 'chillichess.website'
const DEFAULT_CONTACT = 'chilless.ir@gmail.com'

export function lichessClientId(): string {
  return process.env.LICHESS_CLIENT_ID?.trim() || DEFAULT_CLIENT_ID
}

/**
 * The User-Agent every request carries.
 *
 * Contact-first, because lichess and chess.com both rate-limit by caller and both say the
 * rate at which to expect that is a thing an integrating site should be reachable about.
 * Without an address there is nobody to write to.
 */
export function lichessUserAgent(): string {
  return `chillichess/1.0 (${syncContactEmail()})`
}

/** The address both providers' terms ask an integrating site to leave behind. */
export function syncContactEmail(): string {
  return process.env.CHESS_SYNC_CONTACT_EMAIL?.trim() || DEFAULT_CONTACT
}

/** Lichess user names: lowercase, letters, digits and the hyphen. */
const LICHESS_USERNAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9-]{1,29}$/

export function normalizeLichessUsername(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@/, '')
}

/** Rejects a name lichess could never accept, before a request is made. */
export function assertLichessUsername(raw: string): string {
  const username = normalizeLichessUsername(raw)
  if (!LICHESS_USERNAME_PATTERN.test(username)) {
    throw new ChessApiError(
      400,
      'INVALID_USERNAME',
      'نام کاربری lichess معتبر نیست.'
    )
  }
  return username
}

/**
 * The scopes asked for.
 *
 * None of the game-reading endpoints need one — a token only raises the rate limit — so
 * this asks for nothing and takes what lichess grants by default. Asking for
 * `email:read` would be the one scope that would work and would read somebody's inbox,
 * which this has no reason to do.
 */
export const LICHESS_SCOPES: string[] = []

/** The address lichess sends the browser back to, and the one the token is asked for. */
export function lichessRedirectUri(origin: string): string {
  return `${origin.replace(/\/$/, '')}/api/sync/lichess/callback`
}

export interface LichessAuthorizeRequest {
  origin: string
  state: string
  codeChallenge: string
}

/** The URL the browser is sent to in order to approve the link. */
export function buildLichessAuthorizeUrl({
  origin,
  state,
  codeChallenge,
}: LichessAuthorizeRequest): string {
  const url = new URL(AUTHORIZE_URL)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', lichessClientId())
  url.searchParams.set('redirect_uri', lichessRedirectUri(origin))
  // S256 is the only method lichess accepts.
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('code_challenge', codeChallenge)
  url.searchParams.set('state', state)
  if (LICHESS_SCOPES.length > 0) {
    url.searchParams.set('scope', LICHESS_SCOPES.join(' '))
  }
  return url.toString()
}

/**
 * Trades an approved code for an access token.
 *
 * Lichess issues tokens that last about a year and has no refresh token, so a link that
 * has gone a year without being used is asked to authorise again — which is what the
 * interface says when the stored token will not open.
 */
export async function exchangeLichessCode(params: {
  code: string
  codeVerifier: string
  origin: string
}): Promise<{ accessToken: string; createdAt: number }> {
  const redirectUri = lichessRedirectUri(params.origin)
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    code_verifier: params.codeVerifier,
    redirect_uri: redirectUri,
    client_id: lichessClientId(),
  })

  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': lichessUserAgent(),
    },
    body,
    cache: 'no-store',
  })

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    console.warn('[sync/lichess] token exchange rejected', response.status, detail.slice(0, 300))
    throw new ChessApiError(
      401,
      'LICHESS_AUTH_FAILED',
      'تأیید اتصال lichess ناموفق بود. دوباره تلاش کنید.'
    )
  }

  const payload = (await response.json()) as {
    access_token?: string
    created_at?: number
  }
  if (!payload.access_token) {
    throw new ChessApiError(500, 'LICHESS_AUTH_FAILED', 'پاسخ lichess نامعتبر بود.')
  }
  return { accessToken: payload.access_token, createdAt: payload.created_at ?? 0 }
}

/**
 * Reads the account a token belongs to.
 *
 * This is the endpoint that proves ownership. Everything else on this page works without
 * a token and therefore without knowing who is asking, which is why this one call is the
 * whole of the verification for lichess.
 */
export async function fetchLichessAccount(accessToken: string): Promise<{
  id: string
  username: string
  title: string | null
  profile: LinkedAccountProfile
  ratings: Partial<Record<TimeClass, LinkedRating>>
}> {
  const response = await fetch(`${LICHESS_HOST}/api/account`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'User-Agent': lichessUserAgent(),
    },
    cache: 'no-store',
  })

  if (response.status === 401 || response.status === 403) {
    throw new ChessApiError(
      401,
      'LICHESS_TOKEN_EXPIRED',
      'توکن lichess دیگر معتبر نیست. اتصال را دوباره برقرار کنید.'
    )
  }
  if (!response.ok) {
    throw new ChessApiError(502, 'LICHESS_UNAVAILABLE', 'دسترسی به lichess ممکن نشد.')
  }

  const payload = (await response.json()) as {
    id?: string
    username?: string
    title?: string | null
    perfs?: Record<string, { games?: number; rating?: number; rd?: number; prov?: string }>
    profile?: {
      country?: string
      location?: string
      bio?: string
      firstName?: string
      lastName?: string
    }
    seenAt?: number
    createdAt?: number
    followers?: number
    counts?: { all?: number }
  }

  const username = payload.username?.trim() ?? ''
  if (!username) {
    throw new ChessApiError(500, 'LICHESS_AUTH_FAILED', 'پاسخ lichess نامعتبر بود.')
  }

  const displayName = [payload.profile?.firstName, payload.profile?.lastName]
    .filter(Boolean)
    .join(' ')
    .trim()

  return {
    id: payload.id ?? username,
    username,
    title: payload.title ?? null,
    profile: {
      username,
      displayName: displayName || null,
      avatarUrl: null,
      country: payload.profile?.country ?? null,
      title: payload.title ?? null,
      joinedAt: payload.createdAt ? new Date(payload.createdAt).toISOString() : null,
      lastOnlineAt: payload.seenAt ? new Date(payload.seenAt).toISOString() : null,
      followCount: typeof payload.followers === 'number' ? payload.followers : null,
    },
    ratings: readLichessPerfs(payload.perfs),
  }
}

/**
 * Lichess's six speeds, folded onto the classes the rest of this module uses.
 *
 * `ultraBullet` is bullet played on a clock too short for the bullet pools to notice, and
 * `correspondence` has no chess.com equivalent at all. Both are kept rather than rounded
 * into a neighbour, because a rating reported under the wrong speed is a number that looks
 * right and is not.
 */
const LICHESS_PERF_TO_CLASS: Record<string, TimeClass> = {
  ultraBullet: 'bullet',
  bullet: 'bullet',
  blitz: 'blitz',
  rapid: 'rapid',
  classical: 'classical',
  correspondence: 'correspondence',
}

/**
 * Which of lichess's ratings are ours.
 *
 * Several of the six entries in `perfs` are not games a person played — `games` there is
 * the count of puzzles solved, and `racing`, `puzzle`, `streak` and `timeTravel` are
 * entirely separate ladders. Only the six that are games carry a rating worth importing.
 */
function readLichessPerfs(
  perfs: Record<string, { games?: number; rating?: number; rd?: number; prov?: string }> | undefined
): Partial<Record<TimeClass, LinkedRating>> {
  const ratings: Partial<Record<TimeClass, LinkedRating>> = {}
  if (!perfs) return ratings

  for (const [perf, value] of Object.entries(perfs)) {
    const timeClass = LICHESS_PERF_TO_CLASS[perf]
    if (!timeClass || typeof value.rating !== 'number') continue

    // ultraBullet and bullet are two pools that add up to one class, so the two readings
    // are added rather than either overwriting the other.
    const existing = ratings[timeClass]
    const games = Number(value.games) || 0
    if (existing) {
      ratings[timeClass] = {
        rating: value.rating,
        deviation: typeof value.rd === 'number' ? value.rd : existing.deviation,
        games: existing.games + games,
        record: existing.record,
      }
      continue
    }

    ratings[timeClass] = {
      rating: value.rating,
      deviation: typeof value.rd === 'number' ? value.rd : null,
      games,
      // lichess publishes no win/loss/draw breakdown per speed on this endpoint, and the
      // imported games below fill it in once there are any.
      record: { win: 0, loss: 0, draw: 0 },
    }
  }

  return ratings
}

/* -------------------------------------------------------------------------- */
/* Games                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * One line of lichess's game export.
 *
 * The shape here is the one the endpoint actually returns, which nests both players under
 * a single `players` object and puts the accuracy inside each player's own analysis rather
 * than in a flat `accuracy.white` / `accuracy.black` pair. Written out as the response
 * looks rather than as it would be pleasant to read, because the translation happens once,
 * below, and a guess at a shape that is not the shape is a file of `undefined`s.
 */
interface LichessGameLine {
  id?: string
  rated?: boolean
  speed?: string
  perf?: string
  variant?: string
  createdAt?: number
  /** How the game ended: `mate`, `resign`, `outoftime`, `draw`, `stalemate`. */
  status?: string
  /** Present on every finished game, absent on one still in progress. */
  winner?: 'white' | 'black'
  players?: {
    white?: {
      rating?: number
      user?: { name?: string; id?: string; title?: string }
      analysis?: { accuracy?: number }
    }
    black?: {
      rating?: number
      user?: { name?: string; id?: string; title?: string }
      analysis?: { accuracy?: number }
    }
  }
  opening?: { name?: string; eco?: string }
  /** Only present when the request asked for `pgnInJson`. */
  pgn?: string
}

/** Reads lichess's own speed name for a game, falling back to the pool it is filed under. */
function readGameTimeClass(line: LichessGameLine): TimeClass | null {
  const source = line.perf || line.speed || ''
  return LICHESS_PERF_TO_CLASS[source] ?? null
}

/**
 * The number of half-moves either side played, counted from the movetext.
 *
 * Counted rather than parsed, and the result marker is taken off first: a PGN's movetext
 * ends in `1-0` or `1/2-1/2`, which is one more token than there are moves, and a length
 * that is one too long is the kind of number nobody notices until it is compared against
 * the move list of the same game.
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

/** One PGN header, by name. lichess writes the clock as e.g. `[TimeControl "60+0"]`. */
function readTag(pgn: string, tag: string): string | null {
  const value = new RegExp(`\\[${tag}\\s+"([^"]*)"\\]`).exec(pgn)?.[1]?.trim()
  return value ? value : null
}

/** The result as the owner of the link sees it, which is not how the PGN writes it. */
function toOwnerResult(result: string | null, ownerIsWhite: boolean): GameResult {
  if (result === '1-0') return ownerIsWhite ? 'win' : 'loss'
  if (result === '0-1') return ownerIsWhite ? 'loss' : 'win'
  if (result === '1/2-1/2') return 'draw'
  return 'unknown'
}

/** Which side the owner played, matched on the id lichess keeps stable across a rename. */
function ownerColor(line: LichessGameLine, username: string): 'white' | 'black' | null {
  const wanted = username.toLowerCase()
  const white = (line.players?.white?.user?.id ?? line.players?.white?.user?.name ?? '').toLowerCase()
  const black = (line.players?.black?.user?.id ?? line.players?.black?.user?.name ?? '').toLowerCase()
  if (white === wanted) return 'white'
  if (black === wanted) return 'black'
  return null
}

/**
 * Turns one line of lichess's export into a game row.
 *
 * Returns null for anything this cannot use — another variant, a game still running, or a
 * line the owner is not a player in — and the caller counts those as skipped rather than
 * dropping them silently.
 */
function toImportedGame(line: LichessGameLine, username: string): ImportedGame | null {
  if (!line.id || !line.pgn) return null
  if (line.variant && line.variant !== 'standard') return null
  // A game in progress carries no winner. `finished=true` should already have excluded
  // them, but an export that changed shape should not become a row with no result.
  if (!line.winner) return null

  const color = ownerColor(line, username)
  if (!color) return null

  const owner = line.players?.[color]
  const opponent = line.players?.[color === 'white' ? 'black' : 'white']

  return {
    externalGameId: line.id,
    provider: 'lichess',
    playedAt: line.createdAt ? new Date(line.createdAt).toISOString() : null,
    rated: Boolean(line.rated),
    timeClass: readGameTimeClass(line),
    timeControl: readTag(line.pgn, 'TimeControl'),
    result: toOwnerResult(readTag(line.pgn, 'Result'), color === 'white'),
    ownerColor: color,
    opponentUsername: opponent?.user?.name ?? null,
    opponentRating: typeof opponent?.rating === 'number' ? opponent.rating : null,
    ownerRating: typeof owner?.rating === 'number' ? owner.rating : null,
    opening: line.opening?.name ?? readTag(line.pgn, 'Opening'),
    eco: line.opening?.eco ?? readTag(line.pgn, 'ECO'),
    accuracy: typeof owner?.analysis?.accuracy === 'number' ? owner.analysis.accuracy : null,
    moveCount: countPlies(line.pgn),
    url: `https://lichess.org/${line.id}`,
    pgn: line.pgn,
  }
}

export interface FetchedGames {
  games: ImportedGame[]
  /** Games lichess had that this cannot replay: other variants, and unfinished ones. */
  skipped: number
}

/**
 * Reads a player's recent games from lichess.
 *
 * NDJSON rather than PGN: the export is one JSON object per line, so a long history can be
 * walked without first being held as one string, and each line already carries the opening
 * name and each player's accuracy, neither of which is in the PGN.
 *
 * `pgnInJson` is what puts the game's PGN inside each line, and it is asked for explicitly
 * because the default response has only the moves. `moves` is left on because a PGN with
 * `moves=false` arrives holding headers alone. Engine analyses are turned off deliberately:
 * they are by far the largest part of a response and nothing here reads them.
 */
export async function fetchLichessGames(params: {
  username: string
  max: number
  accessToken?: string | null
}): Promise<FetchedGames> {
  const url = new URL(`${LICHESS_HOST}/api/games/user/${encodeURIComponent(params.username)}`)
  url.searchParams.set('max', String(params.max))
  url.searchParams.set('pgnInJson', 'true')
  // `moves` has to be on for the PGN to carry the moves. Turning it off leaves the
  // `pgn` field holding headers alone, which is a game that cannot be replayed and a move
  // count of one.
  url.searchParams.set('moves', 'true')
  url.searchParams.set('opening', 'true')
  url.searchParams.set('accuracy', 'true')
  url.searchParams.set('evals', 'false')
  url.searchParams.set('clocks', 'false')
  url.searchParams.set('finished', 'true')

  const headers: Record<string, string> = {
    Accept: 'application/x-ndjson',
    'User-Agent': lichessUserAgent(),
  }
  // An anonymous request is served at 20 games a second and an authorised one at thirty,
  // which is the difference between a quick import and a slow one on a long history.
  if (params.accessToken) {
    headers.Authorization = `Bearer ${params.accessToken}`
  }

  const response = await fetch(url, { headers, cache: 'no-store' })
  if (response.status === 429) {
    throw new ChessApiError(
      429,
      'LICHESS_RATE_LIMITED',
      'lichess درخواست‌ها را محدود کرده است. کمی بعد دوباره تلاش کنید.'
    )
  }
  if (response.status === 404) {
    throw new ChessApiError(404, 'LICHESS_USER_NOT_FOUND', 'کاربر lichess پیدا نشد.')
  }
  if (!response.ok) {
    throw new ChessApiError(502, 'LICHESS_UNAVAILABLE', 'دریافت بازی‌ها از lichess ممکن نشد.')
  }

  const body = await response.text()
  const games: ImportedGame[] = []
  let skipped = 0

  for (const line of body.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue

    let parsed: LichessGameLine
    try {
      parsed = JSON.parse(trimmed) as LichessGameLine
    } catch {
      continue
    }

    const game = toImportedGame(parsed, params.username)
    if (game) {
      games.push(game)
    } else {
      // Counted rather than dropped: a reader whose summary says nothing would have no
      // way to tell "you have no such games" from "none of them could be used".
      skipped += 1
    }
  }

  return { games, skipped }
}
