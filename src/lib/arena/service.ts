import { randomUUID } from 'crypto'

import { playerSessionUsername } from '@/lib/auth/player-session-guard'
import {
  abandonWaitingRoom,
  findClientOpenGame,
  readGame,
} from '@/lib/chess/supabase-game-store'
import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import type { RoomSession } from '@/lib/chess/types'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { finalFensForRooms } from '@/lib/history/site-games'
import { arenaCategoryForTimeControl } from './category'
import { ArenaError, translateArenaError } from './errors'
import { assignArenaPlaces, timelineMonthKeyForIso } from './timeline'
import type {
  ArenaCategory,
  ArenaCategoryRatings,
  ArenaEventView,
  ArenaMatchStatus,
  ArenaMatchView,
  ArenaMyMatchView,
  ArenaQueueView,
  ArenaResult,
  ArenaRoomHandoff,
  ArenaSelectedView,
  ArenaStanding,
  ArenaState,
  ArenaStateResponse,
  ArenaStatus,
  ArenaViewer,
} from './types'

const NO_SHOW_MS = 2 * 60 * 1000
const QUEUE_TTL_MS = 70_000

interface ArenaRow {
  id: string
  title: string
  category: ArenaCategory
  time_control_ms: number
  increment_ms: number
  min_rating: number
  max_rating: number | null
  starts_at: string
  ends_at: string
  is_published: boolean
  cancelled_at: string | null
  finalized_at: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

interface ParticipantRow {
  arena_id: string
  profile_id: string
  username: string
  points: number
  games_played: number
  wins: number
  draws: number
  losses: number
  joined_at: string
}

interface QueueRow {
  id: string
  arena_id: string
  profile_id: string
  status: 'waiting' | 'matched' | 'cancelled'
  match_id: string | null
  joined_at: string
  expires_at: string
}

interface MatchRow {
  id: string
  arena_id: string
  white_profile_id: string
  black_profile_id: string
  white_username: string
  black_username: string
  white_rating: number
  black_rating: number
  status: ArenaMatchStatus
  room_id: string | null
  result: ArenaResult | null
  white_score: number
  black_score: number
  created_at: string
  started_at: string | null
  settled_at: string | null
  cancelled_at: string | null
  cancel_reason: string | null
}

function requireDb() {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new ArenaError(503, 'INTERNAL_ERROR', 'اتصال به دیتابیس برقرار نیست.')
  }
  return admin
}

function table(name: string): any {
  return requireDb().from(name as never) as never
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await (requireDb().rpc as any)(name, args)
  if (error) throw error
  return data as T
}

function arenaStatus(row: ArenaRow, now: Date): ArenaStatus {
  if (row.cancelled_at) return 'cancelled'
  if (!row.is_published) return 'draft'
  if (row.finalized_at || now.getTime() >= Date.parse(row.ends_at)) return 'finished'
  if (now.getTime() >= Date.parse(row.starts_at)) return 'active'
  return 'upcoming'
}

function toEventView(
  row: ArenaRow,
  now: Date,
  counts: {
    participants: Map<string, number>
    queues: Map<string, number>
    reminders: Set<string>
  },
): ArenaEventView {
  return {
    id: row.id,
    title: row.title,
    category: arenaCategoryForTimeControl(
      Number(row.time_control_ms),
      Number(row.increment_ms),
    ),
    timeControlMs: Number(row.time_control_ms),
    incrementMs: Number(row.increment_ms),
    minRating: Number(row.min_rating),
    maxRating: row.max_rating === null ? null : Number(row.max_rating),
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    status: arenaStatus(row, now),
    isPublished: row.is_published,
    participantCount: counts.participants.get(row.id) ?? 0,
    queueCount: counts.queues.get(row.id) ?? 0,
    isReminder: counts.reminders.has(row.id),
  }
}

function toStanding(
  row: ParticipantRow,
  place: number,
  profileId: string | null,
  awardPoints = 0,
): ArenaStanding {
  return {
    profileId: row.profile_id,
    username: row.username,
    points: Number(row.points),
    gamesPlayed: Number(row.games_played),
    wins: Number(row.wins),
    draws: Number(row.draws),
    losses: Number(row.losses),
    place,
    awardPoints,
    isMe: row.profile_id === profileId,
  }
}

