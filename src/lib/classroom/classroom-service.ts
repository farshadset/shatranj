import { readClassroomCookie } from './cookie'
import { createHash, randomBytes, randomUUID } from 'crypto'
import { Chess, type Move, type Square } from 'chess.js'

import { ChessApiError } from '@/lib/chess/api-error'
import { notifyLocalRoomChanged, notifyLocalRoomPrefix } from '@/lib/chess/realtime-notify'
import { entitlementsFor, normalizePlan } from '@/lib/plans/entitlements'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import type { Tables } from '@/lib/profile/database.types'
import { clientIp } from '@/lib/security/request-guards'
import { classroomCallLimit } from './limits'
import {
  MAX_CLASSROOM_NAME_LENGTH,
  normalizeClassroomClientId,
  normalizeClassroomName,
} from './http'
import {
  clearStudentLayers,
  replaceLayer,
  sanitizeDrawing,
  sanitizeStoredDrawing,
  withoutLayer,
} from './drawing'
import {
  finishMatch,
  MATCH_MAX_INCREMENT_MS,
  MATCH_MAX_TIME_MS,
  MATCH_MIN_TIME_MS,
  matchOutcome,
  sanitizeMatch,
  settleMatchTimeout,
  turnColourFromFen,
} from './match'
import { canMoveForColour } from './seats'
import {
  EMPTY_DRAWING,
  START_FEN,
  type ClassroomAnalysis,
  type ClassroomControl,
  type ClassroomDrawing,
  type ClassroomEvent,
  type ClassroomMatch,
  type ClassroomMode,
  type ClassroomMove,
  type ClassroomParticipant,
  type ClassroomRole,
  type ClassroomRoom,
  type ClassroomSession,
  type ClassroomSignal,
  type ClassroomState,
  type ClassroomStateAction,
} from './types'
import { filterChatText, NAME_BLOCKED_MESSAGE } from '@/lib/moderation/chat-filter'
import { recordModerationBlock } from '@/lib/moderation/events'
import { withdrawLobbyAdvertisements, withdrawQueueTickets } from '@/lib/chess/lobby-presence'

type RoomRow = Tables<'classroom_rooms'>
type ParticipantRow = Tables<'classroom_participants'>
type EventRow = Tables<'classroom_events'>
type BanRow = Tables<'classroom_bans'>

/**
 * How recently a participant must have polled to count as present.
 *
 * The room is polled by every open tab, so this is generous enough to survive a slow
 * phone connection and short enough that a closed tab frees its seat while the lesson
 * is still going. It is deliberately the same order as the game room's own absence
 * window, because two ideas of "still here" on one site is one too many.
 */
const PARTICIPANT_ACTIVE_MS = 45_000

/** A participant whose tab is gone stops holding a free seat after this. */
const PARTICIPANT_STALE_MS = 2 * 60_000

const CHAT_HISTORY = 80
const SYSTEM_HISTORY = 40
const EVENT_BATCH = 200
const MAX_CHAT_LENGTH = 2_000
const MAX_SIGNAL_BYTES = 96_000

const ROOM_ADJECTIVES = [
  'calm',
  'bright',
  'swift',
  'quiet',
  'brave',
  'clear',
  'warm',
  'sharp',
  'kind',
  'fresh',
  'solid',
  'lucky',
]

const ROOM_NOUNS = [
  'castle',
  'knight',
  'bishop',
  'rook',
  'pawn',
  'queen',
  'board',
  'garden',
  'river',
  'stone',
  'bridge',
  'forest',
]

function requireAdmin() {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new ChessApiError(503, 'CLASSROOM_UNAVAILABLE', 'کلاس درس در این سرور فعال نیست.')
  }
  return admin
}

/**
 * The classroom limits that belong to a plan.
 *
 * The room stores the host's plan at creation, so a student joining an old room
 * gets the capacity the coach had when the class opened rather than whatever
 * either of them has today.
 */
function classroomEntitlements(rawPlan: unknown) {
  return entitlementsFor(normalizePlan(rawPlan), false)
}

/**
 * The doorbell a participant's tab is holding.
 *
 * A seat rather than the whole room: a signal is for one peer, and waking every
 * other tab made a four-person call fetch dozens of full snapshots for every
 * batch of ICE candidates.
 */
export function classroomDoorbellKey(roomId: string, participantId: string): string {
  return `classroom:${roomId}:${participantId}`
}

/** A change everyone should see: the bare key for old tabs, every seat for new. */
function notifyClassroomChanged(roomId: string): void {
  notifyLocalRoomChanged(`classroom:${roomId}`)
  notifyLocalRoomPrefix(`classroom:${roomId}:`)
}

/** A signal for one peer, or everyone when it has no target. */
function notifyClassroomParticipant(roomId: string, participantId: string | null): void {
  if (!participantId) {
    notifyClassroomChanged(roomId)
    return
  }
  notifyLocalRoomChanged(classroomDoorbellKey(roomId, participantId))
}

function mintToken(): string {
  return randomBytes(32).toString('hex')
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)]
}

/**
 * A room id a person can read aloud.
 *
 * The reference uses words rather than a UUID because the id is handed over verbally
 * or pasted into a group chat; six random characters after two words keeps it short
 * enough to type and unique enough that guessing one is not how a stranger finds a
 * lesson. The route still lowercases it before lookup.
 */
export function newClassroomRoomId(): string {
  return `${pick(ROOM_ADJECTIVES)}-${pick(ROOM_NOUNS)}-${randomBytes(3).toString('hex')}`
}

export function readClassroomToken(request: Request, roomId: string): string {
  const header = (request.headers.get('x-classroom-token') ?? '').trim()
  if (header) return header
  return readClassroomCookie(request, roomId)
}

/**
 * The network a person is on, as far as the server can tell.
 *
 * Only this hash is stored; the address itself is never kept or sent to a client.
 * The host header is the fallback for local development, where Next receives no
 * forwarding headers and every phone reaching the laptop's address shares it.
 */
export function classroomNetworkKeyFromRequest(request: Request): string | null {
  const address = clientIp(request)
  const host = request.headers.get('host')?.trim()
  const identity = address ? `ip:${address}` : host ? `host:${host}` : ''
  if (!identity) return null
  return createHash('sha256').update(`classroom-network:${identity}`).digest('hex').slice(0, 40)
}

function epoch(value: string | null | undefined): number {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function emptyDrawing(): ClassroomDrawing {
  return { arrows: [], highlights: [] }
}

function initialState(): ClassroomState {
  return {
    startFen: START_FEN,
    moves: [],
    ply: 0,
    fen: START_FEN,
    pgn: '',
    orientation: 'white',
    onlyCoach: true,
    shareAnalysis: false,
    analysis: null,
    drawing: emptyDrawing(),
    studentDrawing: false,
    drawingEpoch: 0,
    match: null,
    updatedAt: Date.now(),
  }
}

function sanitizeAnalysis(value: unknown): ClassroomAnalysis | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const item = value as Partial<ClassroomAnalysis>
  const square = (candidate: unknown) =>
    typeof candidate === 'string' && /^[a-h][1-8]$/.test(candidate)
  if (typeof item.fen !== 'string' || !item.fen.trim()) return null
  if (typeof item.cp !== 'number' || !Number.isFinite(item.cp)) return null
  if (!square(item.bestFrom) || !square(item.bestTo) || item.bestFrom === item.bestTo) return null
  return {
    fen: item.fen,
    cp: Math.max(-100_000, Math.min(100_000, item.cp)),
    bestFrom: item.bestFrom as Square,
    bestTo: item.bestTo as Square,
    ...(typeof item.bestSan === 'string' ? { bestSan: item.bestSan.slice(0, 20) } : {}),
  }
}

function stateOf(row: RoomRow): ClassroomState {
  const raw = row.state as unknown
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return initialState()
  }
  const value = raw as Partial<ClassroomState>
  const onlyCoach = value.onlyCoach !== false
  const shareAnalysis = onlyCoach && value.shareAnalysis === true
  return {
    ...initialState(),
    ...value,
    moves: Array.isArray(value.moves) ? value.moves : [],
    onlyCoach,
    shareAnalysis,
    analysis: shareAnalysis ? sanitizeAnalysis(value.analysis) : null,
    drawing: sanitizeStoredDrawing(value.drawing),
    studentDrawing: value.studentDrawing === true,
    drawingEpoch:
      typeof value.drawingEpoch === 'number' && Number.isFinite(value.drawingEpoch)
        ? Math.max(0, Math.floor(value.drawingEpoch))
        : 0,
    match: sanitizeMatch(value.match),
  }
}

