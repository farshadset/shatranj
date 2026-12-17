import { Chess, type Square } from 'chess.js'

import { ChessApiError } from './api-error'
import { getClientId } from '@/lib/client-identity'
import { reportClientEvent } from '@/lib/telemetry/client'
import {
  evaluationInWhiteFrame,
  type EngineOpinion,
} from '@/lib/chess/analysis/engine-opinion'
import { applyFreeMove, type FreeMove } from '@/lib/chess/free-moves'
import {
  classifyByExpectedPoints,
  expectedWinChance,
} from '@/lib/chess/anti-cheat/classes'
import {
  readCachedBrowserAnswer,
  writeCachedBrowserAnswer,
} from '@/lib/chess/analysis/browser-answer-cache'
import { isCorrespondenceTimeControlMs } from './time-control'
import { LobbyGame, RoomSession, RoomSnapshot } from './types'
import type { GameAnalysis } from './analysis/types'
import type { PlayableGame } from '@/lib/history/game-loader'
import type { MyPuzzleDraft } from '@/lib/chess/my-puzzles'
import type { HistorySource } from '@/lib/history/types'

export { getClientId } from '@/lib/client-identity'

interface ApiErrorPayload {
  error?: {
    code?: string
    message?: string
    details?: Record<string, unknown>
  }
}

interface SessionResponse {
  snapshot: RoomSnapshot
  session: RoomSession
}

interface SnapshotResponse {
  snapshot: RoomSnapshot
}

const API_BASE_URL = (process.env.NEXT_PUBLIC_CHESS_API_BASE_URL ?? '').trim().replace(/\/$/, '')
const GUEST_NAME_STORAGE_KEY = 'realtime-chess-guest-name'

/**
 * A short, human-readable code shown to opponents ("Guest-K7F2Q9"). Unlike a
 * per-mount random number this is generated once and persisted, so a guest keeps
 * one identity across reloads, tabs and retries instead of appearing as a
 * different person each time.
 */
export function getGuestName(): string {
  if (typeof window === 'undefined') {
    return ''
  }
  try {
    const existing = window.localStorage.getItem(GUEST_NAME_STORAGE_KEY)?.trim() ?? ''
    if (existing.length >= 2) {
      return existing
    }
  } catch {
    // Private browsing can reject writes; fall through to an ephemeral name.
  }

  // Use pure ASCII, no Persian or RTL glyphs, so the username always renders LTR.
  // I and O are dropped along with 0 and 1 so nobody has to guess which one was
  // meant when reading a code off a screen.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const name = `Guest-${randomCode(alphabet, 6)}`
  try {
    window.localStorage.setItem(GUEST_NAME_STORAGE_KEY, name)
  } catch {
    // Keep the ephemeral name for this session.
  }
  return name
}

/**
 * Picks `length` characters out of `alphabet`.
 *
 * This uses the Web Crypto generator rather than Math.random because a guest name
 * is an identity, not decoration: Math.random is seeded per renderer process, so
 * two tabs or windows opened from the same browser produced the identical code and
 * two different people showed up as the same guest. The modulo bias is irrelevant
 * at this length but is rejected anyway so the alphabet stays uniform.
 */
function randomCode(alphabet: string, length: number): string {
  const limit = 256 - (256 % alphabet.length)
  let code = ''
  while (code.length < length) {
    const bytes = new Uint8Array(length)
    window.crypto.getRandomValues(bytes)
    for (const byte of bytes) {
      // Rejecting the tail of the byte range is what keeps the draw uniform.
      if (byte >= limit) continue
      code += alphabet[byte % alphabet.length]
      if (code.length === length) break
    }
  }
  return code
}

function getEffectiveApiBaseUrl(): string {
  if (!API_BASE_URL) {
    return ''
  }

  if (typeof window !== 'undefined') {
    try {
      const parsed = new URL(API_BASE_URL)
      // اگر localhost هست، از مسیر نسبی Next.js استفاده کن
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return ''
      }
      // اگر اسم دامنه "مثالی/آموزشی" هست (مثل your-domain.ir یا example.com)،
      // احتمالاً در محیط dev محلی هستیم. از مسیر نسبی استفاده کن.
      if (
        parsed.hostname.includes('your-domain') ||
        parsed.hostname.includes('example.com') ||
        parsed.hostname === 'example.com'
      ) {
        return ''
      }
    } catch {
      return ''
    }
  }

  return API_BASE_URL
}

function apiUrl(path: string): string {
  if (!path.startsWith('/')) {
    throw new Error('API path must start with "/".')
  }
  const baseUrl = getEffectiveApiBaseUrl()
  return `${baseUrl}${path}`
}

/**
 * Room tokens authorise reading a snapshot, so they are sent as a header rather
 * than a query parameter. Query strings end up in access logs and history.
 */
function tokenHeader(token: string): Record<string, string> {
  return { 'x-room-token': token }
}

async function parseApiResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json()) as T & ApiErrorPayload
  if (!response.ok) {
    const error = new ChessApiError(
      response.status,
      payload.error?.code ?? 'REQUEST_FAILED',
      payload.error?.message ?? 'Request failed.',
      payload.error?.details ? { details: payload.error.details } : undefined
    )
    // Some rejections still changed game state (a recorded timeout on an
    // otherwise-rejected move). Keeping the snapshot lets the caller adopt it.
    const snapshot = (payload as { snapshot?: RoomSnapshot }).snapshot
    if (snapshot) {
      error.snapshot = snapshot
    }
    throw error
  }
  return payload
}

/**
 * Builds the identity stored on a game seat.
 *
 * It serves two purposes at once: the matchmaking query compares it to decide
 * whether a room is the caller's own, and the rating function parses the prefix
 * to decide whether to update a profile or a guest row.
 *
 *   "u:<rating_key>"  a signed-in player, keyed by their permanent rating key so
 *                     renaming the account keeps its history
 *   "g:<client id>"   a guest, keyed by this browser
 */
export function buildPlayerIdentity(ratingKey?: string | null): string {
  const key = ratingKey?.trim()
  return key ? `u:${key}` : `g:${getClientId()}`
}

/** The bare guest id, without the "g:" prefix the database stores. */
export function getGuestClientId(): string {
  return getClientId()
}

export async function createRoom(input: {
  name: string
  timeControlMinutes: number
  incrementSeconds: number
  quickMatch?: boolean
  excludeRoomId?: string
  /**
   * A waiting room this client created and is now giving up, so that switching to the
   * bot does not leave the abandoned search behind in the queue where the same
   * player could be matched into it later.
   */
  abandonRoomId?: string
  ratingKey?: string | null
  /**
   * Seats the Maia bot instead of a human. The game is unrated and the bot is
   * labelled on the board, so it is a practice opponent rather than a rival.
   */
  botLevelId?: string
  /**
   * Publishes this waiting game to the public lobby, where any visitor may take the
   * second seat. Not the quick-match queue: those are two different ways of finding
   * an opponent, and a lobby game is chosen by a person rather than claimed by a
   * matcher.
   */
  lobbyOpen?: boolean
  /**
   * Publishes this waiting game to the correspondence lobby instead, where it waits for
   * an opponent for days rather than minutes and is listed on its own.
   *
   * Only meaningful with `lobbyOpen`: a private room is waiting for whoever follows the
   * link, which can take any amount of time and so needs no deadline of its own.
   */
  correspondence?: boolean
}): Promise<SessionResponse> {
  const clientId = buildPlayerIdentity(input.ratingKey)
  const response = await fetch(apiUrl('/api/chess/rooms'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-browser-id': getClientId() },
    body: JSON.stringify({
      ...input,
      ratingKey: undefined,
      clientId,
    }),
  })
  return parseApiResponse<SessionResponse>(response)
}

/**
 * The waiting games open to anybody, newest first.
 *
 * `cache: 'no-store'` because the list is read to decide what can be clicked, and a
 * cached answer would offer seats that have since been taken. A failure is reported
 * as an empty list rather than thrown: an unreachable lobby is an empty lobby, and
 * the player can still start a game from the other tab.
 *
 * Sends this browser's client id so the server can mark the caller's own games, the
 * same identity the create and join calls already send. It is a header rather than a
 * query parameter for the same reason the room token is: it is not something that
 * belongs in a shared link or an access log.
 */
export async function fetchLobbyGames(
  ratingKey?: string | null,
  correspondence = false,
): Promise<LobbyGame[]> {
  const clientId = buildPlayerIdentity(ratingKey)
  const response = await fetch(
    apiUrl(`/api/chess/rooms/lobby${correspondence ? '?correspondence=1' : ''}`),
    {
      method: 'GET',
      cache: 'no-store',
      headers: { 'x-chess-client-id': clientId },
    }
  )
  const payload = await parseApiResponse<{ games?: LobbyGame[] }>(response)
  return payload.games ?? []
}