function toMatchView(
  row: MatchRow,
  arenaTitle: string,
  viewer: ArenaViewer | null,
): ArenaMatchView {
  const myColor =
    viewer === null
      ? null
      : row.white_profile_id === viewer.profileId
        ? 'white'
        : row.black_profile_id === viewer.profileId
          ? 'black'
          : null
  const opponentUsername =
    myColor === 'white'
      ? row.black_username
      : myColor === 'black'
        ? row.white_username
        : null
  const opponentRating =
    myColor === 'white'
      ? Number(row.black_rating)
      : myColor === 'black'
        ? Number(row.white_rating)
        : null
  return {
    id: row.id,
    arenaId: row.arena_id,
    arenaTitle,
    whiteUsername: row.white_username,
    blackUsername: row.black_username,
    whiteRating: Number(row.white_rating),
    blackRating: Number(row.black_rating),
    whiteScore: Number(row.white_score),
    blackScore: Number(row.black_score),
    result: row.result,
    status: row.status,
    roomId: row.room_id,
    createdAt: row.created_at,
    endedAt: row.settled_at ?? row.cancelled_at,
    myColor,
    opponentUsername,
    opponentRating,
    cancelReason: row.cancel_reason,
    lastFen: null,
  }
}

const DEFAULT_RATINGS: ArenaCategoryRatings = {
  bullet: 1200,
  blitz: 1200,
  rapid: 1200,
  daily: 1200,
}

function isArenaCategory(value: string): value is ArenaCategory {
  return value === 'bullet' || value === 'blitz' || value === 'rapid'
}

export async function resolveArenaViewer(request: Request): Promise<ArenaViewer | null> {
  const sessionUsername = await playerSessionUsername(request)
  if (!sessionUsername) return null
  const normalized = sessionUsername.trim().toLowerCase()
  const { data, error } = await table('profiles')
    .select('id, username, rating, rating_key')
    .eq('normalized_username', normalized)
    .maybeSingle()
  if (error) throw error
  const row = data as
    | { id: string; username: string; rating: number | null; rating_key: string | null }
    | null
  if (!row) {
    throw new ArenaError(401, 'NO_SESSION', 'حساب کاربری این نشست پیدا نشد. دوباره وارد شو.')
  }
  let ratingKey = row.rating_key
  if (!ratingKey) {
    ratingKey = randomUUID()
    const updated = await table('profiles')
      .update({ rating_key: ratingKey })
      .eq('id', row.id)
      .select('rating_key')
      .single()
    if (updated.error) throw updated.error
  }
  const { data: categoryRows, error: categoryError } = await table('player_category_ratings')
    .select('category, rating')
    .eq('player_key', `u:${ratingKey}`)
  if (categoryError) throw categoryError
  const ratings: ArenaCategoryRatings = { ...DEFAULT_RATINGS }
  for (const entry of (categoryRows ?? []) as Array<{ category: string; rating: number }>) {
    if (entry.category in ratings) {
      ratings[entry.category as keyof ArenaCategoryRatings] = Number(entry.rating)
    }
  }
  return {
    profileId: row.id,
    username: row.username,
    rating: Number(row.rating ?? 1200),
    seatKey: `u:${ratingKey}`,
    categoryRatings: ratings,
  }
}

async function requireViewer(request: Request): Promise<ArenaViewer> {
  const viewer = await resolveArenaViewer(request)
  if (!viewer) {
    throw new ArenaError(401, 'NO_SESSION', 'برای ورود به آرنا باید وارد حساب کاربری شوی.')
  }
  return viewer
}

async function readArena(arenaId: string): Promise<ArenaRow | null> {
  const { data, error } = await table('arena_events')
    .select('*')
    .eq('id', arenaId)
    .maybeSingle()
  if (error) throw error
  return (data as ArenaRow | null) ?? null
}

async function readMatch(matchId: string): Promise<MatchRow | null> {
  const { data, error } = await table('arena_matches')
    .select('*')
    .eq('id', matchId)
    .maybeSingle()
  if (error) throw error
  return (data as MatchRow | null) ?? null
}