function toParticipant(row: ParticipantRow): ClassroomParticipant {
  const lastSeenAt = epoch(row.last_seen_at)
  return {
    id: row.id,
    name: row.name,
    role: (row.role === 'host' ? 'host' : 'student') as ClassroomRole,
    control: (['none', 'white', 'black', 'full'].includes(row.control)
      ? row.control
      : 'none') as ClassroomControl,
    chatMuted: row.chat_muted === true,
    micMuted: row.mic_muted === true,
    inCall: (row as ParticipantRow & { in_call?: boolean }).in_call === true,
    joinedAt: epoch(row.joined_at),
    lastSeenAt,
    online: Date.now() - lastSeenAt < PARTICIPANT_ACTIVE_MS,
  }
}

function toEvent(row: EventRow): ClassroomEvent {
  const payload =
    row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : {}
  return {
    id: Number(row.id),
    kind: row.kind as ClassroomEvent['kind'],
    senderId: row.sender_id,
    senderName: row.sender_name,
    targetId: row.target_id,
    payload,
    createdAt: epoch(row.created_at),
  }
}

function hostIsPlaying(state: ClassroomState, participants: ClassroomParticipant[]): boolean {
  if (state.match?.status !== 'active') return false
  const host = participants.find((entry) => entry.role === 'host')
  return Boolean(host && (state.match.whiteId === host.id || state.match.blackId === host.id))
}

function toRoom(row: RoomRow, participants: ClassroomParticipant[], me: ClassroomParticipant): ClassroomRoom {
  const state = stateOf(row)
  if (hostIsPlaying(state, participants)) {
    // A coach who takes a seat is a player. The engine must not handicap the opponent,
    // including an answer that was shared before the match began.
    state.onlyCoach = false
    state.shareAnalysis = false
    state.analysis = null
  }
  return {
    roomId: row.room_id,
    title: row.title,
    hostName: row.host_name,
    mode: row.mode === 'offline' ? 'offline' : 'online',
    openEnrollment: row.open_enrollment,
    state,
    version: row.version,
    createdAt: epoch(row.created_at),
    updatedAt: epoch(row.updated_at),
    maxParticipants: row.participant_limit,
    participantCount: participants.filter((entry) => entry.online).length,
    myRole: me.role,
    myControl: me.control,
  }
}

async function readParticipantRow(roomId: string, token: string): Promise<ParticipantRow> {
  if (!token) {
    throw new ChessApiError(401, 'CLASSROOM_UNAUTHORIZED', 'برای ورود به کلاس به لینک یا شناسه اتاق نیاز است.')
  }
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('classroom_participants')
    .select('*')
    .eq('room_id', roomId)
    .eq('token_hash', hashToken(token))
    .maybeSingle()
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', error.message)
  }
  if (!data) {
    // A kick deletes the seat but leaves a ban that still names this token. Saying
    // "invalid id" here would hide the real reason until the person tries to join
    // again, and an ejected student deserves the reason on the spot.
    const ban = await findActiveBan(roomId, hashToken(token), null, null)
    if (ban) throw banRejection(ban)
    throw new ChessApiError(401, 'CLASSROOM_UNAUTHORIZED', 'شناسه این کلاس معتبر نیست. دوباره وارد شوید.')
  }
  return data
}

/**
 * Checks the seat and keeps it alive while its doorbell is held.
 *
 * The held request is the heartbeat, so the write happens here rather than in a
 * second request when the wait times out. Twenty seconds is shorter than the
 * forty-five-second presence window and long enough that a fifteen-second poll
 * writes at most every other turn.
 */
export async function holdClassroomParticipant(roomId: string, token: string): Promise<string> {
  let row: ParticipantRow
  try {
    row = await readParticipantRow(roomId, token)
  } catch (error: unknown) {
    // A closed room cascades its seats. Without this mapping a poll that lands after
    // the delete reports an invalid token, and the tab never learns the class closed.
    if (error instanceof ChessApiError && error.status === 401) {
      if (!(await classroomRoomExists(roomId))) {
        throw new ChessApiError(404, 'CLASSROOM_NOT_FOUND', 'این کلاس بسته شده است.')
      }
    }
    throw error
  }
  await touchParticipant(row.id, 20_000)
  return row.id
}

function formatRemaining(until: number): string {
  const minutes = Math.max(1, Math.ceil((until - Date.now()) / 60_000))
  if (minutes < 60) return `${minutes.toLocaleString('fa-IR')} دقیقه`
  return `${Math.ceil(minutes / 60).toLocaleString('fa-IR')} ساعت`
}

/**
 * The ban that still holds for this person.
 *
 * A kick deletes the participant, so the token that identified them is gone from
 * the participants table; the ban keeps its hash, the browser's client id and the
 * account name. The account is the durable handle: clearing site data or opening
 * a private window changes the first two but not the name that signed in.
 *
 * Matching happens here rather than in a PostgREST `.or()` because the client id
 * and account name come from a request and would otherwise be filter syntax.
 */
async function findActiveBan(
  roomId: string,
  tokenHash: string | null,
  clientId: string | null,
  username: string | null,
): Promise<BanRow | null> {
  if (!tokenHash && !clientId && !username) return null

  const admin = requireAdmin()
  const { data, error } = await admin
    .from('classroom_bans')
    .select('*')
    .eq('room_id', roomId)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', error.message)
  }
  const now = Date.now()
  return (
    (data ?? []).find((row) => {
      const matches =
        (tokenHash !== null && row.token_hash === tokenHash) ||
        (clientId !== null && row.client_id === clientId) ||
        (username !== null && row.username === username)
      return matches && (row.until === null || epoch(row.until) > now)
    }) ?? null
  )
}

function banRejection(ban: BanRow): ChessApiError {
  if (!ban.until) {
    return new ChessApiError(403, 'CLASSROOM_BANNED', 'شما از این کلاس اخراج شده‌اید.')
  }
  const until = epoch(ban.until)
  return new ChessApiError(
    403,
    'CLASSROOM_BANNED',
    `شما از این کلاس اخراج شده‌اید؛ ${formatRemaining(until)} دیگر می‌توانید دوباره وارد شوید.`,
    { details: { until: ban.until } },
  )
}

async function assertNotBanned(
  roomId: string,
  tokenHash: string | null,
  clientId: string | null,
  username: string | null,
): Promise<void> {
  const ban = await findActiveBan(roomId, tokenHash, clientId, username)
  if (ban) throw banRejection(ban)
}

async function touchParticipant(id: string, minAgeMs = 0): Promise<void> {
  const admin = requireAdmin()
  const seenAt = new Date().toISOString()
  const { error } =
    minAgeMs > 0
      ? await admin
          .from('classroom_participants')
          .update({ last_seen_at: seenAt })
          .eq('id', id)
          .lt('last_seen_at', new Date(Date.now() - minAgeMs).toISOString())
      : await admin.from('classroom_participants').update({ last_seen_at: seenAt }).eq('id', id)
  if (error) {
    console.warn('[classroom] presence write failed', { participantId: id, message: error.message })
  }
}

async function readRoomRow(roomId: string): Promise<RoomRow> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('classroom_rooms')
    .select('*')
    .eq('room_id', roomId)
    .maybeSingle()
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', error.message)
  }
  if (!data) {
    throw new ChessApiError(404, 'CLASSROOM_NOT_FOUND', 'کلاسی با این شناسه پیدا نشد.')
  }
  return data
}

async function classroomRoomExists(roomId: string): Promise<boolean> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('classroom_rooms')
    .select('room_id')
    .eq('room_id', roomId)
    .maybeSingle()
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', error.message)
  }
  return Boolean(data)
}

async function readParticipantRows(roomId: string): Promise<ParticipantRow[]> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('classroom_participants')
    .select('*')
    .eq('room_id', roomId)
    .order('joined_at', { ascending: true })
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', error.message)
  }
  return data ?? []
}