/**
 * Takes this player's own waiting game back out of the lobby.
 *
 * Answers whether the row actually went, not whether the request was accepted: the row
 * can already be gone because somebody sat down in it, which is the outcome the caller
 * wanted either way.
 *
 * Identity is the same header the list is read with, because it is the same question —
 * whose row is this — and the server settles it rather than the caller claiming it.
 */
export async function cancelLobbyRoom(input: {
  roomId: string
  ratingKey?: string | null
}): Promise<{ released: boolean }> {
  const clientId = buildPlayerIdentity(input.ratingKey)
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/cancel`), {
    method: 'POST',
    headers: { 'x-chess-client-id': clientId },
  })
  return parseApiResponse<{ released: boolean }>(response)
}

export async function joinRoom(input: {
  roomId: string
  name: string
  ratingKey?: string | null
}): Promise<SessionResponse> {
  const clientId = buildPlayerIdentity(input.ratingKey)
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/join`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-browser-id': getClientId() },
    body: JSON.stringify({
      name: input.name,
      clientId,
    }),
  })
  return parseApiResponse<SessionResponse>(response)
}

/**
 * What a private invite link leads to now.
 *
 * `host-elsewhere` means the link is spent and `hostRoomId` is where the host
 * is playing now; the page offers to watch that room read-only.
 */
export interface RoomInvite {
  state: 'open' | 'host-elsewhere' | 'gone'
  hostRoomId: string | null
}

export async function fetchRoomInvite(roomId: string): Promise<RoomInvite> {
  const response = await fetch(apiUrl(`/api/chess/invite/${roomId}`), {
    method: 'GET',
    cache: 'no-store',
  })
  return parseApiResponse<RoomInvite>(response)
}

/**
 * Takes the read-only seat behind an invite link.
 *
 * The answer is stored like any other seat, so the room page opens it with the
 * same bootstrap. The seat has no colour: the room shows the board, refuses
 * every action and hides the players' chat.
 */
export async function watchRoomInvite(roomId: string): Promise<{
  roomId: string
  session: RoomSession
}> {
  const response = await fetch(apiUrl(`/api/chess/invite/${roomId}/watch`), {
    method: 'POST',
  })
  return parseApiResponse(response)
}

export async function fetchRoom(
  roomId: string,
  token = '',
  signal?: AbortSignal
): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${roomId}`), {
    method: 'GET',
    cache: 'no-store',
    headers: token ? tokenHeader(token) : undefined,
    signal,
  })
  return parseApiResponse<SnapshotResponse>(response)
}

export interface RatingSummary {
  rating: number
  gamesPlayed: number
  /**
   * True when this player's last game sat measurably above their own usual level.
   *
   * Public, because the opponent's rating is public in the room. This is a display
   * signal and not an accusation: it says a game is under review, and it appears whether
   * or not a warning was ever issued.
   */
  flagged?: boolean
  /**
   * How far the last game sat from this player's own historical average, in their own
   * standard deviations.
   *
   * Null means unjudged rather than clear: a player with too little history to compare
   * against produces no number, and the mark must not appear for them. Kept distinct from
   * zero for that reason, since zero would read as an exact, unremarkable measurement.
   */
  deviation?: number | null
  /**
   * How many warnings have been issued.
   *
   * Still read, and still needed by the warning banner, which is a separate thing from
   * the rating mark: warnings are what the decision path issues, and they stay switched
   * off while the detector is disarmed.
   */
  warningsIssued?: number
  /**
   * The temporary review mark, when one is running: an hour the first time, longer
   * with each repetition. Null once it expires.
   */
  suspicion?: {
    /** How many times the mark has been renewed; higher means a longer window. */
    marks: number
    /** ISO timestamp the mark expires. */
    until: string
  } | null
}

/** Both seats' ratings and this browser's result, for the online room UI. */
export async function fetchRoomRatings(roomId: string): Promise<{
  white: RatingSummary | null
  black: RatingSummary | null
}> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${roomId}/ratings`), {
    method: 'GET',
    cache: 'no-store',
  })
  return parseApiResponse(response)
}

export interface GameAnalysisResponse {
  analysis: GameAnalysis
  /** Whether the server already held the review, so this was a cache hit. */
  cached: boolean
  /** The depth the review actually ran at, after the server's own budget check. */
  depth?: number
}

/**
 * The move-by-move review of a finished game.
 *
 * Takes the token because the review is the room's, not the public's: it names both
 * players and scores how well each of them moved, and the room id is in every URL
 * that room has appeared in. Sent as a header for the same reason the snapshot is.
 */
export async function fetchGameAnalysis(input: {
  roomId: string
  token: string
  /** The depth the review should run at, as the reader chose in the settings. */
  depth?: number
  /**
   * The id of the click that asked for this review. The page already spent the quota
   * under this id, so the route's own charge is the same use rather than a second one.
   */
  eventId?: string
  /** Aborts the wait when the reader cancels the review. */
  signal?: AbortSignal
}): Promise<GameAnalysisResponse> {
  const query = new URLSearchParams({ clientId: getClientId() })
  if (input.depth) query.set('depth', String(input.depth))
  if (input.eventId) query.set('eventId', input.eventId)
  const response = await fetch(
    apiUrl(`/api/chess/rooms/${input.roomId}/analysis?${query.toString()}`),
    {
      method: 'GET',
      cache: 'no-store',
      headers: input.token ? tokenHeader(input.token) : undefined,
      signal: input.signal,
    }
  )
  return parseApiResponse<GameAnalysisResponse>(response)
}

/**
 * The move-by-move review of a finished game that is not one of ours.
 *
 * Same question as `fetchGameAnalysis`, keyed on the game instead of the room: the
 * loader fetched it once through the reader's own link, and the same ownership rules
 * protect the review the engine builds from it.
 */
export async function fetchGameHistoryAnalysis(input: {
  source: 'site' | 'lichess' | 'chesscom'
  gameId: string
  playedAt?: string | null
  owner: { username: string; kind: 'account' | 'guest' }
  /** The depth the review should run at, as the reader chose in the settings. */
  depth?: number
  /**
   * The id of the click that asked for this review. The page already spent the quota
   * under this id, so the route's own charge is the same use rather than a second one.
   */
  eventId?: string
  /** Aborts the wait when the reader cancels the review. */
  signal?: AbortSignal
}): Promise<GameAnalysisResponse> {
  const query = new URLSearchParams({
    owner: input.owner.username,
    ownerKind: input.owner.kind,
    clientId: getClientId(),
    source: input.source,
    id: input.gameId,
  })
  if (input.playedAt) query.set('playedAt', input.playedAt)
  if (input.depth) query.set('depth', String(input.depth))
  if (input.eventId) query.set('eventId', input.eventId)
  const response = await fetch(apiUrl(`/api/history/analysis?${query.toString()}`), {
    method: 'GET',
    cache: 'no-store',
    signal: input.signal,
  })
  return parseApiResponse<GameAnalysisResponse>(response)
}

/**
 * One history game, in the form a board can be driven from.
 *
 * The same endpoint the watch page reads, reached from here so that the review page
 * replays the record the watch page plays rather than a second reading of it.
 */
export async function fetchHistoryGame(input: {
  source: HistorySource
  gameId: string
  playedAt?: string | null
  owner: { username: string; kind: 'account' | 'guest' }
  /** Aborts the read when the reader leaves the review. */
  signal?: AbortSignal
}): Promise<{ game: PlayableGame; ownerColor: 'white' | 'black' | null }> {
  const query = new URLSearchParams({
    owner: input.owner.username,
    ownerKind: input.owner.kind,
    clientId: getClientId(),
    source: input.source,
    id: input.gameId,
  })
  if (input.playedAt) query.set('playedAt', input.playedAt)
  const response = await fetch(apiUrl(`/api/history/game?${query.toString()}`), {
    method: 'GET',
    cache: 'no-store',
    signal: input.signal,
  })
  return parseApiResponse<{ game: PlayableGame; ownerColor: 'white' | 'black' | null }>(response)
}

/**
/**
 * The engine answers this browser has already been given, keyed by what was asked.
 *
 * The server keeps every answer for good, so the same question asked twice returns the
 * same thing; holding it here turns the second asking into no request at all. Walking
 * a game back and forth asks about the same positions over and over, and each asking
 * costs a round trip even when the server already holds the answer in hand. Bounded,
 * because a reader who stood on hundreds of positions has no use for all of them.
 */