async function readOpenMatch(profileId: string): Promise<MatchRow | null> {
  const { data, error } = await table('arena_matches')
    .select('*')
    .or(`white_profile_id.eq.${profileId},black_profile_id.eq.${profileId}`)
    .in('status', ['matched', 'playing'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return (data as MatchRow | null) ?? null
}

async function readWaitingQueue(profileId: string): Promise<QueueRow | null> {
  const { data, error } = await table('arena_queue')
    .select('*')
    .eq('profile_id', profileId)
    .eq('status', 'waiting')
    .gt('expires_at', new Date().toISOString())
    .order('joined_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return (data as QueueRow | null) ?? null
}

async function cancelMatch(matchId: string, reason: string): Promise<void> {
  const { error } = await table('arena_matches')
    .update({ status: 'cancelled', cancelled_at: new Date().toISOString(), cancel_reason: reason })
    .eq('id', matchId)
    .in('status', ['matched', 'playing'])
  if (error) throw error
}

function gameResultForArena(row: {
  status: string
  winner: string | null
  draw_reason: string | null
}): 'white' | 'black' | 'draw' | 'void' | null {
  if (row.status === 'waiting' || row.status === 'active') return null
  if (row.winner === 'white' || row.winner === 'black') return row.winner
  const reason = (row.draw_reason ?? '').toLowerCase()
  if (reason.startsWith('aborted:') || reason === 'aborted') return 'void'
  if (row.status === 'draw' || row.status === 'timeout' || row.status === 'checkmate' || row.status === 'finished') {
    return 'draw'
  }
  return null
}

/**
 * Brings an arena's finished boards into its table, cancels matches nobody
 * showed up for, and leaves still-live matches alone. Idempotent: the SQL
 * scorer ignores a match that already has `settled_at`.
 */
export async function settleArenaMatches(arenaId: string): Promise<void> {
  const { data, error } = await table('arena_matches')
    .select('*')
    .eq('arena_id', arenaId)
    .in('status', ['matched', 'playing'])
    .order('created_at', { ascending: true })
  if (error) throw error
  const matches = (data ?? []) as MatchRow[]
  const now = Date.now()
  for (const match of matches) {
    if (!match.room_id) {
      const created = Date.parse(match.created_at)
      if (Number.isFinite(created) && now - created > NO_SHOW_MS) {
        await cancelMatch(match.id, 'no_show').catch((cancelError: unknown) => {
          console.warn('[arena] no-show cancel failed', match.id, cancelError)
        })
      }
      continue
    }
    const row = await readGame(match.room_id).catch(() => null)
    if (!row) {
      if (match.started_at && now - Date.parse(match.started_at) > NO_SHOW_MS) {
        await cancelMatch(match.id, 'room_missing').catch(() => undefined)
      }
      continue
    }
    if (row.status === 'waiting') {
      const started = match.started_at ? Date.parse(match.started_at) : Date.parse(match.created_at)
      if (Number.isFinite(started) && now - started > NO_SHOW_MS) {
        await cancelMatch(match.id, 'no_show').catch(() => undefined)
        await getSupabaseRoomService()
          .abortArenaRoom(match.room_id)
          .catch((abortError: unknown) => {
            console.warn('[arena] no-show room abort failed', match.room_id, abortError)
          })
      }
      continue
    }
    if (row.status === 'active') continue
    const result = gameResultForArena(row)
    if (!result) continue
    await rpc('record_arena_result', { p_match_id: match.id, p_result: result }).catch(
      (scoreError: unknown) => {
        console.warn('[arena] result recording failed', match.id, scoreError)
      },
    )
  }
}

export async function finalizeArena(arenaId: string): Promise<void> {
  const arena = await readArena(arenaId)
  if (!arena) throw new ArenaError(404, 'ARENA_NOT_FOUND', 'این آرنا پیدا نشد.')
  if (arena.finalized_at) return
  await settleArenaMatches(arenaId)
  const result = await rpc<{ finalized: boolean; roomIds: string[] }>('finalize_arena', {
    p_arena_id: arenaId,
    p_month_key: timelineMonthKeyForIso(arena.ends_at),
  }).catch((error: unknown) => {
    throw translateArenaError(error)
  })
  const roomIds = Array.isArray(result?.roomIds) ? result.roomIds : []
  await Promise.all(
    roomIds.map((roomId) =>
      getSupabaseRoomService()
        .abortArenaRoom(roomId)
        .catch((error: unknown) => {
          console.warn('[arena] failed to abort room at arena end', roomId, error)
        }),
    ),
  )
}

export async function reconcileExpiredArenas(now: Date): Promise<void> {
  const nowIso = now.toISOString()
  const { data, error } = await table('arena_events')
    .select('id')
    .is('finalized_at', null)
    .eq('is_published', true)
    .lte('ends_at', nowIso)
  if (error) {
    console.warn('[arena] could not scan expired arenas', error)
    return
  }
  for (const row of (data ?? []) as Array<{ id: string }>) {
    await finalizeArena(row.id).catch((finalizeError: unknown) => {
      console.warn('[arena] could not finalize expired arena', row.id, finalizeError)
    })
  }
  await table('arena_queue')
    .update({ status: 'cancelled', cancelled_at: nowIso })
    .eq('status', 'waiting')
    .lte('expires_at', nowIso)
    .then(({ error: queueError }: { error?: unknown }) => {
      if (queueError) console.warn('[arena] could not prune expired queue tickets', queueError)
    })
}

export async function enforceArenaRoomExpiry(roomId: string): Promise<void> {
  const { data, error } = await table('arena_matches')
    .select('*')
    .eq('room_id', roomId)
    .maybeSingle()
  if (error || !data) return
  const match = data as MatchRow
  const arena = await readArena(match.arena_id).catch(() => null)
  if (!arena) return
  const now = Date.now()
  const ended =
    Boolean(arena.cancelled_at) ||
    Boolean(arena.finalized_at) ||
    now >= Date.parse(arena.ends_at)
  if (!ended) return
  if (!arena.finalized_at) {
    await finalizeArena(arena.id).catch((finalizeError: unknown) => {
      console.warn('[arena] room expiry finalize failed', arena.id, finalizeError)
    })
  } else {
    const row = await readGame(roomId).catch(() => null)
    if (row && (row.status === 'waiting' || row.status === 'active')) {
      await getSupabaseRoomService()
        .abortArenaRoom(roomId)
        .catch((abortError: unknown) => {
          console.warn('[arena] room expiry abort failed', roomId, abortError)
        })
    }
  }
}

async function createWhiteRoom(
  viewer: ArenaViewer,
  match: MatchRow,
  arena: ArenaRow,
): Promise<ArenaRoomHandoff | null> {
  if (match.white_profile_id !== viewer.profileId) return null
  if (match.room_id) return null
  const key = viewer.seatKey
  let created: { snapshot: { roomId: string }; session: RoomSession }
  try {
    created = await getSupabaseRoomService().createRoom({
      name: viewer.username,
      timeControlMs: Number(arena.time_control_ms),
      incrementMs: Number(arena.increment_ms),
      clientId: key,
      matchmakingOpen: false,
    })
  } catch (error: unknown) {
    console.warn('[arena] room create failed', match.id, error)
    await cancelMatch(match.id, 'room_create_failed').catch(() => undefined)
    throw new ArenaError(503, 'INTERNAL_ERROR', 'ساخت تختهٔ بازی ممکن نشد. دوباره تلاش کن.')
  }
  const roomId = created.snapshot.roomId
  try {
    const attached = await rpc<{ attached: boolean; roomId: string | null }>(
      'arena_attach_room',
      {
        p_match_id: match.id,
        p_profile_id: viewer.profileId,
        p_room_id: roomId,
      },
    )
    if (!attached.attached) {
      await abandonWaitingRoom(roomId, key).catch(() => undefined)
      throw new ArenaError(409, 'MATCH_NOT_OPEN', 'این بازی قبلاً باز شده است؛ صفحه را تازه کن.')
    }
  } catch (error: unknown) {
    await abandonWaitingRoom(roomId, key).catch(() => undefined)
    if (error instanceof ArenaError) throw error
    await cancelMatch(match.id, 'room_attach_failed').catch(() => undefined)
    throw translateArenaError(error)
  }
  return {
    roomId,
    matchId: match.id,
    arenaId: arena.id,
    arenaTitle: arena.title,
    session: created.session,
  }
}

async function hasOtherActiveGame(viewer: ArenaViewer, open: { roomId: string; status: string }): Promise<boolean> {
  if (open.status !== 'active') return false
  const { data, error } = await table('arena_matches')
    .select('id')
    .eq('room_id', open.roomId)
    .maybeSingle()
  if (error) throw error
  return !data
}

export async function joinArenaQueue(
  request: Request,
  arenaId: string,
): Promise<ArenaStateResponse> {
  const viewer = await requireViewer(request)
  const arena = await readArena(arenaId)
  if (!arena) throw new ArenaError(404, 'ARENA_NOT_FOUND', 'این آرنا پیدا نشد.')

  await reconcileExpiredArenas(new Date()).catch(() => undefined)
  const open = await findClientOpenGame(viewer.seatKey).catch(() => null)
  if (open && (await hasOtherActiveGame(viewer, open))) {
    throw new ArenaError(409, 'ALREADY_IN_GAME', 'تو یک بازی فعال دیگر داری؛ اول آن را تمام کن.')
  }
  const openArenaMatch = await readOpenMatch(viewer.profileId)
  if (openArenaMatch) {
    await settleArenaMatches(openArenaMatch.arena_id).catch((settleError: unknown) => {
      console.warn('[arena] settle before enqueue failed', openArenaMatch.id, settleError)
    })
  }
  await settleArenaMatches(arenaId).catch((settleError: unknown) => {
    console.warn('[arena] settle arena before enqueue failed', arenaId, settleError)
  })

  let queueResult: { status: 'waiting' | 'matched'; matchId?: string; existing?: boolean }
  try {
    queueResult = await rpc('enqueue_arena', {
      p_arena_id: arenaId,
      p_profile_id: viewer.profileId,
    })
  } catch (error: unknown) {
    throw translateArenaError(error)
  }

  let room: ArenaRoomHandoff | null = null
  if (queueResult.status === 'matched' && queueResult.matchId) {
    const match = await readMatch(queueResult.matchId)
    if (match && match.white_profile_id === viewer.profileId && !match.room_id && !queueResult.existing) {
      room = await createWhiteRoom(viewer, match, arena)
    }
  }

  const stateResult = await buildArenaState(request, {
    arenaId,
    viewer,
    now: new Date(),
    skipReconcile: true,
  })
  return {
    ...stateResult,
    room: room ?? stateResult.room ?? null,
  }
}

export async function leaveArenaQueue(
  request: Request,
  arenaId: string,
): Promise<ArenaStateResponse> {
  const viewer = await requireViewer(request)
  await rpc('dequeue_arena', { p_arena_id: arenaId, p_profile_id: viewer.profileId }).catch(
    (error: unknown) => {
      throw translateArenaError(error)
    },
  )
  return buildArenaState(request, { arenaId, viewer, now: new Date(), skipReconcile: true })
}

export async function setArenaReminder(
  request: Request,
  arenaId: string,
  enabled: boolean,
): Promise<ArenaState> {
  const viewer = await requireViewer(request)
  const arena = await readArena(arenaId)
  if (!arena || !arena.is_published) {
    throw new ArenaError(404, 'ARENA_NOT_FOUND', 'این آرنا پیدا نشد.')
  }
  if (enabled) {
    const { error } = await table('arena_reminders').upsert(
      { arena_id: arenaId, profile_id: viewer.profileId },
      { onConflict: 'arena_id,profile_id', ignoreDuplicates: true },
    )
    if (error) throw error
  } else {
    const { error } = await table('arena_reminders')
      .delete()
      .eq('arena_id', arenaId)
      .eq('profile_id', viewer.profileId)
    if (error) throw error
  }
  const result = await buildArenaState(request, {
    arenaId,
    viewer,
    now: new Date(),
    skipReconcile: true,
  })
  return result.state
}

export async function claimArenaRoom(
  request: Request,
  matchId: string,
): Promise<{ roomId: string; session: RoomSession; arenaId: string; arenaTitle: string }> {
  const viewer = await requireViewer(request)
  const match = await readMatch(matchId)
  if (!match) throw new ArenaError(404, 'MATCH_NOT_FOUND', 'این بازی پیدا نشد.')
  if (match.white_profile_id !== viewer.profileId && match.black_profile_id !== viewer.profileId) {
    throw new ArenaError(403, 'NOT_A_PARTICIPANT', 'این بازی مال تو نیست.')
  }
  if (match.status === 'finished' || match.status === 'cancelled') {
    throw new ArenaError(409, 'MATCH_CANCELLED', 'این بازی تمام شده است.')
  }
  if (!match.room_id) {
    throw new ArenaError(409, 'MATCH_NOT_OPEN', 'هنوز تختهٔ این بازی آماده نشده است.')
  }
  const arena = await readArena(match.arena_id)
  if (!arena) throw new ArenaError(404, 'ARENA_NOT_FOUND', 'این آرنا پیدا نشد.')
  if (arena.cancelled_at || arena.finalized_at || Date.now() >= Date.parse(arena.ends_at)) {
    throw new ArenaError(409, 'ARENA_ENDED', 'این آرنا به پایان رسیده است.')
  }
  if (match.white_profile_id === viewer.profileId) {
    throw new ArenaError(
      409,
      'MATCH_NOT_OPEN',
      'صندلی سفید فقط در همان لحظهٔ شروع به مرورگرت داده می‌شود؛ بازی را از همان تب باز کن.',
    )
  }
  let joined: { session: RoomSession }
  try {
    joined = await getSupabaseRoomService().joinRoom({
      roomId: match.room_id,
      name: viewer.username,
      clientId: viewer.seatKey,
      skipHostPresenceCheck: true,
    })
  } catch (error: unknown) {
    console.warn('[arena] black join failed', match.id, error)
    throw new ArenaError(
      409,
      'MATCH_NOT_OPEN',
      'صندلی این بازی قابل گرفتن نیست. اگر همین مرورگر بازی را باز کرده، از فهرست بازی‌های باز ادامه بده.',
    )
  }
  return {
    roomId: match.room_id,
    session: joined.session,
    arenaId: arena.id,
    arenaTitle: arena.title,
  }
}

async function buildArenaState(
  request: Request,
  options: {
    arenaId?: string | null
    viewer?: ArenaViewer | null
    now?: Date
    skipReconcile?: boolean
  } = {},
): Promise<ArenaStateResponse> {
  const now = options.now ?? new Date()
  const nowIso = now.toISOString()
  if (!options.skipReconcile) await reconcileExpiredArenas(now)
  const viewer = options.viewer === undefined ? await resolveArenaViewer(request) : options.viewer

  const { data: eventData, error: eventError } = await table('arena_events')
    .select('*')
    .order('starts_at', { ascending: false })
  if (eventError) throw eventError
  const rows = ((eventData ?? []) as ArenaRow[]).filter((row) => row.is_published && !row.cancelled_at)

  const participantCounts = new Map<string, number>()
  const queueCounts = new Map<string, number>()
  const reminders = new Set<string>()
  if (rows.length > 0) {
    const ids = rows.map((row) => row.id)
    const [participantsRes, queuesRes, remindersRes] = await Promise.all([
      table('arena_participants').select('arena_id').in('arena_id', ids),
      table('arena_queue')
        .select('arena_id')
        .in('arena_id', ids)
        .eq('status', 'waiting')
        .gt('expires_at', nowIso),
      viewer
        ? table('arena_reminders').select('arena_id').eq('profile_id', viewer.profileId).in('arena_id', ids)
        : Promise.resolve({ data: [], error: null }),
    ])
    if (participantsRes.error) throw participantsRes.error
    if (queuesRes.error) throw queuesRes.error
    if (remindersRes.error) throw remindersRes.error
    for (const row of (participantsRes.data ?? []) as Array<{ arena_id: string }>) {
      participantCounts.set(row.arena_id, (participantCounts.get(row.arena_id) ?? 0) + 1)
    }
    for (const row of (queuesRes.data ?? []) as Array<{ arena_id: string }>) {
      queueCounts.set(row.arena_id, (queueCounts.get(row.arena_id) ?? 0) + 1)
    }
    for (const row of (remindersRes.data ?? []) as Array<{ arena_id: string }>) {
      reminders.add(row.arena_id)
    }
  }

  const counts = { participants: participantCounts, queues: queueCounts, reminders }
  const events = rows.map((row) => toEventView(row, now, counts))
  const active = events.filter((event) => event.status === 'active')
  const upcoming = events
    .filter((event) => event.status === 'upcoming')
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
  const history = events.filter((event) => event.status === 'finished')

  for (const event of active) {
    await settleArenaMatches(event.id).catch((error: unknown) => {
      console.warn('[arena] active settle failed', event.id, error)
    })
  }

  let myMatchRow: MatchRow | null = null
  let myMatchHandoff: ArenaRoomHandoff | null = null
  if (viewer) {
    myMatchRow = await readOpenMatch(viewer.profileId)
    if (myMatchRow) {
      const matchArena = await readArena(myMatchRow.arena_id)
      if (matchArena) {
        const ended = matchArena.cancelled_at || matchArena.finalized_at || now.getTime() >= Date.parse(matchArena.ends_at)
        if (ended) {
          if (!options.skipReconcile) {
            await finalizeArena(matchArena.id).catch(() => undefined)
            myMatchRow = await readOpenMatch(viewer.profileId)
          } else if (!matchArena.finalized_at) {
            myMatchRow = null
          }
        }
      }
    }
    if (myMatchRow && !myMatchRow.room_id && myMatchRow.white_profile_id === viewer.profileId) {
      const matchArena = await readArena(myMatchRow.arena_id)
      if (matchArena) {
        myMatchHandoff = await createWhiteRoom(viewer, myMatchRow, matchArena).catch(
          (error: unknown) => {
            console.warn('[arena] white room creation during state failed', error)
            return null
          },
        )
        if (myMatchHandoff) {
          myMatchRow = { ...myMatchRow, room_id: myMatchHandoff.roomId, status: 'playing' }
        }
      }
    }
  }

  const myWaitingQueue = viewer ? await readWaitingQueue(viewer.profileId) : null
  let myQueues: ArenaQueueView[] = []
  let myQueueSelected: ArenaQueueView | null = null
  if (viewer && myWaitingQueue) {
    const queueArena = await readArena(myWaitingQueue.arena_id)
    if (queueArena && !queueArena.cancelled_at && !queueArena.finalized_at) {
      const view: ArenaQueueView = {
        arenaId: queueArena.id,
        arenaTitle: queueArena.title,
        queueId: myWaitingQueue.id,
        joinedAt: myWaitingQueue.joined_at,
        expiresAt: myWaitingQueue.expires_at,
      }
      myQueues = [view]
    }
  }

  let myMatch: ArenaMyMatchView | null = null
  if (viewer && myMatchRow && (myMatchRow.status === 'matched' || myMatchRow.status === 'playing')) {
    const matchArena = rows.find((row) => row.id === myMatchRow!.arena_id)
    if (matchArena) {
      const color = myMatchRow.white_profile_id === viewer.profileId ? 'white' : 'black'
      myMatch = {
        matchId: myMatchRow.id,
        arenaId: myMatchRow.arena_id,
        arenaTitle: matchArena.title,
        roomId: myMatchRow.room_id,
        color,
        opponentUsername:
          color === 'white' ? myMatchRow.black_username : myMatchRow.white_username,
        opponentRating:
          color === 'white' ? Number(myMatchRow.black_rating) : Number(myMatchRow.white_rating),
        status: myMatchRow.status,
      }
    }
  }

  const requested = options.arenaId ? events.find((event) => event.id === options.arenaId) ?? null : null
  const preferredActive = myMatch ? active.find((event) => event.id === myMatch!.arenaId) : null
  const selectedEvent =
    requested ??
    preferredActive ??
    active[0] ??
    upcoming[0] ??
    history[0] ??
    null

  let selected: ArenaSelectedView | null = null
  let refreshHandoff = myMatchHandoff
  if (selectedEvent) {
    const selectedRow = rows.find((row) => row.id === selectedEvent.id)!
    const [
      standingsRes,
      awardsRes,
      myStandingRes,
      liveMatchesRes,
      matchesRes,
      finishedCountRes,
      recentCountRes,
    ] = await Promise.all([
      table('arena_participants')
        .select('*')
        .eq('arena_id', selectedEvent.id)
        .order('points', { ascending: false })
        .order('games_played', { ascending: false })
        .order('wins', { ascending: false })
        .order('joined_at', { ascending: true })
        .limit(100),
      table('arena_awards')
        .select('profile_id, points')
        .eq('arena_id', selectedEvent.id),
      viewer
        ? table('arena_participants')
            .select('*')
            .eq('arena_id', selectedEvent.id)
            .eq('profile_id', viewer.profileId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      table('arena_matches')
        .select('*')
        .eq('arena_id', selectedEvent.id)
        .in('status', ['matched', 'playing'])
        .order('created_at', { ascending: false })
        .limit(16),
      table('arena_matches')
        .select('*')
        .eq('arena_id', selectedEvent.id)
        .eq('status', 'finished')
        .order('created_at', { ascending: false })
        .limit(12),
      table('arena_matches')
        .select('id', { count: 'exact', head: true })
        .eq('arena_id', selectedEvent.id)
        .eq('status', 'finished'),
      table('arena_matches')
        .select('id', { count: 'exact', head: true })
        .eq('arena_id', selectedEvent.id)
        .eq('status', 'finished'),
    ])
    if (standingsRes.error) throw standingsRes.error
    if (awardsRes.error) throw awardsRes.error
    if (myStandingRes.error) throw myStandingRes.error
    if (liveMatchesRes.error) throw liveMatchesRes.error
    if (matchesRes.error) throw matchesRes.error
    if (finishedCountRes.error) throw finishedCountRes.error
    if (recentCountRes.error) throw recentCountRes.error
    const awardPointsByProfile = new Map<string, number>(
      ((awardsRes.data ?? []) as Array<{ profile_id: string; points: number }>).map((row) => [
        row.profile_id,
        Number(row.points),
      ]),
    )
    const participantRows = (standingsRes.data ?? []) as ParticipantRow[]
    const placeByProfile = new Map(
      assignArenaPlaces(
        participantRows.map((row) => ({
          arenaId: selectedEvent.id,
          profileId: row.profile_id,
          username: row.username,
          points: Number(row.points),
          gamesPlayed: Number(row.games_played),
          wins: Number(row.wins),
          draws: Number(row.draws),
          losses: Number(row.losses),
        })),
      ).map((placement) => [placement.profileId, placement.place]),
    )
    const standings = participantRows.map((row, index) =>
      toStanding(
        row,
        placeByProfile.get(row.profile_id) ?? index + 1,
        viewer?.profileId ?? null,
        awardPointsByProfile.get(row.profile_id) ?? 0,
      ),
    )
    const myParticipant = myStandingRes.data as ParticipantRow | null
    let myStanding = standings.find((row) => row.isMe) ?? null
    if (myParticipant && !myStanding) {
      const { data: higherRows, error: countError } = await table('arena_participants')
        .select('points, games_played')
        .eq('arena_id', selectedEvent.id)
        .gt('games_played', 0)
      if (countError) throw countError
      const myPoints = Number(myParticipant.points)
      const myGames = Number(myParticipant.games_played)
      const higherDistinct = new Set(
        ((higherRows ?? []) as Array<{ points: number; games_played: number }>)
          .map((row) => ({ points: Number(row.points), games: Number(row.games_played) }))
          .filter(
            (row) =>
              row.points > myPoints || (row.points === myPoints && row.games > myGames),
          )
          .map((row) => `${row.points}:${row.games}`),
      ).size
      myStanding = toStanding(
        myParticipant,
        higherDistinct + 1,
        viewer?.profileId ?? null,
        awardPointsByProfile.get(myParticipant.profile_id) ?? 0,
      )
    }
    const categoryRating = viewer ? viewer.categoryRatings[selectedEvent.category] : null
    const ratingEligible =
      categoryRating !== null &&
      categoryRating >= selectedEvent.minRating &&
      (selectedEvent.maxRating === null || categoryRating <= selectedEvent.maxRating)
    myQueueSelected = myQueues.find((queue) => queue.arenaId === selectedEvent.id) ?? null

    let blockReason: string | null = null
    if (!viewer) {
      blockReason = 'برای ورود به آرنا وارد حساب کاربری شو.'
    } else if (selectedEvent.status === 'upcoming') {
      blockReason = 'این آرنا هنوز شروع نشده است. می‌توانی یادآوری بگیری.'
    } else if (selectedEvent.status === 'finished') {
      blockReason = 'این آرنا به پایان رسیده است.'
    } else if (!ratingEligible) {
      blockReason = `رتبهٔ ${selectedEvent.category === 'bullet' ? 'بولت' : selectedEvent.category === 'blitz' ? 'بلیتز' : 'راپید'} تو (${categoryRating ?? 1200}) بیرون از بازهٔ ${selectedEvent.minRating}${selectedEvent.maxRating === null ? '+' : ` تا ${selectedEvent.maxRating}`} است.`
    } else if (myMatch && myMatch.arenaId !== selectedEvent.id) {
      blockReason = 'تو در یک بازی آرنای دیگر هستی؛ اول آن را تمام کن.'
    } else if (!myMatch && myQueues.some((queue) => queue.arenaId !== selectedEvent.id)) {
      blockReason = 'تو در صف یک آرنای دیگر هستی؛ اول از آن خارج شو.'
    }
    const sameArenaMatch = myMatch && myMatch.arenaId === selectedEvent.id
    const canQueue =
      Boolean(viewer) &&
      selectedEvent.status === 'active' &&
      ratingEligible &&
      !myMatch &&
      !myQueueSelected &&
      !myQueues.some((queue) => queue.arenaId !== selectedEvent.id)

    const liveRows = (liveMatchesRes.data ?? []) as MatchRow[]
    const recentRows = (matchesRes.data ?? []) as MatchRow[]
    const roomIds = Array.from(
      new Set(
        [...liveRows, ...recentRows]
          .map((row) => row.room_id)
          .filter((roomId): roomId is string => Boolean(roomId)),
      ),
    )
    const finalFens = await finalFensForRooms(
      roomIds.map((id) => ({ id, startFen: null })),
    )
    const withFen = (row: MatchRow): ArenaMatchView => ({
      ...toMatchView(row, selectedRow.title, viewer),
      lastFen: row.room_id ? finalFens.get(row.room_id) ?? null : null,
    })
    const liveMatches = liveRows.map(withFen)
    const recentMatches = recentRows.map(withFen)
    selected = {
      arena: toEventView(selectedRow, now, {
        participants: participantCounts,
        queues: queueCounts,
        reminders,
      }),
      categoryRating,
      ratingEligible,
      standings,
      myStanding,
      liveMatches,
      recentMatches,
      finishedMatchCount: Number(finishedCountRes.count ?? 0),
      recentMatchCount: Number(recentCountRes.count ?? 0),
      myQueue: myQueueSelected,
      canQueue,
      blockReason: sameArenaMatch ? null : blockReason,
    }
  }

  const state: ArenaState = {
    now: nowIso,
    viewer,
    active,
    upcoming,
    history,
    selected,
    myQueues,
    myMatch,
  }
  return { state, room: refreshHandoff }
}

export async function watchArenaMatch(
  matchId: string,
): Promise<{
  roomId: string
  session: RoomSession
  arenaId: string
  arenaTitle: string
  matchId: string
}> {
  const match = await readMatch(matchId)
  if (!match) throw new ArenaError(404, 'MATCH_NOT_FOUND', 'این بازی پیدا نشد.')
  const arena = await readArena(match.arena_id)
  if (!arena || !arena.is_published) {
    throw new ArenaError(404, 'MATCH_NOT_FOUND', 'این بازی پیدا نشد.')
  }
  if (!match.room_id) {
    throw new ArenaError(409, 'MATCH_NOT_OPEN', 'هنوز تختهٔ این بازی آماده نشده است.')
  }
  const result = await getSupabaseRoomService().watchRoom(match.room_id)
  if (!result) throw new ArenaError(404, 'MATCH_NOT_FOUND', 'این بازی پیدا نشد.')
  return {
    ...result,
    arenaId: arena.id,
    arenaTitle: arena.title,
    matchId: match.id,
  }
}

export async function getArenaState(
  request: Request,
  arenaId?: string | null,
): Promise<ArenaStateResponse> {
  return buildArenaState(request, { arenaId: arenaId ?? null, now: new Date() })
}

export { QUEUE_TTL_MS }