async function readEvents(
  roomId: string,
  participantId: string,
  since?: number,
  before?: number,
): Promise<ClassroomEvent[]> {
  const admin = requireAdmin()
  if (before !== undefined) {
    const { data, error } = await admin
      .from('classroom_events')
      .select('*')
      .eq('room_id', roomId)
      .eq('kind', 'chat')
      .lt('id', before)
      .order('id', { ascending: false })
      .limit(CHAT_HISTORY)
    if (error) {
      throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', error.message)
    }
    return (data ?? []).reverse().map(toEvent)
  }

  if (since === undefined) {
    const [chatsResult, systemResult] = await Promise.all([
      admin
        .from('classroom_events')
        .select('*')
        .eq('room_id', roomId)
        .eq('kind', 'chat')
        .order('id', { ascending: false })
        .limit(CHAT_HISTORY),
      admin
        .from('classroom_events')
        .select('*')
        .eq('room_id', roomId)
        .eq('kind', 'system')
        .order('id', { ascending: false })
        .limit(SYSTEM_HISTORY),
    ])
    const error = chatsResult.error ?? systemResult.error
    if (error) {
      throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', error.message)
    }
    return [...(chatsResult.data ?? []), ...(systemResult.data ?? [])]
      .map(toEvent)
      .sort((left, right) => left.id - right.id)
  }

  const { data, error } = await admin
    .from('classroom_events')
    .select('*')
    .eq('room_id', roomId)
    .gt('id', since)
    .or(`target_id.is.null,target_id.eq.${participantId}`)
    .order('id', { ascending: true })
    .limit(EVENT_BATCH)
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', error.message)
  }
  return (data ?? []).map(toEvent)
}

async function insertSystemEvent(roomId: string, text: string): Promise<void> {
  const admin = requireAdmin()
  const { error } = await admin.from('classroom_events').insert({
    room_id: roomId,
    kind: 'system',
    payload: { text },
  })
  if (error) {
    console.warn('[classroom] system event write failed', { roomId, message: error.message })
  }
}

function derivePosition(state: ClassroomState, ply: number): { fen: string; pgn: string } {
  const chess = new Chess(state.startFen)
  const bounded = Math.max(0, Math.min(ply, state.moves.length))
  for (let index = 0; index < bounded; index += 1) {
    const move = state.moves[index]
    chess.move({ from: move.from, to: move.to, promotion: move.promotion })
  }
  return { fen: chess.fen(), pgn: chess.pgn() }
}

function moveFromChess(move: Move): ClassroomMove {
  const promotion =
    move.promotion === 'q' || move.promotion === 'r' || move.promotion === 'b' || move.promotion === 'n'
      ? move.promotion
      : undefined
  return {
    from: move.from as Square,
    to: move.to as Square,
    san: move.san,
    piece: `${move.color}${move.piece}`,
    color: move.color === 'w' ? 'white' : 'black',
    ...(promotion ? { promotion } : {}),
  }
}

function withPosition(state: ClassroomState, ply: number, patch: Partial<ClassroomState> = {}): ClassroomState {
  const bounded = Math.max(0, Math.min(ply, state.moves.length))
  const position = derivePosition(state, bounded)
  const clearsDrawing = patch.drawing !== undefined
  return {
    ...state,
    ...patch,
    ply: bounded,
    fen: position.fen,
    pgn: position.pgn,
    drawingEpoch: clearsDrawing ? (state.drawingEpoch ?? 0) + 1 : state.drawingEpoch ?? 0,
    updatedAt: Date.now(),
  }
}

function loadState(
  state: ClassroomState,
  action: { fen?: string; pgn?: string; startFen?: string; moves?: string[] },
): ClassroomState {
  if (Array.isArray(action.moves)) {
    const startFen = action.startFen?.trim() || START_FEN
    const chess = new Chess(startFen)
    const moves: ClassroomMove[] = []
    for (const san of action.moves) {
      try {
        const result = chess.move(san)
        if (!result) throw new Error('illegal move')
        moves.push(moveFromChess(result))
      } catch {
        throw new ChessApiError(422, 'CLASSROOM_MOVES_UNREADABLE', 'حرکات این بازی قابل خواندن نیست.')
      }
    }
    return {
      ...state,
      startFen,
      moves,
      ply: 0,
      fen: startFen,
      pgn: '',
      drawing: emptyDrawing(),
      drawingEpoch: (state.drawingEpoch ?? 0) + 1,
      updatedAt: Date.now(),
    }
  }

  if (action.pgn?.trim()) {
    const parsed = new Chess()
    try {
      parsed.loadPgn(action.pgn.trim())
    } catch {
      throw new ChessApiError(422, 'CLASSROOM_PGN_UNREADABLE', 'PGN وارد شده قابل خواندن نیست.')
    }
    const header = parsed.header() as { FEN?: string }
    const startFen = header.FEN?.trim() || START_FEN
    const moves = parsed.history({ verbose: true }).map(moveFromChess)
    return {
      ...state,
      startFen,
      moves,
      ply: 0,
      fen: startFen,
      pgn: parsed.pgn(),
      drawing: emptyDrawing(),
      drawingEpoch: (state.drawingEpoch ?? 0) + 1,
      match: null,
      updatedAt: Date.now(),
    }
  }

  if (action.fen?.trim()) {
    let chess: Chess
    try {
      chess = new Chess(action.fen.trim())
    } catch {
      throw new ChessApiError(422, 'CLASSROOM_FEN_UNREADABLE', 'FEN وارد شده معتبر نیست.')
    }
    return {
      ...state,
      startFen: chess.fen(),
      moves: [],
      ply: 0,
      fen: chess.fen(),
      pgn: '',
      drawing: emptyDrawing(),
      drawingEpoch: (state.drawingEpoch ?? 0) + 1,
      match: null,
      updatedAt: Date.now(),
    }
  }

  throw new ChessApiError(400, 'CLASSROOM_LOAD_EMPTY', 'یک FEN یا PGN برای بارگذاری لازم است.')
}

async function participantCanMove(
  roomId: string,
  me: ClassroomParticipant,
  turn: 'w' | 'b',
  match: ClassroomMatch | null,
): Promise<boolean> {
  const colour = turn === 'w' ? 'white' : 'black'
  if (match) return canMoveForColour(me, [], colour, match)
  if (me.role !== 'host') return canMoveForColour(me, [], colour)

  const rows = await readParticipantRows(roomId)
  const seats = rows.map((row) => ({
    id: row.id,
    role: (row.role === 'host' ? 'host' : 'student') as ClassroomRole,
    control: (['none', 'white', 'black', 'full'].includes(row.control)
      ? row.control
      : 'none') as ClassroomControl,
  }))
  return canMoveForColour(me, seats, colour)
}

function uniqueName(name: string, existing: string[]): string {
  const trimmed = normalizeClassroomName(name, 'دانش‌آموز')
  const taken = new Set(existing.map((entry) => entry.trim().toLowerCase()))
  if (!taken.has(trimmed.toLowerCase())) return trimmed
  // Leave room for the suffix so it is never the part that gets cut off.
  const base = trimmed.slice(0, MAX_CLASSROOM_NAME_LENGTH - 6).trim() || 'دانش‌آموز'
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const candidate = `${base} (${suffix})`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return `${base} (${Date.now().toString(36).slice(-3)})`
}