const ENGINE_ANSWER_CACHE_LIMIT = 160
type BestMoveAnswer = EngineOpinion & { cached: boolean; played: FreeMove | null }
const engineAnswerCache = new Map<string, BestMoveAnswer>()
const engineAnswerKey = (input: {
  fen: string
  depth?: number
  played?: { from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' }
}) =>
  [
    input.fen,
    input.depth ?? 0,
    input.played ? `${input.played.from}${input.played.to}${input.played.promotion ?? ''}` : '-',
  ].join('|')

function rememberEngineAnswer(key: string, answer: BestMoveAnswer): void {
  engineAnswerCache.set(key, answer)
  if (engineAnswerCache.size > ENGINE_ANSWER_CACHE_LIMIT) {
    const oldest = engineAnswerCache.keys().next()
    if (!oldest.done) engineAnswerCache.delete(oldest.value)
  }
}

/**
 * How many of the engine's lines the analysis page's own answer carries.
 *
 * Ten is what the server's best-move endpoint asks for, so a browser answer and a
 * server answer have the same shape and the line beside the key is the same length
 * whichever one produced it.
 */
const BROWSER_BEST_MOVE_WIDTH = 10

/**
 * The same question, asked of the reader's own engine.
 *
 * The analysis page's engine line is the Self-Analysis half of the chess.com model:
 * the search runs on the device that is reading, not on the server. It is only ever
 * about a position the reader is looking at, never about a game in progress, and the
 * server remains the answer for human games because a browser cannot be trusted with
 * an opponent's game — but a position on the analysis page is not a game.
 *
 * `undefined` means this browser could not answer and the caller should ask the server;
 * `null` means it answered and the position has no move, which is what a finished
 * position returns and is not a reason to ask anyone else.
 */
async function bestMoveFromBrowser(input: {
  fen: string
  depth?: number
  played?: { from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' }
}): Promise<BestMoveAnswer | null | undefined> {
  if (typeof window === 'undefined') return undefined

  const asked = Number.isFinite(input.depth) ? Number(input.depth) : 16
  const depth = Math.max(1, Math.min(18, Math.round(asked)))
  const { analysePositionsBrowser } = await import('./browser-engine')

  const toSan = (uci: string): string => {
    try {
      return new Chess(input.fen).move(uci)?.san ?? uci
    } catch {
      return uci
    }
  }

  let answer = readCachedBrowserAnswer(input.fen, depth, BROWSER_BEST_MOVE_WIDTH)
  const cached = answer !== null
  if (!answer) {
    const [searched] = await analysePositionsBrowser(
      [input.fen],
      depth,
      BROWSER_BEST_MOVE_WIDTH
    )
    if (!searched) return null
    writeCachedBrowserAnswer(input.fen, depth, searched)
    answer = searched
  }

  const sideToMove = new Chess(input.fen).turn() === 'w' ? 'w' : 'b'
  const alternatives = answer.topMoves.map((entry) => ({
    san: toSan(entry.uci),
    cp: entry.cp,
  }))

  let played: FreeMove | null = null
  if (input.played) {
    const applied = applyFreeMove(
      input.fen,
      input.played.from as Square,
      input.played.to as Square,
      input.played.promotion
    )
    if (applied) {
      let after = readCachedBrowserAnswer(applied.fen, depth, 1)
      if (!after) {
        const [searched] = await analysePositionsBrowser([applied.fen], depth, 1)
        if (searched) {
          writeCachedBrowserAnswer(applied.fen, depth, searched)
          after = searched
        }
      }
      if (after) {
        /* The position after the move is the opponent's to move, so the engine scored
           it for them. Both numbers have to be in the mover's frame before they can be
           compared: the best line's score already is, and this one is a sign away. */
        const bestWin = expectedWinChance(answer.cp)
        const playedWin = expectedWinChance(-after.cp)
        const pointsLost = Math.max(0, bestWin - playedWin)
        // The engine's UCI carries the promotion piece (`e7e8q`), so the played move
        // has to carry it too or a promotion played as the best move is classified as
        // a different move that happened to land on the same squares.
        const playedUci = `${input.played.from}${input.played.to}${input.played.promotion ?? ''}`
        played = {
          san: applied.san,
          from: input.played.from as Square,
          to: input.played.to as Square,
          color: applied.color,
          evaluationCp: evaluationInWhiteFrame(-after.cp, sideToMove),
          moveClass: classifyByExpectedPoints(pointsLost, playedUci === answer.uci),
          expectedPointsLost: pointsLost,
        }
      }
    }
  }

  return {
    best: { san: toSan(answer.uci), uci: answer.uci, cp: answer.cp },
    alternatives,
    sideToMove,
    evaluationCp: evaluationInWhiteFrame(answer.cp, sideToMove),
    cached,
    played,
  }
}

/**
 * The same question, asked only of this browser — never the server.
 *
 * The classroom's live analysis uses this: a coach can leave it running for a whole
 * lesson, and every position's search would be real server CPU. Rejects when the device
 * cannot run the engine locally, so the caller can tell the coach instead of quietly
 * spending the server's capacity.
 */
export async function fetchBestMoveBrowserOnly(input: {
  fen: string
  depth?: number
}): Promise<(EngineOpinion & { cached: boolean; played: FreeMove | null }) | null> {
  const key = engineAnswerKey(input)
  const held = engineAnswerCache.get(key)
  if (held) return held

  const browser = await bestMoveFromBrowser(input)
  if (browser === undefined) {
    throw new Error('the browser engine is unavailable')
  }
  if (!browser) return null
  rememberEngineAnswer(key, browser)
  return browser
}

/**
 * Asks the engine what it would play in this position, and answers in the same notation
 * the page reads moves in.
 *
 * One position, one search. The server keeps every answer, so an answer already seen in
 * this browser is served from memory rather than fetched again — the search that produced
 * it ran once, and the answer it gave about a position does not change because the
 * reader came back to the position. The depth is the review's own, so an arrow drawn
 * from this and a classification in the review are two answers to the same question at
 * the same depth rather than two different questions.
 */
export async function fetchBestMove(input: {
  fen: string
  depth?: number
  /**
   * A move the reader has just made on the board.
   *
   * Sent when there is one so the server can judge it on the review's own bands and
   * return its evaluation, which is what puts a mark on the chart beside the game.
   */
  played?: { from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' }
}): Promise<(EngineOpinion & { cached: boolean; played: FreeMove | null }) | null> {
  const key = engineAnswerKey(input)
  const held = engineAnswerCache.get(key)
  if (held) return held

  /* The browser first, because the search is the same search and the device is the one
     that is waiting. A device that cannot run it falls through to the server, which is
     also the path for a browser that was never there. */
  let browser: BestMoveAnswer | null | undefined
  try {
    browser = await bestMoveFromBrowser(input)
  } catch {
    browser = undefined
  }
  if (browser !== undefined) {
    if (!browser) return null
    rememberEngineAnswer(key, browser)
    return browser
  }

  const response = await fetch(apiUrl('/api/chess/best-move'), {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fen: input.fen,
      depth: input.depth,
      played: input.played,
    }),
  })
  const payload = await parseApiResponse<{
    opinion: EngineOpinion | null
    played?: FreeMove | null
    cached?: boolean
  }>(response)
  if (!payload.opinion) return null
  const answer = {
    ...payload.opinion,
    played: payload.played ?? null,
    cached: payload.cached === true,
  }
  rememberEngineAnswer(key, answer)
  return answer
}

/**
 * One click, one event id.
 *
 * The id is what makes a quota charge idempotent: a browser fallback and the server
 * that answers it send the same id, so the click is spent once. It is also how the
 * key's continuation searches share the one key the reader pressed.
 */
export function createUsageEventId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export interface UsageOwner {
  username: string
  kind: 'account' | 'guest'
}

type UsageFeature = 'best-move.key' | 'analysis.open'

interface CachedUsageAllowance {
  used: number
  limit: number
  resetAt: string | null
  updatedAt: number
}

interface PendingUsage {
  feature: UsageFeature
  eventId: string
  owner?: UsageOwner
  at: number
}

const USAGE_ALLOWANCE_STORAGE_KEY = 'chilli-usage-allowance-v1'
const PENDING_USAGE_STORAGE_KEY = 'chilli-usage-pending-v1'
const PENDING_USAGE_LIMIT = 200

function quotaFeatureName(feature: UsageFeature): 'analysis' | 'key' {
  return feature === 'analysis.open' ? 'analysis' : 'key'
}

function readUsageAllowances(): Partial<Record<UsageFeature, CachedUsageAllowance>> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(USAGE_ALLOWANCE_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, CachedUsageAllowance>
    const allowances: Partial<Record<UsageFeature, CachedUsageAllowance>> = {}
    for (const feature of ['analysis.open', 'best-move.key'] as UsageFeature[]) {
      const entry = parsed?.[feature]
      if (
        entry &&
        Number.isFinite(entry.used) &&
        Number.isFinite(entry.limit) &&
        entry.limit > 0
      ) {
        allowances[feature] = entry
      }
    }
    return allowances
  } catch {
    return {}
  }
}

