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
 * A public opponent profile, read without the owner's token.
 *
 * The account endpoint above is for the profile a reader has proved they own. This one is
 * for the name across the board from them, so it must work with no authorization at all;
 * lichess serves it for exactly that reason, and it is also the endpoint its own site
 * reads when it opens one of these cards.
 */
export async function fetchLichessPublicProfile(rawUsername: string): Promise<{
  id: string
  profile: LinkedAccountProfile
  ratings: Partial<Record<TimeClass, LinkedRating>>
  totalGames: number | null
  profileUrl: string
}> {
  const username = assertLichessUsername(rawUsername)
  const response = await fetch(`${LICHESS_HOST}/api/user/${encodeURIComponent(username)}`, {
    headers: {
      Accept: 'application/json',
      'User-Agent': lichessUserAgent(),
    },
    cache: 'no-store',
  })

  if (response.status === 404) {
    throw new ChessApiError(404, 'LICHESS_USER_NOT_FOUND', 'کاربر lichess پیدا نشد.')
  }
  if (response.status === 429) {
    throw new ChessApiError(
      429,
      'LICHESS_RATE_LIMITED',
      'lichess درخواست‌ها را محدود کرده است. کمی بعد دوباره تلاش کنید.'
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
      bio?: string
      realName?: string
      firstName?: string
      lastName?: string
    }
    createdAt?: number
    seenAt?: number
    url?: string
    count?: { all?: number }
  }

  const displayName =
    payload.profile?.realName?.trim() ||
    [payload.profile?.firstName, payload.profile?.lastName].filter(Boolean).join(' ').trim()
  const resolved = payload.username?.trim() || payload.id || username

  return {
    id: payload.id ?? resolved,
    profile: {
      username: resolved,
      displayName: displayName || null,
      avatarUrl: null,
      country: payload.profile?.country ?? null,
      title: payload.title ?? null,
      joinedAt: payload.createdAt ? new Date(payload.createdAt).toISOString() : null,
      lastOnlineAt: payload.seenAt ? new Date(payload.seenAt).toISOString() : null,
      followCount: null,
    },
    ratings: readLichessPerfs(payload.perfs),
    totalGames: typeof payload.count?.all === 'number' ? payload.count.all : null,
    profileUrl: payload.url ?? `${LICHESS_HOST}/@/${encodeURIComponent(resolved)}`,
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
  /** The clock the game was played on; absent for correspondence games. */
  clock?: { initial?: number; increment?: number; totalTime?: number }
}

/** Reads lichess's own speed name for a game, falling back to the pool it is filed under. */
function readGameTimeClass(line: LichessGameLine): TimeClass | null {
  const source = line.perf || line.speed || ''
  return LICHESS_PERF_TO_CLASS[source] ?? null
}

/** The result as the owner of the link sees it, which is not how lichess writes it. */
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
  if (!line.id) return null
  if (line.variant && line.variant !== 'standard') return null
  // A draw has no winner: lichess leaves the field out instead of naming one. `status`
  // separates a completed draw from an aborted game, which has no result and is left out.
  const result =
    line.winner === 'white'
      ? '1-0'
      : line.winner === 'black'
        ? '0-1'
        : line.status === 'draw' || line.status === 'stalemate'
          ? '1/2-1/2'
          : null
  if (!result) return null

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
    timeControl: line.clock
      ? `${Number(line.clock.initial) || 0}+${Number(line.clock.increment) || 0}`
      : null,
    result: toOwnerResult(result, color === 'white'),
    ownerColor: color,
    opponentUsername: opponent?.user?.name ?? null,
    opponentRating: typeof opponent?.rating === 'number' ? opponent.rating : null,
    ownerRating: typeof owner?.rating === 'number' ? owner.rating : null,
    opening: line.opening?.name ?? null,
    eco: line.opening?.eco ?? null,
    accuracy: typeof owner?.analysis?.accuracy === 'number' ? owner.analysis.accuracy : null,
    // The metadata export carries no moves, and the count is not worth another request:
    // the viewer fetches the game itself when someone opens it.
    moveCount: null,
    url: `https://lichess.org/${line.id}`,
    pgn: null,
  }
}

export interface FetchedGames {
  games: ImportedGame[]
  /** Games lichess had that this cannot replay: other variants, and unfinished ones. */
  skipped: number
}

/**
 * Reads a player's games from lichess, as metadata.
 *
 * NDJSON rather than PGN: the export is one JSON object per line, so a long history can be
 * walked without first being held as one string, and each line carries the opening name
 * and each player's accuracy, neither of which is in the PGN. `max: 'all'` omits the
 * limit, which is lichess's own documented way to ask for the whole history.
 *
 * The moves are deliberately not asked for (`moves=false`, no `pgnInJson`). Nothing stores
 * them — the game viewer fetches the one game it opens — so carrying every game's movetext
 * only made the whole history several times larger and slower to stream. Engine analyses
 * are turned off for the same reason.
 */
export async function fetchLichessGames(params: {
  username: string
  max: number | 'all'
  accessToken?: string | null
  /** Called as the stream is read, so a background import can show progress. */
  onProgress?: (read: number, skipped: number) => void
}): Promise<FetchedGames> {
  const url = new URL(`${LICHESS_HOST}/api/games/user/${encodeURIComponent(params.username)}`)
  // Lichess documents an empty `max` as "download all games", so `all` is the absence of
  // the parameter rather than a very large number.
  if (params.max !== 'all') {
    url.searchParams.set('max', String(params.max))
  }
  // The movetext is the bulk of the response and the import keeps none of it.
  url.searchParams.set('moves', 'false')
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

  const games: ImportedGame[] = []
  let skipped = 0
  let read = 0
  let reported = 0

  const consume = (line: string) => {
    const trimmed = line.trim()
    if (!trimmed) return

    let parsed: LichessGameLine
    try {
      parsed = JSON.parse(trimmed) as LichessGameLine
    } catch {
      return
    }

    const game = toImportedGame(parsed, params.username)
    if (game) {
      games.push(game)
    } else {
      // Counted rather than dropped: a reader whose summary says nothing would have no
      // way to tell "you have no such games" from "none of them could be used".
      skipped += 1
    }
    read += 1

    // The background card polls these counters, and a long history is tens of thousands
    // of lines: reporting each one would be thousands of database round trips.
    if (params.onProgress && read - reported >= 200) {
      reported = read
      params.onProgress(read, skipped)
    }
  }

  // Streamed rather than held as one string: an all-history export of a busy account is
  // tens of megabytes, and the first game is usable long before the last one arrives.
  if (!response.body) {
    for (const line of (await response.text()).split('\n')) consume(line)
  } else {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline !== -1) {
        consume(buffer.slice(0, newline))
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
      }
    }
    buffer += decoder.decode()
    if (buffer) consume(buffer)
  }

  params.onProgress?.(read, skipped)
  return { games, skipped }
}