export async function createClassroom(input: {
  title?: string
  hostName: string
  hostUsername?: string | null
  hostPlan?: string | null
  clientId?: string | null
  mode?: ClassroomMode
  networkKey?: string | null
}): Promise<{ session: ClassroomSession; token: string }> {
  const admin = requireAdmin()
  const token = mintToken()
  // A player entering a classroom is no longer waiting in the chess lobby; the
  // advertisement is withdrawn here rather than left to its deadline. Best
  // effort: the classroom has already been created.
  if (input.clientId) {
    await withdrawLobbyAdvertisements(input.clientId).catch((error: unknown) => {
      console.warn('[classroom] lobby advertisement not withdrawn', error)
    })
    // The queue ticket is the same kind of claim: a seat the queue can still
    // fill while its owner is in a classroom.
    await withdrawQueueTickets(input.clientId).catch((error: unknown) => {
      console.warn('[classroom] queue ticket not withdrawn', error)
    })
  }
  const hostName = normalizeClassroomName(input.hostName, 'مربی')
  const title = (input.title?.trim() || 'کلاس درس').slice(0, 80)
  const hostUsername = input.hostUsername?.trim().toLowerCase() || null
  // The room title and the coach's name are shown to every participant and on
  // the nearby list, so both follow the shared content rule.
  await assertAllowedClassroomText(title, {
    actorKey: hostUsername,
    actorName: hostName,
  })
  await assertAllowedClassroomText(hostName, {
    actorKey: hostUsername,
    actorName: hostName,
  })
  const hostPlan = normalizePlan(input.hostPlan)
  const hostLimits = entitlementsFor(hostPlan, false)
  const clientId = normalizeClassroomClientId(input.clientId)
  const mode: ClassroomMode = input.mode === 'offline' ? 'offline' : 'online'

  let roomRow: RoomRow | null = null
  for (let attempt = 0; attempt < 5 && !roomRow; attempt += 1) {
    const roomId = newClassroomRoomId()
    const { data, error } = await admin
      .from('classroom_rooms')
      .insert({
        room_id: roomId,
        title,
        host_name: hostName,
        host_username: hostUsername,
        host_plan: hostPlan,
        mode,
        network_key: mode === 'offline' ? input.networkKey ?? null : null,
        open_enrollment: true,
        participant_limit: hostLimits.classroomParticipants,
        state: initialState() as unknown as RoomRow['state'],
        version: 1,
      })
      .select('*')
      .single()
    if (error) {
      if (error.code === '23505') continue
      throw new ChessApiError(500, 'CLASSROOM_CREATE_FAILED', error.message)
    }
    roomRow = data
  }

  if (!roomRow) {
    throw new ChessApiError(500, 'CLASSROOM_CREATE_FAILED', 'ساخت کلاس ممکن نشد. دوباره تلاش کنید.')
  }

  const { data: participant, error: participantError } = await admin
    .from('classroom_participants')
    .insert({
      room_id: roomRow.room_id,
      name: hostName,
      token_hash: hashToken(token),
      role: 'host',
      control: 'full',
      client_id: clientId,
      username: hostUsername,
    })
    .select('*')
    .single()

  if (participantError || !participant) {
    await admin.from('classroom_rooms').delete().eq('room_id', roomRow.room_id)
    throw new ChessApiError(500, 'CLASSROOM_CREATE_FAILED', participantError?.message ?? 'ساخت کلاس ممکن نشد.')
  }

  const me = toParticipant(participant)
  const room = toRoom(roomRow, [me], me)
  return {
    token,
    session: { room, participants: [me], events: [], me },
  }
}

export async function findNearbyClassroom(networkKey: string | null): Promise<RoomRow | null> {
  if (!networkKey) return null
  const admin = requireAdmin()
  const createdAfter = new Date(Date.now() - 12 * 60 * 60_000).toISOString()
  const { data, error } = await admin
    .from('classroom_rooms')
    .select('*')
    .eq('mode', 'offline')
    .eq('network_key', networkKey)
    .eq('open_enrollment', true)
    .gte('created_at', createdAfter)
    .order('created_at', { ascending: false })
    .limit(8)
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', error.message)
  }
  if (!data?.length) return null

  const activeAfter = new Date(Date.now() - PARTICIPANT_ACTIVE_MS).toISOString()
  const { data: hosts, error: hostsError } = await admin
    .from('classroom_participants')
    .select('room_id')
    .in('room_id', data.map((row) => row.room_id))
    .eq('role', 'host')
    .gte('last_seen_at', activeAfter)
  if (hostsError) {
    throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', hostsError.message)
  }
  const roomsWithHost = new Set((hosts ?? []).map((row) => row.room_id))
  return data.find((row) => roomsWithHost.has(row.room_id)) ?? null
}

/**
 * A classroom name or title is read by everyone in the room (and the nearby
 * list), so it is held to the same content rule as chat. The refusal is recorded
 * against the account, never the text.
 */
async function assertAllowedClassroomText(
  value: string,
  who: { actorKey?: string | null; actorName?: string | null; roomId?: string | null },
): Promise<void> {
  const verdict = filterChatText(value)
  if (verdict.allowed) return
  await recordModerationBlock({
    scope: 'classroom-name',
    category: verdict.category ?? 'abuse',
    actorKey: who.actorKey ?? null,
    actorName: who.actorName ?? null,
    roomId: who.roomId ?? null,
  })
  throw new ChessApiError(400, 'CLASSROOM_NAME_BLOCKED', NAME_BLOCKED_MESSAGE)
}

export async function joinClassroom(
  roomId: string,
  input: { name?: string; token?: string; clientId?: string | null; username?: string | null },
): Promise<{ session: ClassroomSession; token: string }> {
  const admin = requireAdmin()
  const existingToken = input.token?.trim() ?? ''
  const tokenHash = existingToken ? hashToken(existingToken) : null
  const clientId = normalizeClassroomClientId(input.clientId)
  const username = input.username?.trim().toLowerCase() || null

  await assertNotBanned(roomId, tokenHash, clientId, username)

  if (existingToken) {
    try {
      const existing = await readParticipantRow(roomId, existingToken)
      if (!existing.username && username) {
        await admin.from('classroom_participants').update({ username }).eq('id', existing.id)
      }
      await touchParticipant(existing.id)
      const session = await getClassroomSession(roomId, existingToken)
      return { session, token: existingToken }
    } catch (error) {
      if (!(error instanceof ChessApiError) || error.status !== 401) throw error
    }
  }

  const roomRow = await readRoomRow(roomId)
  if (!roomRow.open_enrollment) {
    throw new ChessApiError(403, 'CLASSROOM_CLOSED', 'ورود آزاد این کلاس بسته است. از مربی بخواهید شما را اضافه کند.')
  }

  const staleBefore = new Date(Date.now() - PARTICIPANT_STALE_MS).toISOString()
  const { error: pruneError } = await admin
    .from('classroom_participants')
    .delete()
    .eq('room_id', roomId)
    .eq('role', 'student')
    .lt('last_seen_at', staleBefore)
  if (pruneError) {
    console.warn('[classroom] stale participant prune failed', { roomId, message: pruneError.message })
  }

  const participants = await readParticipantRows(roomId)
  const limits = classroomEntitlements(roomRow.host_plan)
  if (participants.length >= roomRow.participant_limit) {
    throw new ChessApiError(
      403,
      'CLASSROOM_FULL',
      `ظرفیت این کلاس (طرح ${limits.label}) پر است؛ حداکثر ${roomRow.participant_limit.toLocaleString('fa-IR')} نفر.`,
      { details: { plan: normalizePlan(roomRow.host_plan), limit: roomRow.participant_limit } },
    )
  }

  const token = mintToken()
  const requestedName = input.name ?? 'دانش‌آموز'
  await assertAllowedClassroomText(requestedName, {
    actorKey: username,
    actorName: requestedName.slice(0, 60),
    roomId,
  })
  const name = uniqueName(requestedName, participants.map((entry) => entry.name))
  const { data: participant, error } = await admin
    .from('classroom_participants')
    .insert({
      room_id: roomId,
      name,
      token_hash: hashToken(token),
      role: 'student',
      control: 'none',
      client_id: clientId,
      username,
    })
    .select('*')
    .single()

  if (error || !participant) {
    if (error && error.message.includes('CLASSROOM_FULL')) {
      throw new ChessApiError(
        403,
        'CLASSROOM_FULL',
        `ظرفیت این کلاس (طرح ${limits.label}) پر است؛ حداکثر ${roomRow.participant_limit.toLocaleString('fa-IR')} نفر.`,
        { details: { plan: normalizePlan(roomRow.host_plan), limit: roomRow.participant_limit } },
      )
    }
    throw new ChessApiError(500, 'CLASSROOM_JOIN_FAILED', error?.message ?? 'ورود به کلاس ممکن نشد.')
  }

  await insertSystemEvent(roomId, `${name} به کلاس پیوست.`)
  notifyClassroomChanged(roomId)

  if (clientId) {
    // Joining a class is an activity like starting a game: the lobby
    // advertisement and the queue ticket are no longer honest. Best effort,
    // after the seat exists.
    await withdrawLobbyAdvertisements(clientId).catch((error: unknown) => {
      console.warn('[classroom] lobby advertisement not withdrawn', error)
    })
    await withdrawQueueTickets(clientId).catch((error: unknown) => {
      console.warn('[classroom] queue ticket not withdrawn', error)
    })
  }
  const session = await getClassroomSession(roomId, token)
  return { session, token }
}

/**
 * Applies a flag that has already fallen, and tells the caller whether it did.
 *
 * A poll is enough to close a match whose last move never came. If another request
 * wrote first, the fresh row is returned so the caller still sees a consistent room.
 */