function writeUsageAllowance(
  feature: UsageFeature,
  quota: { used: number; limit: number; resetAt: string | null }
): void {
  if (typeof window === 'undefined') return
  try {
    const allowances = readUsageAllowances()
    allowances[feature] = { ...quota, updatedAt: Date.now() }
    window.localStorage.setItem(USAGE_ALLOWANCE_STORAGE_KEY, JSON.stringify(allowances))
  } catch {
    // The next successful online spend rewrites it; an unreadable cache fails closed.
  }
}

function currentAllowance(feature: UsageFeature): CachedUsageAllowance | null {
  const entry = readUsageAllowances()[feature]
  if (!entry) return null
  if (entry.resetAt) {
    const reset = Date.parse(entry.resetAt)
    if (Number.isFinite(reset) && Date.now() >= reset) return null
  }
  return entry
}

/**
 * Offline use is metered against the last allowance the server reported.
 *
 * The engine runs in this browser, so there is no server-side call to charge while
 * the network is down. The cached `used`/`limit` from the last successful spend is
 * the only honest bound: with room left it is decremented here and the event id is
 * queued for reconciliation; with none — or with no cache at all — the use is
 * refused instead of silently becoming free. The cache is client-side state and a
 * determined reader can edit it; this closes the accidental offline bypass, not a
 * tamper-proof meter, which browser-side analysis cannot provide.
 */
function spendOfflineAllowance(
  feature: UsageFeature,
  eventId: string,
  owner?: UsageOwner
): 'spent' | 'exhausted' | 'unknown' {
  const entry = currentAllowance(feature)
  if (!entry) return 'unknown'
  if (entry.used >= entry.limit) return 'exhausted'
  writeUsageAllowance(feature, {
    used: entry.used + 1,
    limit: entry.limit,
    resetAt: entry.resetAt,
  })
  queuePendingUsage({ feature, eventId, owner, at: Date.now() })
  return 'spent'
}

function readPendingUsage(): PendingUsage[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(PENDING_USAGE_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as PendingUsage[]
    return Array.isArray(parsed)
      ? parsed.filter(
          (use) =>
            use &&
            typeof use.eventId === 'string' &&
            (use.feature === 'analysis.open' || use.feature === 'best-move.key')
        )
      : []
  } catch {
    return []
  }
}

function queuePendingUsage(use: PendingUsage): void {
  if (typeof window === 'undefined') return
  try {
    const pending = readPendingUsage()
    pending.push(use)
    const trimmed = pending.slice(-PENDING_USAGE_LIMIT)
    window.localStorage.setItem(PENDING_USAGE_STORAGE_KEY, JSON.stringify(trimmed))
  } catch {
    // The local allowance was already decremented; reconciliation can wait.
  }
}

function removePendingUsage(eventId: string): void {
  if (typeof window === 'undefined') return
  try {
    const pending = readPendingUsage().filter((use) => use.eventId !== eventId)
    window.localStorage.setItem(PENDING_USAGE_STORAGE_KEY, JSON.stringify(pending))
  } catch {
    // Nothing to recover; the same id may be sent again and is idempotent.
  }
}

let flushingPendingUsage = false

/**
 * Sends the uses that were allowed offline, once a connection is back.
 *
 * The event ids make this safe: the server ignores an id it has already counted, so
 * a flush that overlaps a page's own spend cannot charge twice. A rejected use is
 * dropped rather than retried forever — it was already shown, and the next online
 * spend refreshes the allowance.
 */
export async function flushPendingUsage(): Promise<void> {
  if (flushingPendingUsage) return
  if (typeof window === 'undefined') return
  if (typeof navigator !== 'undefined' && !navigator.onLine) return
  const pending = readPendingUsage()
  if (pending.length === 0) return
  flushingPendingUsage = true
  try {
    for (const use of pending) {
      let response: Response
      try {
        response = await fetch(apiUrl('/api/chess/usage'), {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            feature: use.feature,
            clientId: getClientId(),
            eventId: use.eventId,
            ...(use.owner ? { owner: use.owner.username, ownerKind: use.owner.kind } : {}),
          }),
        })
      } catch {
        // Still offline; the rest stay queued for the next attempt.
        break
      }
      if (response.ok) {
        const payload = (await response
          .json()
          .catch(() => null)) as { used?: number; limit?: number; resetAt?: string | null } | null
        if (
          payload &&
          typeof payload.used === 'number' &&
          typeof payload.limit === 'number'
        ) {
          writeUsageAllowance(use.feature, {
            used: payload.used,
            limit: payload.limit,
            resetAt: payload.resetAt ?? null,
          })
        }
      }
      removePendingUsage(use.eventId)
    }
  } finally {
    flushingPendingUsage = false
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void flushPendingUsage()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flushPendingUsage()
  })
  // A reload after an offline session has no `online` event to wait for.
  window.setTimeout(() => {
    void flushPendingUsage()
  }, 3_000)
}

async function consumeUse(
  feature: UsageFeature,
  eventId: string,
  owner?: UsageOwner
): Promise<void> {
  let response: Response
  try {
    response = await fetch(apiUrl('/api/chess/usage'), {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        feature,
        clientId: getClientId(),
        eventId,
        ...(owner ? { owner: owner.username, ownerKind: owner.kind } : {}),
      }),
    })
  } catch (error) {
    const offline = spendOfflineAllowance(feature, eventId, owner)
    if (offline === 'spent') {
      console.info(`[usage] ${feature} spent from the cached offline allowance`, error)
      return
    }
    if (offline === 'exhausted') {
      const entry = currentAllowance(feature)
      throw new ChessApiError(429, 'QUOTA_EXCEEDED', 'سهمیه امروز شما تمام شده است.', {
        details: {
          feature: quotaFeatureName(feature),
          ...(entry
            ? { used: entry.used, limit: entry.limit, resetAt: entry.resetAt }
            : {}),
        },
      })
    }
    throw new ChessApiError(
      503,
      'QUOTA_UNVERIFIED',
      'برای شمارش سهمیه باید یک بار به اینترنت وصل شوید.',
      { details: { feature: quotaFeatureName(feature) } }
    )
  }

  try {
    const payload = await parseApiResponse<{
      used?: number
      limit?: number
      resetAt?: string | null
    }>(response)
    if (typeof payload.used === 'number' && typeof payload.limit === 'number') {
      writeUsageAllowance(feature, {
        used: payload.used,
        limit: payload.limit,
        resetAt: payload.resetAt ?? null,
      })
    }
  } catch (error) {
    if (error instanceof ChessApiError && error.code === 'QUOTA_EXCEEDED') throw error
    console.warn(`[usage] ${feature} quota check failed; allowing`, error)
  }
}

/**
 * Spends one key press, before the line starts.
 *
 * The key may be answered by this browser rather than the server, so the search route
 * cannot be the counter. This request is the counter: it carries one event id for the
 * press, and the server ignores a repeat of that id. A quota rejection is thrown so
 * the page can show the upgrade prompt. When the network is down the cached allowance
 * pays for the press; with none left, or none ever seen, the press is refused rather
 * than becoming free. A non-quota server error is still logged and allowed, because a
 * broken counter must not be the reason the key stops working.
 */
export async function consumeKeyUse(eventId = createUsageEventId()): Promise<void> {
  await consumeUse('best-move.key', eventId)
}

/**
 * Spends one analysis before the review is built.
 *
 * The review may be built in this browser, so the review route cannot be the counter.
 * This request is the counter, and it carries one event id for the click so a server
 * fallback after a browser failure reuses it instead of charging twice. A quota
 * rejection is thrown so the page can show the upgrade prompt. Offline, the cached
 * allowance from the last successful spend is decremented and the event id queued for
 * reconciliation; with no allowance left the build is refused instead of running
 * uncounted. A non-quota server error is still logged and allowed, because a broken
 * counter must not be the reason a review that can be produced is refused.
 *
 * `owner` is passed for a history game because the history route names the owner in
 * the request and its quota identity is that owner; sending the same pair here keeps
 * the event id under one identity, which is what makes the fallback idempotent.
 */
export async function consumeAnalysisUse(
  eventId = createUsageEventId(),
  owner?: UsageOwner
): Promise<void> {
  await consumeUse('analysis.open', eventId, owner)
}