async function settleExpiredMatch(
  roomId: string,
  roomRow: RoomRow,
): Promise<{ row: RoomRow; settled: boolean }> {
  const next = settleMatchTimeout(stateOf(roomRow), Date.now())
  if (!next) return { row: roomRow, settled: false }
  try {
    const updated = await writeState(roomId, roomRow.version, next)
    notifyClassroomChanged(roomId)
    return { row: updated, settled: true }
  } catch (error) {
    if (error instanceof ChessApiError && error.code === 'STALE_VERSION') {
      // Another writer (usually a move) changed the room first. If that write did
      // not settle the flag, the caller must still be allowed to act on the fresh
      // row; reporting `settled` would silently drop the request.
      const fresh = await readRoomRow(roomId)
      return { row: fresh, settled: stateOf(fresh).match?.status !== 'active' }
    }
    throw error
  }
}

export interface ClassroomSeatSummary {
  roomId: string
  title: string
  mode: ClassroomMode
  myRole: ClassroomRole
  participantCount: number
  updatedAt: number
  /** The host's last heartbeat; the lobby counts down from it to the auto-close. */
  hostLastSeenAt: number | null
}

/**
 * What a stored token can still see, without keeping the seat alive.
 *
 * The lobby uses this to offer a coach their open class back. It must not touch
 * `last_seen_at`: a coach who left on purpose is what closes the room, and merely
 * looking at the lobby must not postpone that.
 */
export async function peekClassroom(
  roomId: string,
  token: string,
  username: string | null,
): Promise<ClassroomSeatSummary> {
  const admin = requireAdmin()
  const roomResult = await admin
    .from('classroom_rooms')
    .select('room_id,title,mode,updated_at')
    .eq('room_id', roomId)
    .maybeSingle()
  if (roomResult.error) {
    throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', roomResult.error.message)
  }
  if (!roomResult.data) {
    throw new ChessApiError(404, 'CLASSROOM_NOT_FOUND', 'این کلاس بسته شده است.')
  }
  const [participantRow, participantResult] = await Promise.all([
    readParticipantRow(roomId, token),
    admin.from('classroom_participants').select('role,last_seen_at').eq('room_id', roomId),
  ])
  if (participantResult.error) {
    throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', participantResult.error.message)
  }
  const now = Date.now()
  const online = (participantResult.data ?? []).filter(
    (row) => now - epoch(row.last_seen_at) < PARTICIPANT_ACTIVE_MS,
  ).length
  const hostSeen = (participantResult.data ?? []).find((row) => row.role === 'host')
  // The token lives in a browser, not an account, so a shared device must not
  // advertise one coach's class to whoever signs in next.
  const mine = username !== null && participantRow.username === username
  return {
    roomId: roomResult.data.room_id,
    title: roomResult.data.title,
    mode: roomResult.data.mode === 'offline' ? 'offline' : 'online',
    myRole: mine && participantRow.role === 'host' ? 'host' : 'student',
    participantCount: online,
    updatedAt: epoch(roomResult.data.updated_at),
    hostLastSeenAt: hostSeen ? epoch(hostSeen.last_seen_at) : null,
  }
}

export async function getClassroomSession(
  roomId: string,
  token: string,
  since?: number,
  before?: number,
): Promise<ClassroomSession> {
  let participantRow: ParticipantRow
  try {
    participantRow = await readParticipantRow(roomId, token)
  } catch (error: unknown) {
    // A closed room cascades its participants, so an old token would otherwise be
    // indistinguishable from a token for a room that still exists. Read the room
    // only on this failure path; a deleted room is a closure, not an expired login.
    if (error instanceof ChessApiError && error.status === 401) {
      if (!(await classroomRoomExists(roomId))) {
        throw new ChessApiError(404, 'CLASSROOM_NOT_FOUND', 'این کلاس بسته شده است.')
      }
    }
    throw error
  }
  await touchParticipant(participantRow.id, 10_000)
  const [currentRoomRow, participantRows] = await Promise.all([
    readRoomRow(roomId),
    readParticipantRows(roomId),
  ])
  const roomRow = (await settleExpiredMatch(roomId, currentRoomRow)).row
  const participants = participantRows.map(toParticipant)
  const me = participants.find((entry) => entry.id === participantRow.id) ?? toParticipant(participantRow)
  const events = await readEvents(roomId, me.id, since, before)
  const room = toRoom(roomRow, participants, me)
  return { room, participants, events, me }
}

async function writeState(
  roomId: string,
  expectedVersion: number,
  state: ClassroomState,
): Promise<RoomRow> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('classroom_rooms')
    .update({
      state: state as unknown as RoomRow['state'],
      version: expectedVersion + 1,
      updated_at: new Date().toISOString(),
    })
    .eq('room_id', roomId)
    .eq('version', expectedVersion)
    .select('*')
    .maybeSingle()

  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', error.message)
  }
  if (!data) {
    throw new ChessApiError(409, 'STALE_VERSION', 'کلاس هم‌زمان تغییر کرد؛ وضعیت تازه بارگذاری می‌شود.')
  }
  return data
}

async function updateParticipantControl(roomId: string, participantId: string, control: ClassroomControl): Promise<void> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('classroom_participants')
    .update({ control })
    .eq('room_id', roomId)
    .eq('id', participantId)
    .eq('role', 'student')
    .select('id')
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', error.message)
  }
  if (!data?.length) {
    throw new ChessApiError(404, 'CLASSROOM_TARGET_MISSING', 'این شرکت‌کننده در کلاس نیست.')
  }

  // One player per colour: giving the white seat to a second student takes it from
  // the first, or the board would accept moves from two browsers for the same side.
  if (control === 'white' || control === 'black') {
    const { error: clearError } = await admin
      .from('classroom_participants')
      .update({ control: 'none' })
      .eq('room_id', roomId)
      .eq('role', 'student')
      .eq('control', control)
      .neq('id', participantId)
    if (clearError) {
      throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', clearError.message)
    }
  }
}

async function assignMatchSeats(
  roomId: string,
  rows: ParticipantRow[],
  white: ParticipantRow,
  black: ParticipantRow,
): Promise<void> {
  const admin = requireAdmin()
  const cleared = rows
    .filter(
      (row) =>
        row.role === 'student' && row.id !== white.id && row.id !== black.id,
    )
    .map((row) => row.id)
  if (cleared.length > 0) {
    const { error } = await admin
      .from('classroom_participants')
      .update({ control: 'none' })
      .eq('room_id', roomId)
      .in('id', cleared)
    if (error) {
      throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', error.message)
    }
  }

  const seats: Array<[ParticipantRow, ClassroomControl]> = [
    [white, 'white'],
    [black, 'black'],
  ]
  for (const [player, control] of seats) {
    if (player.role !== 'student') continue
    const { error } = await admin
      .from('classroom_participants')
      .update({ control })
      .eq('room_id', roomId)
      .eq('id', player.id)
    if (error) {
      throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', error.message)
    }
  }
}

type ParticipantChannelPatch = {
  chat_muted?: boolean
  mic_muted?: boolean
}

async function updateParticipantChannels(
  roomId: string,
  participantId: string,
  patch: ParticipantChannelPatch,
): Promise<void> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('classroom_participants')
    .update(patch)
    .eq('room_id', roomId)
    .eq('id', participantId)
    .eq('role', 'student')
    .select('id')
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', error.message)
  }
  if (!data?.length) {
    throw new ChessApiError(404, 'CLASSROOM_TARGET_MISSING', 'این شرکت‌کننده در کلاس نیست.')
  }
}

async function banParticipant(
  roomId: string,
  target: ParticipantRow,
  durationMs: number | null,
): Promise<void> {
  const admin = requireAdmin()
  const until = durationMs === null ? null : new Date(Date.now() + durationMs).toISOString()
  const { error } = await admin.from('classroom_bans').insert({
    room_id: roomId,
    token_hash: target.token_hash,
    client_id: target.client_id,
    username: target.username,
    name: target.name,
    until,
  })
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', error.message)
  }
}

function banDurationLabel(durationMs: number): string {
  if (durationMs < 60 * 60_000) {
    return `${Math.round(durationMs / 60_000).toLocaleString('fa-IR')} دقیقه`
  }
  return `${Math.round(durationMs / (60 * 60_000)).toLocaleString('fa-IR')} ساعت`
}

async function removeParticipant(roomId: string, participantId: string): Promise<void> {
  const admin = requireAdmin()
  const { error } = await admin
    .from('classroom_participants')
    .delete()
    .eq('room_id', roomId)
    .eq('id', participantId)
    .eq('role', 'student')
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', error.message)
  }
}