/**
 * Counts one use of an interactive tool (the analysis page opening, the best-move key
 * yielding a line) on the usage beacon.
 *
 * Fire-and-forget by design: the count exists to be interesting to the panel, not
 * depended on by the reader, and a failure here must never surface as an error the
 * analysis page cannot show an answer without. `keepalive` so a use registered while
 * the tab is closing still reaches the server.
 *
 * `source` says where the answer was computed, for the uses that have a choice (the
 * review and the key run in the browser when it can, on the server when it cannot).
 * `eventId` is the click's id, so a retry of the same use is not counted twice.
 */
export function recordFeatureUsage(
  feature: string,
  options?: { source?: 'browser' | 'server'; eventId?: string }
): void {
  fetch(apiUrl('/api/chess/usage'), {
    method: 'POST',
    cache: 'no-store',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      feature,
      ...(options?.source ? { source: options.source } : {}),
      ...(options?.eventId ? { eventId: options.eventId } : {}),
    }),
  }).catch(() => {
    // The beacon's failure is not the reader's business; silence is the honest shape.
  })
}

/**
 * Counts one shown analysis answer, split by the engine that produced it.
 *
 * Called once the review is actually on screen, not when it is asked for: a
 * fallback from the browser to the server is one click, and only the engine that
 * answered it is counted.
 */
export function recordAnalysisAnswer(
  source: 'browser' | 'server',
  eventId?: string
): void {
  recordFeatureUsage('analysis.answer', { source, eventId })
}

/**
 * The puzzle tab's own rating, separate from the online Elo, plus the puzzles this
 * player has already been shown so a repeat is never served.
 *
 * `persisted` is false when the server has no database to read from. The caller
 * plays on with the Lichess starting rating rather than treating that as an
 * error: puzzles still work, they just do not follow the player between visits.
 */
export interface PuzzleStateResponse {
  rating: {
    rating: number
    deviation: number
    volatility: number
    solvedCount: number
    attemptCount: number
    streak: number
    bestStreak: number
    provisional: boolean
  }
  seenIds: string[]
  persisted: boolean
}

export async function fetchPuzzleState(playerKey: string): Promise<PuzzleStateResponse> {
  const response = await fetch(apiUrl(`/api/puzzles/state?playerKey=${encodeURIComponent(playerKey)}`), {
    method: 'GET',
    cache: 'no-store',
  })
  return parseApiResponse<PuzzleStateResponse>(response)
}

export interface MyPuzzleStateResponse {
  count: number
  unlocked: boolean
  persisted: boolean
  puzzles: MyPuzzleDraft[]
}

/**
 * The player's own puzzles, generated from their reviewed games.
 *
 * Below the unlock size the server returns the count but no rows: the tab has a
 * quiet waiting state for that, and the positions are not useful before it.
 */
export async function fetchMyPuzzles(playerKey: string): Promise<MyPuzzleStateResponse> {
  const response = await fetch(
    apiUrl(`/api/puzzles/mine?playerKey=${encodeURIComponent(playerKey)}`),
    { method: 'GET', cache: 'no-store' }
  )
  return parseApiResponse<MyPuzzleStateResponse>(response)
}

/** Saves puzzles generated from a browser-built review. */
export async function saveMyPuzzles(
  playerKey: string,
  puzzles: MyPuzzleDraft[]
): Promise<{
  ok?: boolean
  saved: number
  count: number
  unlocked: boolean
  persisted: boolean
}> {
  const response = await fetch(apiUrl('/api/puzzles/mine'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerKey, puzzles }),
  })
  return parseApiResponse(response)
}

/**
 * Records the outcome of one puzzle and returns the rating that resulted.
 *
 * The server decides whether the rating moves: only the first attempt on a given
 * puzzle is rated, so a retry cannot double-count. `applied` reports that back.
 */
export async function submitPuzzleAttempt(input: {
  playerKey: string
  puzzleId: string
  solved: boolean
  hintUsed: boolean
}): Promise<{
  ok: boolean
  result?: {
    applied: boolean
    rating: number
    deviation: number
    delta: number
    /** What the rating predicted before the attempt, 0..1. */
    expected: number
    /** What was actually scored: 1 for a clean solve, 0 for a miss or a hint. */
    score: number
    streak: number
    bestStreak: number
    solvedCount: number
    attemptCount: number
    provisional?: boolean
  }
}> {
  const response = await fetch(apiUrl('/api/puzzles/state'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  return parseApiResponse(response)
}

/**
 * Records the answer to the one-off "how strong are you" question.
 *
 * A guest's rating lives keyed by their browser, a signed-in player's on their
 * profile row — the caller says which, and the server refuses either shape once
 * a rated game has been played against it.
 */
export async function seedStartingRating(input: {
  clientId?: string
  ratingKey?: string | null
  rating: number
}): Promise<void> {
  const response = await fetch(apiUrl('/api/profile/rating'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: input.clientId, ratingKey: input.ratingKey ?? undefined, rating: input.rating }),
  })
  await parseApiResponse(response)
}

/**
 * Submits the bot's move.
 *
 * Kept separate from makeMove so the intent is visible at the call site, and so the
 * server can tell a bot move from a human one and refuse it in a game that has no bot.
 */
export async function makeBotMove(input: {
  roomId: string
  token: string
  from: string
  to: string
  promotion?: 'q' | 'r' | 'b' | 'n'
}): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/bot-move`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: input.token,
      from: input.from,
      to: input.to,
      promotion: input.promotion,
    }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

/**
 * Asks the server to play the bot's move with the engine.
 *
 * The opposite of `makeBotMove` in what crosses the wire: that one carries the
 * move, this one carries only the token, because an engine opponent is played on
 * the server and the client is never told which move was chosen until the room
 * reports it.
 */
export async function makeEngineBotMove(input: {
  roomId: string
  token: string
}): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/bot-engine-move`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

export async function makeMove(input: {
  roomId: string
  token: string
  from: string
  to: string
  promotion?: 'q' | 'r' | 'b' | 'n'
}): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/move`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: input.token,
      from: input.from,
      to: input.to,
      promotion: input.promotion,
    }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

export async function resign(input: { roomId: string; token: string }): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/resign`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

export async function sendChatMessage(input: {
  roomId: string
  token: string
  kind: 'text' | 'sticker'
  value: string
}): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/chat`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: input.token,
      kind: input.kind,
      value: input.value,
    }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

/** Reasons offered on the report control, matching the server's accepted set. */
export const REPORT_REASONS = [
  { id: 'moves_too_fast', label: 'حرکات خیلی سریع بود' },
  { id: 'moves_too_accurate', label: 'حرکات غیرعادی دقیق بود' },
  { id: 'account_shared', label: 'احتمالاً حساب را به اشتراک گذاشته' },
  { id: 'other', label: 'موارد دیگر' },
] as const

export type ReportReasonId = (typeof REPORT_REASONS)[number]['id']

/**
 * Reports that the opponent used an engine.
 *
 * The response deliberately carries no information about the opponent or about
 * what the analysis found: a report that reported back would tell a cheater they
 * had been noticed, and saying what tripped the detector would teach them how to
 * avoid it.
 */
export async function reportOpponent(input: {
  roomId: string
  token: string
  reason?: ReportReasonId
}): Promise<{ ok: boolean }> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/report`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token, reason: input.reason }),
  })
  return parseApiResponse<{ ok: boolean }>(response)
}

export interface WarningState {
  warned: boolean
  acknowledged: boolean
  message: string | null
}

/** Reads the caller's own warning for a room. Never returns another player's. */
export async function fetchMyWarning(input: {
  roomId: string
  token: string
}): Promise<WarningState> {
  const query = new URLSearchParams({ token: input.token })
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/warning?${query}`))
  return parseApiResponse<WarningState>(response)
}

/** Dismisses the warning banner. Separate from reading it so a poll cannot do it. */
export async function acknowledgeMyWarning(input: {
  roomId: string
  token: string
}): Promise<void> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/warning`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  if (!response.ok) {
    throw new Error('بستن هشدار انجام نشد.')
  }
}

export async function offerDraw(
  input: { roomId: string; token: string; accept?: boolean }
): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/draw`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token, accept: input.accept === true }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

/** The offered player clears the standing draw offer, which is how the خیر reaches its sender. */
export async function declineDraw(input: { roomId: string; token: string }): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/draw/decline`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

export async function offerRematch(input: { roomId: string; token: string }): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/rematch`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

/** The offered player clears the standing rematch offer. */
export async function declineRematch(input: { roomId: string; token: string }): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/rematch/decline`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

/**
 * The offering player takes their own offer back.
 *
 * With keepalive the request survives the page leaving, which is the case that
 * needs it: a tab closed with an offer standing must not strand the opponent in
 * front of a prompt whose only answer would have been silence.
 */
export async function withdrawRematch(
  input: { roomId: string; token: string },
  keepalive = false,
): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/rematch/withdraw`), {
    method: 'POST',
    cache: 'no-store',
    keepalive,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}

export async function acceptRematch(input: { roomId: string; token: string }): Promise<SessionResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/rematch/accept`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  return parseApiResponse<SessionResponse>(response)
}

/**
 * Finds the room this token was moved to by an accepted rematch.
 *
 * The finished room is still the only room the browser knows by name, so this
 * asks it where the game went. Null means there was no accepted rematch.
 */
export async function resolveRematchRoom(input: {
  roomId: string
  token: string
}): Promise<{ roomId: string | null }> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/rematch/result`), {
    method: 'GET',
    cache: 'no-store',
    headers: tokenHeader(input.token),
  })
  return parseApiResponse<{ roomId: string | null }>(response)
}

/**
 * The room this token opens now, or null when it opens none.
 *
 * The token is the seat, and a seat can outlive the room id in the address bar:
 * matchmaking seats a player in another room and the waiting one is deleted, so
 * a page that missed that reply would otherwise keep polling a dead id. Asking
 * this lets it follow the seat it still holds a credential for. The answer also
 * carries the seat's current identity, because the page's stored copy still
 * describes the old one.
 */
export async function resolveSeatRoom(token: string): Promise<{
  roomId: string | null
  playerId?: string | null
  color?: 'white' | 'black' | null
  name?: string | null
}> {
  const response = await fetch(apiUrl('/api/chess/seat'), {
    method: 'GET',
    cache: 'no-store',
    headers: tokenHeader(token),
  })
  return parseApiResponse(response)
}

/**
 * How long a signalled client waits before asking again on its own.
 *
 * This used to be the only way a client heard about a move, and it was charged
 * straight to the clock: the server anchors a clock the moment it records a move,
 * so a turn noticed late loses the whole delay in one frame. A knock now brings
 * the wait down to the fan-out of a Realtime message, which measures around 210ms
 * at the median but has a tail of several hundred.
 *
 * So this interval is the safety net under that knock, not the primary path, and
 * that is what sets its budget. On the Hobby plan every request to this endpoint
 * counts against a shared monthly allowance of one million invocations, and a
 * single game is two clients polling for as long as it lasts: at 300ms a ten-minute
 * game spends about 4000 of them and the site runs out after roughly 120 games a
 * month. At this interval the same game costs a few hundred.
 *
 * Raising it is only safe because the knock is fast and reliable enough to carry
 * the latency on its own, and because the fallbacks below still bound the damage
 * when it is not:
 *   - a knock triggers a poll immediately, so a move is still noticed in ~210ms;
 *   - the channel going away does not stop the poll, it only makes it the sole
 *     path again, and `roomSignalsAvailable()` decides which client is in which
 *     case, so a client that never had a WebSocket is unaffected by this choice;
 *   - the knock rate is tracked, and a channel that stops knocking is treated as
 *     absent and hands the client back to the degraded interval.
 */
const SIGNALLED_POLL_MS = 3_000

/**
 * The same net for a client with no doorbell at all.
 *
 * Without the signal every turn is noticed by this poll alone, but the old 300ms
 * interval cost 3.3 requests a second per player. When the doorbell fails for
 * everyone at once — a gateway restart, a dropped upstream — that turned into a
 * synchronized retry spiral against the same room endpoint and the database.
 * A degraded client now starts at 1.5 seconds, doubles after each consecutive
 * failure up to 12 seconds, and adds ±25% jitter so clients that lost the
 * channel together do not come back together. A successful poll or any doorbell
 * answer resets it to the low end.
 */
const UNSIGNALLED_POLL_MIN_MS = 1_500
const UNSIGNALLED_POLL_MAX_MS = 12_000
const UNSIGNALLED_POLL_JITTER = 0.25

/**
 * The shortest gap between two knock-triggered polls.
 *
 * Bounds what a knock can cost. The channel is public, so anyone holding the
 * project's public key can knock on it, and each knock buys a request against this
 * room's endpoint. One request per interval caps that at the rate the client would
 * have spent polling anyway.
 */
const KNOCK_MIN_INTERVAL_MS = 250

/**
 * How far the poll stretches in a room that is quiet because nothing has happened.
 *
 * A correspondence game sits between moves for days, and every one of those days is a
 * 304. At the relaxed interval that is still 28,800 requests a day per client, on a
 * route the Hobby plan counts against a shared monthly allowance of a million. The
 * game cannot deliver its opponent's move any faster than the opponent plays it, so
 * there is nothing to buy by looking harder; the doorbell still delivers a move in
 * about 210ms, because a move is what makes the server ring it.
 *
 * This is the number that decides what "leaving a correspondence game open for a week"
 * costs, and it is the reason that question has a cheap answer.
 */
const QUIET_POLL_MAX_MS = 60_000

/**
 * The safety net under a room that is still waiting for an opponent.
 *
 * The doorbell is the event that matters here: the server rings it when someone
 * claims the seat, so a match is still noticed immediately. The poll below it only
 * proves the waiting row still exists. At three seconds a thousand people searching
 * were 333 snapshot reads a second against the hosted database — a free plan's
 * egress and connection budget spent on a room where nothing can change until a
 * stranger arrives. Fifteen seconds keeps that safety net useful without making
 * the search itself the cost.
 */
const WAITING_POLL_MS = 15_000

/**
 * How long the held doorbell request may go without any answer at all.
 *
 * The endpoint holds a request for fifteen seconds and answers `{changed:false}`
 * even when nothing happened, so a working channel answers at least once every
 * fifteen-plus-one round trip. Twenty seconds without any answer — no knock, no
 * quiet answer, nothing — is a channel that forwards nothing, and this is the
 * number that decides when the client stops believing in it and polls tightly
 * until the next answer comes. It must exceed the server's hold with room for a
 * slow network, because a false trip here costs nothing but one aborted request,
 * while a late trip costs the degraded interval's worth of delay on every move
 * until detection.
 */
const CHANNEL_WATCHDOG_MS = 20_000

/**
 * A live subscription to one room.
 *
 * Callable, so every existing holder keeps treating it as the unsubscribe it always
 * was, and carrying `refresh` so a caller that needs an answer now — rather than at
 * the next interval — can ask for one without tearing the subscription down and
 * rebuilding it.
 */
export interface RoomSubscription {
  (): void
  refresh(): void
}

/**
 * What one poll learned about the two connections in a game.
 *
 * `ownLagMs` is the round trip this browser just measured, smoothed; null after a
 * failed poll, because a failure is not a slow connection, it is a lost one.
 * `ownDown` waits for two consecutive failures before it is believed, since a
 * single dropped request is normal on a mobile network. `opponent` is what the
 * server relayed from the other seat's polls, with how long ago it was reported —
 * the server has not heard from them in ten seconds, that is the reader's cue to
 * show them as disconnected. Null when there is no other human seat to report.
 */
export interface RoomConnectionUpdate {
  ownLagMs: number | null
  ownDown: boolean
  /**
   * When this browser's last poll that actually answered, in client time.
   *
   * The server counts a silent seat's grace from the same moment — its last
   * answered poll — so a countdown drawn against this figure runs on the wall the
   * verdict is written on, rather than on the wall that noticed the silence.
   */
  ownLastSuccessAt: number | null
  opponent: { lagMs: number; ageMs: number } | null
}

/**
 * Live updates for a room.
 *
 * Two paths, and both are always there. The fast one is a request held open on this
 * site's own `/events` endpoint: the server answers it the moment anything in the
 * room is written, and the client responds by asking the same authenticated endpoint
 * a poll would ask. The held answer carries no game state, and the room token stays
 * the only thing that can read a room. The slow one is the poll below, which exists
 * so that losing the doorbell costs latency rather than correctness.
 *
 * This replaced a Supabase Realtime broadcast. The broadcast had to travel
 * browser→Supabase over a WebSocket, which on an Iranian network was the slow hop,
 * and when that socket was blocked the client fell back to a 300ms poll — ten times
 * the cost of the relaxed interval. The doorbell now comes from the same server the
 * page came from.
 *
 * A held request rather than a WebSocket or Server-Sent Events: it travels as an
 * ordinary HTTP request, so it passes through the CDN and every proxy without a
 * special configuration, and it needs no custom server in front of Next. The
 * answer is decided by this process, so it also has to stay a single instance —
 * which the deployment already is.
 */
export function subscribeToRoom(input: {
  roomId: string
  token: string
  version: number
  onSnapshot: (snapshot: RoomSnapshot) => void
  onError?: (message: string) => void
  onConnection?: (update: RoomConnectionUpdate) => void
}): RoomSubscription {
  let cancelled = false
  let currentVersion = input.version
  // The doorbell now comes from this origin, so it is there by construction. The
  // loop below notices when it stops answering — the watchdog demotes the poll
  // to the degraded interval until an answer arrives again — and the poll is the
  // safety net either way.
  const hasChannel = true
  let channelHealthy = hasChannel
  let lastKnockAt = 0
  /**
   * The degraded poll interval, before jitter.
   *
   * Kept separate from `delayMs` because a 304 and a quiet correspondence room
   * both stretch `delayMs` for reasons that have nothing to do with the channel
   * being down. Growing this only on failed polls, and resetting it on any
   * answered poll or doorbell answer, is what keeps one bad minute from pinning
   * the client at the slow end after the network is back.
   */
  let unsignalledDelayMs = UNSIGNALLED_POLL_MIN_MS

  // Connection quality comes free from the poll itself. Every request was going out
  // anyway, so timing it costs nothing and there is no ping of its own to schedule
  // — and the same request is what carries the figure to the server, for the
  // opponent's bars, and brings the opponent's figure back in the response headers.
  // The smoothing is a 0.7/0.3 exponential average, which forgets one bad sample in
  // about three polls without letting a single spike repaint the bars.
  let ownLagEwma: number | null = null
  let failedStreak = 0
  let lastSuccessAt: number | null = null
  /**
   * Whether this room is silent because nobody has played, rather than because
   * nothing is being written.
   *
   * Both the silence detector and the 304 backoff below were written on the premise
   * that a live game cannot go quiet: the clocks are running, and a timeout settles
   * and rings on its own. That is true of a ten-minute game and false of a
   * correspondence one, where the whole point is that the opponent is away for days
   * and nothing rings until they come back.
   *
   * Read from the clock rather than from a flag, because the clock is what the server
   * already sent and it is the thing that decides how long a quiet stretch means.
   * Starts as `false` because until the first snapshot arrives there is nothing to
   * have an opinion about, and the fast intervals are the safe answer to a question
   * nobody has answered yet.
   */
  let quietByNature = false
  /**
   * The interval the next poll should use.
   *
   * Recomputed per poll rather than captured, so a knock that stops arriving costs
   * one interval before the client notices and tightens up again on its own. The
   * jitter is only on the degraded path: the healthy 3-second net is a deliberate
   * product choice, not a retry queue, and spreading it would buy nothing.
   */
  const degradedIntervalMs = (): number => {
    const base = Math.min(
      UNSIGNALLED_POLL_MAX_MS,
      Math.max(UNSIGNALLED_POLL_MIN_MS, unsignalledDelayMs)
    )
    const spread = 1 + (Math.random() * 2 - 1) * UNSIGNALLED_POLL_JITTER
    return Math.round(base * spread)
  }
  const growUnsignalledDelay = (): void => {
    unsignalledDelayMs = Math.min(
      UNSIGNALLED_POLL_MAX_MS,
      Math.round(unsignalledDelayMs * 2)
    )
  }
  const resetUnsignalledDelay = (): void => {
    unsignalledDelayMs = UNSIGNALLED_POLL_MIN_MS
  }
  const intervalMs = (): number =>
    channelHealthy ? SIGNALLED_POLL_MS : degradedIntervalMs()
  let delayMs = input.version === 0 ? 2_000 : intervalMs()
  let timer: number | null = null
  // Tracked from the last snapshot the server sent. A 304 carries no body, so this
  // is the only way to know whether the room being polled is one worth staying
  // close to.
  let lastStatus: RoomSnapshot['status'] | null = null
  let inFlight = false
  // The snapshot request on the wire, if any, so unsubscribe can abort it.
  let pollAbort: AbortController | null = null
  // A knock that arrives while a poll is running must not start a second one. It is
  // coalesced into a single follow-up instead, so a burst of writes costs one extra
  // request rather than one each.
  let knockAgain = false

  /**
   * Asks for the snapshot once, and reports whether to keep going.
   *
   * False is returned only for a credential that will never work again. Every other
   * outcome — a 304, a transient error, a dropped connection — sets the next
   * interval and carries on, because none of them should freeze a board.
   */
  const requestSnapshot = async (): Promise<boolean> => {
    // The token travels in a header, not the query string, so it cannot leak into
    // server logs, browser history, or a Referer header. The lag figure rides the
    // same header line: the previous poll's round trip, since this poll's own has
    // not happened yet.
    const startedAt = performance.now()
    let response: Response
    // Held so unsubscribing can take the request with it. Without that, a poll
    // already on the wire when the page moves to another room still resolves,
    // and its snapshot is for the room that was just left: applying it put the
    // board back on the old room while the URL (and the stored seat) pointed at
    // the new one, and the page then polled the old room forever.
    const controller = new AbortController()
    pollAbort = controller
    try {
      response = await fetch(
        apiUrl(`/api/chess/rooms/${input.roomId}?version=${currentVersion}`),
        {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            ...tokenHeader(input.token),
            ...(ownLagEwma !== null ? { 'x-chess-lag': String(Math.round(ownLagEwma)) } : {}),
          },
        }
      )
    } catch (cause) {
      if (!cancelled) {
        failedStreak += 1
        ownLagEwma = null
        input.onConnection?.({
          ownLagMs: null,
          ownDown: failedStreak >= 2,
          ownLastSuccessAt: lastSuccessAt,
          opponent: null,
        })
      }
      throw cause
    } finally {
      if (pollAbort === controller) pollAbort = null
    }
    // The response arriving is the sample: body parsing is not the network.
    const roundTripMs = performance.now() - startedAt
    ownLagEwma = ownLagEwma === null ? roundTripMs : ownLagEwma * 0.7 + roundTripMs * 0.3
    failedStreak = 0
    lastSuccessAt = Date.now()

    const opponentLagHeader = response.headers.get('x-opponent-lag')
    const opponent = opponentLagHeader !== null
      ? {
          lagMs: Number(opponentLagHeader) || 0,
          ageMs: Number(response.headers.get('x-opponent-lag-age')) || 0,
        }
      : null
    input.onConnection?.({
      ownLagMs: Math.round(ownLagEwma),
      ownDown: false,
      ownLastSuccessAt: lastSuccessAt,
      opponent,
    })

    if (response.status === 304) {
      // Nothing changed.
      //
      // A 304 is still an answered poll, so a client that was backing off because
      // the network was dropping requests starts again from the low end.
      resetUnsignalledDelay()
      //
      // Backing off is only safe for a room that is quiet by construction. In a
      // live game the quiet period is exactly the stretch before the opponent's next
      // move, so escalating here did not avoid wasted requests so much as delay the
      // moment they mattered. A healthy channel relaxes to the safety net because a
      // knock is what should arrive; one that has gone quiet cannot, and falls back
      // to the degraded interval.
      //
      // A correspondence game is the exception, and it is not a small one. The same
      // reasoning says a quiet stretch there means the game is working: the opponent
      // is not at the board. What would be delayed by waiting longer is a move that
      // cannot have been made yet — and the move that does arrive is delivered by the
      // knock, which skips the interval entirely.
      delayMs = quietByNature
        ? Math.min(QUIET_POLL_MAX_MS, Math.max(SIGNALLED_POLL_MS, delayMs * 2))
        : lastStatus === 'active'
          ? intervalMs()
          : lastStatus === 'waiting'
            ? WAITING_POLL_MS
            : Math.min(4_000, Math.round(delayMs * 1.5))
      return true
    }

    const payload = (await response.json()) as SnapshotResponse & ApiErrorPayload
    // The answer to a poll this page has already walked away from is not news
    // about the room it is showing now. Delivering it is what let a late poll of
    // an abandoned waiting room overwrite the game the player had just entered.
    if (cancelled) return false
    if (!response.ok) {
      input.onError?.(payload.error?.message ?? 'Live updates stopped.')
      // A rejected token will never start working again, and neither will a room
      // id that no longer exists: leaving a search deletes its row, and nothing
      // ever recreates a room id. Polling a deleted room went on forever — the
      // same 404 every three seconds, and the red line with it.
      if (response.status === 401 || response.status === 403 || response.status === 404)
        return false
      if (!channelHealthy) growUnsignalledDelay()
      delayMs = intervalMs()
      return true
    }

    currentVersion = Number((payload.snapshot as unknown as { version?: number }).version ?? currentVersion)
    lastStatus = payload.snapshot.status
    quietByNature = isCorrespondenceTimeControlMs(payload.snapshot.timeControlMs)
    resetUnsignalledDelay()
    delayMs =
      payload.snapshot.status === 'active'
        ? intervalMs()
        : payload.snapshot.status === 'waiting'
          ? WAITING_POLL_MS
          : 3_000
    input.onSnapshot(payload.snapshot)
    return true
  }

  const poll = async (): Promise<void> => {
    if (cancelled) return
    if (inFlight) {
      // Something asked while this one was still on the wire. The version it is
      // fetching may already be stale, so one more pass is queued to pick up
      // whatever landed in the meantime.
      knockAgain = true
      return
    }
    inFlight = true
    let keepGoing = true
    try {
      keepGoing = await requestSnapshot()
    } catch {
      // A dropped connection is normal on mobile networks; retry quietly. While
      // the doorbell is down each consecutive failure doubles this wait, so a
      // whole room full of clients hitting the same outage is not also hitting
      // the server every 1.5 seconds.
      if (!channelHealthy) growUnsignalledDelay()
      delayMs = intervalMs()
    } finally {
      inFlight = false
    }
    if (cancelled || !keepGoing) return

    if (knockAgain) {
      // Straight back in rather than waiting out the interval: the whole point of a
      // knock is that the answer is wanted now.
      knockAgain = false
      void poll()
      return
    }
    schedule()
  }

  const schedule = (): void => {
    if (cancelled) return
    timer = window.setTimeout(() => {
      void poll()
    }, delayMs)
  }

  /**
   * Acts on a reason to poll ahead of the interval.
   *
   * The pending timer is dropped first, because leaving it would put a second poll
   * on the wire moments after this one for no reason.
   *
   * Only a knock marks the channel as working again. A knock is the doorbell
   * delivering; the other reasons are the page's own initiative or the watchdog's
   * surrender, and neither is evidence the channel has come back. This is what
   * lets the client recover on its own from a dropped channel: once answers start
   * arriving again — a knock, or merely a quiet `{changed:false}` — the next poll
   * puts it on the relaxed interval without anything else having to notice.
   */
  const pollNow = (source: 'knock' | 'refresh' | 'watchdog' = 'knock'): void => {
    if (cancelled) return
    const now = Date.now()
    if (source === 'knock') {
      channelHealthy = true
      resetUnsignalledDelay()
    }
    if (now - lastKnockAt < KNOCK_MIN_INTERVAL_MS) return
    lastKnockAt = now
    if (timer !== null) {
      window.clearTimeout(timer)
      timer = null
    }
    void poll()
  }

  void poll()

  /**
   * Holds the doorbell open, reopens it when the answer comes back, and judges
   * it when nothing comes back at all.
   *
   * The endpoint holds a request for 15 seconds and answers `{changed:false}` when
   * nothing happened, so a quiet room costs one cheap request every 15 seconds per
   * player rather than a poll. When something is written, the answer arrives within
   * milliseconds and `pollNow` fetches the snapshot immediately.
   *
   * A dropped connection is not an error: it is what a mobile network does. The loop
   * backs off from half a second to ten, while the ordinary poll keeps the room
   * correct. The one answer that ends the loop is a rejected seat, because no retry
   * will fix a token the server refuses.
   */
  let signalsClosed = false
  let signalsAbort: AbortController | null = null
  let wakeHidden: (() => void) | null = null
  const hidden = (): boolean =>
    typeof document !== 'undefined' && document.visibilityState === 'hidden'
  const onVisibilityChange = (): void => {
    if (signalsClosed) return
    if (hidden()) {
      signalsAbort?.abort()
      return
    }
    wakeHidden?.()
    wakeHidden = null
    pollNow('refresh')
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }

  const listenForChanges = async (): Promise<void> => {
    let failures = 0
    let reconnectReported = false
    while (!signalsClosed) {
      // A hidden tab keeps the ordinary poll — the seat's liveness is read from
      // it — but not the held doorbell: that is a socket parked in the proxy for
      // as long as a backgrounded room stays open. Folding it here and reopening
      // it on return means a hidden game costs one short poll, and the refresh
      // the visibility handler fires covers everything written while it was away.
      if (hidden()) {
        await new Promise<void>((resolve) => {
          wakeHidden = resolve
        })
        if (signalsClosed) return
        continue
      }
      const controller = new AbortController()
      signalsAbort = controller
      let changed = false
      let answered = false
      // A held request answers within the server's hold plus one round trip, and
      // the watchdog guards exactly that gap. A channel can fail quietly: a proxy
      // that holds the request without forwarding it, a network that drops the
      // connection without the browser noticing — nothing reports an error, so the
      // held request just never answers. Firing aborts it and demotes the channel,
      // which is what puts the poll on the degraded interval it would have had
      // with no channel at all, and forces one poll now rather than waiting out
      // the relaxed interval first.
      let watchdog: number | null = window.setTimeout(() => {
        watchdog = null
        if (cancelled || quietByNature) return
        channelHealthy = false
        resetUnsignalledDelay()
        controller.abort()
        pollNow('watchdog')
      }, CHANNEL_WATCHDOG_MS)
      try {
        const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/events`), {
          method: 'GET',
          cache: 'no-store',
          headers: tokenHeader(input.token),
          signal: controller.signal,
        })
        if (response.status === 401 || response.status === 403) {
          if (watchdog !== null) window.clearTimeout(watchdog)
          return
        }
        if (response.ok) {
          const payload = (await response.json()) as { changed?: boolean }
          answered = true
          changed = payload.changed === true
          failures = 0
          reconnectReported = false
          // Any answer is the channel answering again — a quiet
          // `{changed:false}` as much as a knock. This is what lets a demoted
          // channel recover during a quiet stretch, when the only thing the
          // endpoint has to say is that nothing happened, and a knock never
          // comes to carry the news.
          channelHealthy = true
          resetUnsignalledDelay()
        }
      } catch {
        // Aborted or dropped. Both fall through to the backoff below.
      }
      if (watchdog !== null) window.clearTimeout(watchdog)
      if (signalsClosed) return
      // The abort that got us here was the tab hiding, not a channel failure:
      // folding the doorbell is expected, so it must not count toward the
      // reconnect report or the backoff either.
      if (hidden()) continue
      if (changed) {
        pollNow()
      } else if (!answered) {
        failures += 1
        if (failures === 3 && !reconnectReported) {
          reconnectReported = true
          reportClientEvent({
            kind: 'frustration',
            name: 'reconnect-loop',
            roomId: input.roomId,
            detail: { failures },
          })
        }
        const wait = Math.min(10_000, 500 * 2 ** Math.min(failures, 4))
        await new Promise<void>((resolve) => window.setTimeout(resolve, wait))
      } else {
        // An immediate "nothing" would otherwise spin this loop.
        await new Promise<void>((resolve) => window.setTimeout(resolve, 250))
      }
    }
  }
  void listenForChanges()

  /**
   * Why the watchdog exempts a room that is quiet by nature.
   *
   * A live game cannot be silent past the watchdog's window — the clocks are
   * running, and a timeout settles and rings on its own — so twenty seconds
   * without any answer means the channel is not delivering, and polling tightly
   * is the only way the room keeps up. A waiting room is silent by construction
   * too, but it is the client most dependent on the doorbell: the one event it
   * waits for — an opponent claiming the seat — decides whether the search is
   * still alive, so it is judged with everyone else.
   *
   * A correspondence game is the exception, and it is not a small one. Its held
   * requests answer `{changed:false}` on the same fifteen-second hold as
   * everyone's, so only a genuinely dead channel ever trips the watchdog — but
   * tripping it there would put the game on the degraded poll for the entire week it
   * is allowed to take, for an event that cannot happen more than once in days.
   * The price of not judging it is that a dead channel there is noticed by the
   * next poll rather than by the watchdog, which is the right trade for a room
   * whose fastest possible event is days away.
   */
  const unsubscribe = (): void => {
    cancelled = true
    signalsClosed = true
    signalsAbort?.abort()
    pollAbort?.abort()
    pollAbort = null
    wakeHidden?.()
    wakeHidden = null
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
    if (timer !== null) {
      window.clearTimeout(timer)
      timer = null
    }
  }

  /**
   * Asks the server what the room looks like right now, ahead of the next interval.
   *
   * The intervals above are a cost decision, and a cost decision is the wrong thing
   * to be deciding when the answer is about to be shown to the player as fact. The
   * matchmaking countdown runs on local wall-clock time, so the moment it expires
   * the client is about to tell someone no opponent exists — a claim it has not
   * checked. `refresh` is what lets it check first.
   */
  unsubscribe.refresh = (): void => {
    pollNow('refresh')
  }

  return unsubscribe
}

export async function abortFirstMove(input: { roomId: string; token: string }): Promise<SnapshotResponse> {
  const response = await fetch(apiUrl(`/api/chess/rooms/${input.roomId}/abort-first-move`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: input.token }),
  })
  return parseApiResponse<SnapshotResponse>(response)
}