export async function applyClassroomAction(
  roomId: string,
  token: string,
  action: ClassroomStateAction,
): Promise<ClassroomSession> {
  const participantRow = await readParticipantRow(roomId, token)
  const me = toParticipant(participantRow)
  const settled = await settleExpiredMatch(roomId, await readRoomRow(roomId))
  const roomRow = settled.row
  if (settled.settled) return getClassroomSession(roomId, token)
  const state = stateOf(roomRow)
  const isHost = me.role === 'host'
  const matchActive = state.match?.status === 'active'
  const coachInMatch =
    isHost &&
    state.match?.status === 'active' &&
    (state.match.whiteId === me.id || state.match.blackId === me.id)

  if (action.type === 'move') {
    const chess = new Chess(state.fen)
    if (!(await participantCanMove(roomId, me, chess.turn(), state.match))) {
      throw new ChessApiError(403, 'CLASSROOM_NO_CONTROL', 'اجازه حرکت با این رنگ را ندارید.')
    }
    if (matchActive && state.ply !== state.moves.length) {
      throw new ChessApiError(
        409,
        'CLASSROOM_MATCH_LIVE',
        'در طول مسابقه فقط وضعیت جاری تخته قابل حرکت است.',
      )
    }
    let move: Move
    try {
      const result = chess.move({
        from: action.from,
        to: action.to,
        promotion: action.promotion,
      })
      if (!result) throw new Error('illegal move')
      move = result
    } catch {
      throw new ChessApiError(422, 'CLASSROOM_ILLEGAL_MOVE', 'این حرکت قانونی نیست.')
    }
    let match = state.match
    if (match?.status === 'active') {
      const now = Date.now()
      const turn = turnColourFromFen(state.fen)
      const seat = match.whiteId === me.id ? 'white' : match.blackId === me.id ? 'black' : null
      if (seat !== turn) {
        throw new ChessApiError(403, 'CLASSROOM_NO_CONTROL', 'اجازه حرکت با این رنگ را ندارید.')
      }
      const elapsed = match.turnStartedAt === null ? 0 : Math.max(0, now - match.turnStartedAt)
      const stored = seat === 'white' ? match.whiteTimeMs : match.blackTimeMs
      if (stored - elapsed <= 0) {
        const flagged: ClassroomMatch = {
          ...match,
          whiteTimeMs: turn === 'white' ? 0 : match.whiteTimeMs,
          blackTimeMs: turn === 'black' ? 0 : match.blackTimeMs,
        }
        const next = {
          ...state,
          match: finishMatch(flagged, turn === 'white' ? 'black' : 'white', 'timeout', now),
          updatedAt: now,
        }
        const updated = await writeState(roomId, roomRow.version, next)
        notifyClassroomChanged(roomId)
        return sessionFrom(updated, roomId, token)
      }
      const remaining = stored - elapsed + match.incrementMs
      match = {
        ...match,
        whiteTimeMs: seat === 'white' ? remaining : match.whiteTimeMs,
        blackTimeMs: seat === 'black' ? remaining : match.blackTimeMs,
        turnStartedAt: now,
      }
      // A chess instance built from a FEN has no move history, so threefold
      // repetition cannot be read from it. Replay the line to give the arbiter
      // the history it needs; the fifty-move counter is already in the FEN.
      const line = new Chess(state.startFen)
      for (const played of state.moves.slice(0, state.ply)) {
        line.move({ from: played.from, to: played.to, promotion: played.promotion })
      }
      line.move({ from: action.from, to: action.to, promotion: action.promotion })
      const outcome = matchOutcome(line, seat)
      if (outcome) {
        match = finishMatch(match, outcome.winner, outcome.endReason, now)
      }
    }
    const moves = state.ply < state.moves.length ? state.moves.slice(0, state.ply) : [...state.moves]
    moves.push(moveFromChess(move))
    const next = withPosition(
      { ...state, moves, match },
      moves.length,
      { drawing: emptyDrawing() },
    )
    const updated = await writeState(roomId, roomRow.version, next)
    notifyClassroomChanged(roomId)
    return sessionFrom(updated, roomId, token)
  }

  if (action.type === 'navigate') {
    if (!isHost) {
      throw new ChessApiError(403, 'CLASSROOM_HOST_ONLY', 'جابه‌جایی در بازی فقط توسط مربی انجام می‌شود.')
    }
    if (matchActive) {
      throw new ChessApiError(409, 'CLASSROOM_MATCH_LOCKED', 'در طول مسابقه، جابه‌جایی تخته ممکن نیست.')
    }
    const next = withPosition(state, action.ply, { drawing: emptyDrawing() })
    const updated = await writeState(roomId, roomRow.version, next)
    notifyClassroomChanged(roomId)
    return sessionFrom(updated, roomId, token)
  }

  if (action.type === 'load') {
    if (!isHost) {
      throw new ChessApiError(403, 'CLASSROOM_HOST_ONLY', 'بارگذاری بازی فقط توسط مربی انجام می‌شود.')
    }
    if (matchActive) {
      throw new ChessApiError(409, 'CLASSROOM_MATCH_LOCKED', 'تا پایان مسابقه، بارگذاری بازی ممکن نیست.')
    }
    const next = loadState(state, action)
    const updated = await writeState(roomId, roomRow.version, next)
    notifyClassroomChanged(roomId)
    return sessionFrom(updated, roomId, token)
  }

  if (action.type === 'reset') {
    if (!isHost) {
      throw new ChessApiError(403, 'CLASSROOM_HOST_ONLY', 'بازنشانی تخته فقط توسط مربی انجام می‌شود.')
    }
    if (matchActive) {
      throw new ChessApiError(409, 'CLASSROOM_MATCH_LOCKED', 'ابتدا مسابقه را پایان دهید.')
    }
    const next: ClassroomState = {
      ...initialState(),
      studentDrawing: state.studentDrawing,
      drawingEpoch: (state.drawingEpoch ?? 0) + 1,
    }
    const updated = await writeState(roomId, roomRow.version, next)
    notifyClassroomChanged(roomId)
    return sessionFrom(updated, roomId, token)
  }

  if (action.type === 'drawing') {
    const coachLevel = isHost || me.control === 'full'
    if (!coachLevel && !state.studentDrawing) {
      throw new ChessApiError(
        403,
        'CLASSROOM_DRAWING_CLOSED',
        'دسترسی رسم روی تخته برای دانش‌آموزان فعال نیست.',
      )
    }
    if (typeof action.fen === 'string' && action.fen !== state.fen) {
      return getClassroomSession(roomId, token)
    }
    const ownerId = coachLevel ? null : me.id
    const next = {
      ...state,
      drawing: replaceLayer(state.drawing, ownerId, sanitizeDrawing(action.drawing)),
      updatedAt: Date.now(),
    }
    const updated = await writeState(roomId, roomRow.version, next)
    notifyClassroomChanged(roomId)
    return sessionFrom(updated, roomId, token)
  }

  if (action.type === 'clearDrawing') {
    const coachLevel = isHost || me.control === 'full'
    if (!coachLevel) {
      const next = {
        ...state,
        drawing: withoutLayer(state.drawing, me.id),
        updatedAt: Date.now(),
      }
      const updated = await writeState(roomId, roomRow.version, next)
      notifyClassroomChanged(roomId)
      return sessionFrom(updated, roomId, token)
    }
    const next = {
      ...state,
      drawing: emptyDrawing(),
      drawingEpoch: (state.drawingEpoch ?? 0) + 1,
      updatedAt: Date.now(),
    }
    const updated = await writeState(roomId, roomRow.version, next)
    notifyClassroomChanged(roomId)
    return sessionFrom(updated, roomId, token)
  }

  if (action.type === 'analysis') {
    if (!isHost) {
      throw new ChessApiError(403, 'CLASSROOM_HOST_ONLY', 'ارسال تحلیل فقط توسط مربی انجام می‌شود.')
    }
    if (coachInMatch) {
      throw new ChessApiError(
        409,
        'CLASSROOM_ANALYSIS_LOCKED',
        'در مسابقهٔ فعال، تحلیل برای مربیِ بازیکن خاموش است.',
      )
    }
    if (!state.shareAnalysis) {
      return getClassroomSession(roomId, token)
    }
    const analysis = sanitizeAnalysis(action.analysis)
    if (!analysis || analysis.fen !== state.fen) {
      return getClassroomSession(roomId, token)
    }
    const current = state.analysis
    if (
      current &&
      current.fen === analysis.fen &&
      current.cp === analysis.cp &&
      current.bestFrom === analysis.bestFrom &&
      current.bestTo === analysis.bestTo
    ) {
      return getClassroomSession(roomId, token)
    }
    const updated = await writeState(roomId, roomRow.version, {
      ...state,
      analysis,
      updatedAt: Date.now(),
    })
    notifyClassroomChanged(roomId)
    return sessionFrom(updated, roomId, token)
  }

  if (action.type === 'set') {
    if (!isHost) {
      throw new ChessApiError(403, 'CLASSROOM_HOST_ONLY', 'تنظیمات کلاس فقط توسط مربی تغییر می‌کند.')
    }
    const booleanField = (value: unknown): boolean | undefined => {
      if (value === undefined) return undefined
      if (typeof value !== 'boolean') {
        throw new ChessApiError(400, 'CLASSROOM_BAD_ACTION', 'مقدار تنظیمات نامعتبر است.')
      }
      return value
    }
    const openEnrollment = booleanField(action.openEnrollment)
    const onlyCoach = booleanField(action.onlyCoach)
    const shareAnalysis = booleanField(action.shareAnalysis)
    const studentDrawing = booleanField(action.studentDrawing)

    if (coachInMatch && (onlyCoach === true || shareAnalysis === true)) {
      throw new ChessApiError(
        409,
        'CLASSROOM_ANALYSIS_LOCKED',
        'در مسابقهٔ فعال، تحلیل برای مربیِ بازیکن خاموش است.',
      )
    }

    if (openEnrollment !== undefined) {
      const admin = requireAdmin()
      const { error } = await admin
        .from('classroom_rooms')
        .update({ open_enrollment: openEnrollment, updated_at: new Date().toISOString() })
        .eq('room_id', roomId)
      if (error) {
        throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', error.message)
      }
    }
    const patch: Partial<ClassroomState> = {}
    if (action.orientation === 'white' || action.orientation === 'black') {
      patch.orientation = action.orientation
    }
    if (onlyCoach !== undefined) {
      patch.onlyCoach = onlyCoach
      if (!onlyCoach) {
        patch.shareAnalysis = false
        patch.analysis = null
      }
    }
    if (shareAnalysis !== undefined) {
      patch.shareAnalysis = shareAnalysis && (patch.onlyCoach ?? state.onlyCoach)
      if (!patch.shareAnalysis) patch.analysis = null
    }
    if (studentDrawing !== undefined) {
      patch.studentDrawing = studentDrawing
      // Marks are shared only while access is open. Closing it removes the shared
      // copies; each student's own client keeps its private layer and republishes it
      // when the coach opens access again.
      if (!studentDrawing) patch.drawing = clearStudentLayers(state.drawing)
    }
    if (Object.keys(patch).length === 0) {
      notifyClassroomChanged(roomId)
      return getClassroomSession(roomId, token)
    }
    const updated = await writeState(roomId, roomRow.version, {
      ...state,
      ...patch,
      updatedAt: Date.now(),
    })
    notifyClassroomChanged(roomId)
    return sessionFrom(updated, roomId, token)
  }

  if (action.type === 'control') {
    if (!isHost) {
      throw new ChessApiError(403, 'CLASSROOM_HOST_ONLY', 'تعیین کنترل فقط توسط مربی انجام می‌شود.')
    }
    await updateParticipantControl(roomId, action.participantId, action.control)
    const target = (await readParticipantRows(roomId)).find((entry) => entry.id === action.participantId)
    if (target) {
      const label =
        action.control === 'none'
          ? 'بدون کنترل'
          : action.control === 'white'
            ? 'حرکت با سفید'
            : action.control === 'black'
              ? 'حرکت با سیاه'
              : 'کنترل کامل'
      await insertSystemEvent(roomId, `کنترل «${target.name}» به ${label} تغییر کرد.`)
    }
    notifyClassroomChanged(roomId)
    return getClassroomSession(roomId, token)
  }

  if (action.type === 'moderate') {
    if (!isHost) {
      throw new ChessApiError(403, 'CLASSROOM_HOST_ONLY', 'تنظیم دسترسی‌ها فقط توسط مربی انجام می‌شود.')
    }
    const target = (await readParticipantRows(roomId)).find((entry) => entry.id === action.participantId)
    if (!target || target.role !== 'student') {
      throw new ChessApiError(404, 'CLASSROOM_TARGET_MISSING', 'این شرکت‌کننده در کلاس نیست.')
    }
    const patch: ParticipantChannelPatch = {}
    if (typeof action.chatMuted === 'boolean') patch.chat_muted = action.chatMuted
    if (typeof action.micMuted === 'boolean') patch.mic_muted = action.micMuted
    if (Object.keys(patch).length === 0) {
      throw new ChessApiError(400, 'CLASSROOM_MODERATION_EMPTY', 'دسترسی‌ای برای تغییر انتخاب نشده است.')
    }
    await updateParticipantChannels(roomId, action.participantId, patch)
    const changes: string[] = []
    if (patch.chat_muted !== undefined) {
      changes.push(
        patch.chat_muted
          ? `ارسال پیام «${target.name}» بسته شد.`
          : `ارسال پیام «${target.name}» باز شد.`,
      )
    }
    if (patch.mic_muted !== undefined) {
      changes.push(
        patch.mic_muted ? `صدای «${target.name}» بسته شد.` : `صدای «${target.name}» باز شد.`,
      )
    }
    await insertSystemEvent(roomId, changes.join(' '))
    notifyClassroomChanged(roomId)
    return getClassroomSession(roomId, token)
  }

  if (action.type === 'kick') {
    if (!isHost) {
      throw new ChessApiError(403, 'CLASSROOM_HOST_ONLY', 'حذف شرکت‌کننده فقط توسط مربی انجام می‌شود.')
    }
    const target = (await readParticipantRows(roomId)).find((entry) => entry.id === action.participantId)
    if (!target || target.role !== 'student') {
      throw new ChessApiError(404, 'CLASSROOM_TARGET_MISSING', 'این شرکت‌کننده در کلاس نیست.')
    }
    if (
      matchActive &&
      state.match &&
      (state.match.whiteId === target.id || state.match.blackId === target.id)
    ) {
      throw new ChessApiError(
        409,
        'CLASSROOM_MATCH_PLAYER',
        'این کاربر در مسابقه است؛ ابتدا مسابقه را پایان دهید.',
      )
    }
    const durationMs =
      typeof action.durationMs === 'number' &&
      Number.isFinite(action.durationMs) &&
      action.durationMs > 0
        ? Math.min(action.durationMs, 30 * 24 * 60 * 60_000)
        : null
    await banParticipant(roomId, target, durationMs)
    await removeParticipant(roomId, action.participantId)
    await insertSystemEvent(
      roomId,
      durationMs === null
        ? `${target.name} از کلاس حذف شد.`
        : `${target.name} برای ${banDurationLabel(durationMs)} از کلاس اخراج شد.`,
    )
    notifyClassroomChanged(roomId)
    return getClassroomSession(roomId, token)
  }

  if (action.type === 'startMatch') {
    if (!isHost) {
      throw new ChessApiError(403, 'CLASSROOM_HOST_ONLY', 'شروع مسابقه فقط توسط مربی انجام می‌شود.')
    }
    if (matchActive) {
      throw new ChessApiError(409, 'CLASSROOM_MATCH_ACTIVE', 'یک مسابقه در این کلاس در جریان است.')
    }
    const whiteId = typeof action.whiteId === 'string' ? action.whiteId.trim() : ''
    const blackId = typeof action.blackId === 'string' ? action.blackId.trim() : ''
    if (!whiteId || !blackId || whiteId === blackId) {
      throw new ChessApiError(400, 'CLASSROOM_MATCH_SEATS', 'دو بازیکن مسابقه باید متفاوت باشند.')
    }
    const timeControlMs = Math.floor(Number(action.timeControlMs))
    const incrementMs = Math.floor(Number(action.incrementMs ?? 0))
    if (
      !Number.isFinite(timeControlMs) ||
      timeControlMs < MATCH_MIN_TIME_MS ||
      timeControlMs > MATCH_MAX_TIME_MS ||
      !Number.isFinite(incrementMs) ||
      incrementMs < 0 ||
      incrementMs > MATCH_MAX_INCREMENT_MS
    ) {
      throw new ChessApiError(400, 'CLASSROOM_MATCH_TIME', 'زمان مسابقه یا زمان افزوده معتبر نیست.')
    }
    const rows = await readParticipantRows(roomId)
    const white = rows.find((entry) => entry.id === whiteId)
    const black = rows.find((entry) => entry.id === blackId)
    if (!white || !black) {
      throw new ChessApiError(404, 'CLASSROOM_TARGET_MISSING', 'یکی از بازیکنان در کلاس نیست.')
    }
    const now = Date.now()
    const match: ClassroomMatch = {
      id: randomUUID(),
      whiteId: white.id,
      blackId: black.id,
      whiteName: white.name,
      blackName: black.name,
      timeControlMs,
      incrementMs,
      whiteTimeMs: timeControlMs,
      blackTimeMs: timeControlMs,
      turnStartedAt: now,
      status: 'active',
      winner: null,
      endReason: null,
      startedAt: now,
      finishedAt: null,
    }
    const next: ClassroomState = {
      ...initialState(),
      orientation: 'white',
      onlyCoach: state.onlyCoach,
      shareAnalysis: state.shareAnalysis,
      analysis: null,
      studentDrawing: state.studentDrawing,
      drawingEpoch: (state.drawingEpoch ?? 0) + 1,
      match,
      updatedAt: now,
    }
    const updated = await writeState(roomId, roomRow.version, next)
    // Seats follow a committed match. Doing this before the write meant a lost
    // version race left the controls moved for a match that never started.
    try {
      await assignMatchSeats(roomId, rows, white, black)
    } catch (seatError: unknown) {
      console.warn('[classroom] match seat write failed', {
        roomId,
        message: seatError instanceof Error ? seatError.message : String(seatError),
      })
    }
    await insertSystemEvent(
      roomId,
      `مسابقه بین «${white.name}» (سفید) و «${black.name}» (سیاه) آغاز شد.`,
    )
    notifyClassroomChanged(roomId)
    return sessionFrom(updated, roomId, token)
  }

  if (action.type === 'endMatch') {
    if (!isHost) {
      throw new ChessApiError(403, 'CLASSROOM_HOST_ONLY', 'پایان مسابقه فقط توسط مربی انجام می‌شود.')
    }
    if (state.match?.status !== 'active') return getClassroomSession(roomId, token)
    const now = Date.now()
    const next: ClassroomState = {
      ...state,
      match: finishMatch(state.match, null, 'ended', now),
      updatedAt: now,
    }
    const updated = await writeState(roomId, roomRow.version, next)
    await insertSystemEvent(roomId, 'مسابقه توسط مربی پایان یافت.')
    notifyClassroomChanged(roomId)
    return sessionFrom(updated, roomId, token)
  }

  throw new ChessApiError(400, 'CLASSROOM_ACTION_UNKNOWN', 'این عملیات در کلاس پشتیبانی نمی‌شود.')
}

async function sessionFrom(row: RoomRow, roomId: string, token: string): Promise<ClassroomSession> {
  return getClassroomSession(roomId, token)
}

export async function postClassroomChat(
  roomId: string,
  token: string,
  text: string,
): Promise<ClassroomEvent> {
  const participantRow = await readParticipantRow(roomId, token)
  const me = toParticipant(participantRow)
  if (me.chatMuted) {
    throw new ChessApiError(403, 'CLASSROOM_CHAT_MUTED', 'مربی ارسال پیام شما را بسته است.')
  }
  const body = text.trim().slice(0, MAX_CHAT_LENGTH)
  if (!body) {
    throw new ChessApiError(400, 'CLASSROOM_EMPTY_CHAT', 'پیام خالی است.')
  }
  // Checked here rather than only in the route so the refusal can be recorded
  // against the sender: the text itself is never stored.
  const verdict = filterChatText(body)
  if (!verdict.allowed) {
    await recordModerationBlock({
      scope: 'chat',
      category: verdict.category ?? 'abuse',
      actorKey: (participantRow as { username?: string | null }).username ?? null,
      actorName: me.name,
      roomId,
    })
    throw new ChessApiError(400, 'CLASSROOM_CHAT_BLOCKED', NAME_BLOCKED_MESSAGE)
  }
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('classroom_events')
    .insert({
      room_id: roomId,
      kind: 'chat',
      sender_id: me.id,
      sender_name: me.name,
      payload: { text: body },
    })
    .select('*')
    .single()
  if (error || !data) {
    throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', error?.message ?? 'ارسال پیام ممکن نشد.')
  }
  await touchParticipant(me.id, 10_000)
  notifyClassroomChanged(roomId)
  return toEvent(data)
}

async function readClassroomCallLimit(roomId: string): Promise<number> {
  const admin = requireAdmin()
  const { data, error } = await admin
    .from('classroom_rooms')
    .select('participant_limit')
    .eq('room_id', roomId)
    .maybeSingle()
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_READ_FAILED', error.message)
  }
  return classroomCallLimit((data as { participant_limit?: number } | null)?.participant_limit)
}

export async function postClassroomSignal(
  roomId: string,
  token: string,
  targetId: string | null,
  signal: ClassroomSignal,
): Promise<void> {
  const participantRow = await readParticipantRow(roomId, token)
  const me = toParticipant(participantRow)
  if (targetId) {
    const target = (await readParticipantRows(roomId)).find((entry) => entry.id === targetId)
    if (!target) {
      throw new ChessApiError(404, 'CLASSROOM_TARGET_MISSING', 'طرف مقابل در کلاس نیست.')
    }
  }
  const payload = JSON.stringify(signal)
  if (payload.length > MAX_SIGNAL_BYTES) {
    throw new ChessApiError(413, 'CLASSROOM_SIGNAL_TOO_LARGE', 'پیام تماس بیش از حد بزرگ است.')
  }
  const admin = requireAdmin()

  if (signal.type === 'media') {
    const limit = await readClassroomCallLimit(roomId)
    const { data: seated, error: seatError } = await admin.rpc(
      'claim_classroom_call_seat' as never,
      {
        p_room_id: roomId,
        p_participant_id: me.id,
        p_limit: limit,
      } as never,
    )
    if (seatError) {
      throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', seatError.message)
    }
    if (seated !== true) {
      throw new ChessApiError(
        409,
        'CLASSROOM_CALL_FULL',
        `ظرفیت تماس صوتی این کلاس (${limit.toLocaleString('fa-IR')} نفر) پر است.`,
      )
    }
    notifyClassroomChanged(roomId)
  } else if (signal.type === 'hangup') {
    const { error: releaseError } = await admin.rpc(
      'release_classroom_call_seat' as never,
      { p_room_id: roomId, p_participant_id: me.id } as never,
    )
    if (releaseError) {
      throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', releaseError.message)
    }
    notifyClassroomChanged(roomId)
  }

  const { error } = await admin.from('classroom_events').insert({
    room_id: roomId,
    kind: 'signal',
    sender_id: me.id,
    sender_name: me.name,
    target_id: targetId,
    payload: signal as unknown as EventRow['payload'],
  })
  if (error) {
    throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', error.message)
  }
  await touchParticipant(me.id, 10_000)
  notifyClassroomParticipant(roomId, targetId)
}

export async function leaveClassroom(
  roomId: string,
  token: string,
  mode?: 'leave' | 'close',
): Promise<void> {
  const participantRow = await readParticipantRow(roomId, token)
  const me = toParticipant(participantRow)
  const admin = requireAdmin()

  if (me.role === 'host') {
    // A request without a mode keeps the historical meaning for the host: close the
    // room. The newer dialog sends `leave` explicitly when the coach wants to step
    // out without ending the class.
    if (mode === 'leave') {
      const { error } = await admin
        .from('classroom_participants')
        .update({
          last_seen_at: new Date(0).toISOString(),
          in_call: false,
          call_joined_at: null,
        } as never)
        .eq('id', me.id)
      if (error) {
        throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', error.message)
      }
      await insertSystemEvent(roomId, 'مربی از کلاس خارج شد؛ کلاس به‌زودی بسته می‌شود.')
      notifyClassroomChanged(roomId)
      return
    }

    const { error } = await admin.from('classroom_rooms').delete().eq('room_id', roomId)
    if (error) {
      throw new ChessApiError(500, 'CLASSROOM_WRITE_FAILED', error.message)
    }
    notifyClassroomChanged(roomId)
    return
  }

  if (mode === 'close') {
    throw new ChessApiError(403, 'CLASSROOM_NOT_HOST', 'فقط مربی می‌تواند کلاس را ببندد.')
  }

  await removeParticipant(roomId, me.id)
  await insertSystemEvent(roomId, `${me.name} کلاس را ترک کرد.`)
  notifyClassroomChanged(roomId)
}

export async function heartbeatClassroom(roomId: string, token: string): Promise<void> {
  const participantRow = await readParticipantRow(roomId, token)
  await touchParticipant(participantRow.id)
}
