import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { ArenaError } from './errors'
import { isSameTehranDay } from './schedule'
import { finalizeArena } from './service'
import type { ArenaCategory, ArenaStatus } from './types'

const MAX_TIME_CONTROL_MS = 2 * 60 * 60 * 1000
const MIN_TIME_CONTROL_MS = 15 * 1000

export interface AdminArena {
  id: string
  title: string
  category: ArenaCategory
  timeControlMs: number
  incrementMs: number
  minRating: number
  maxRating: number | null
  startsAt: string
  endsAt: string
  isPublished: boolean
  cancelledAt: string | null
  finalizedAt: string | null
  createdAt: string
  status: ArenaStatus
  participantCount: number
  waitingCount: number
  openMatches: number
  totalMatches: number
}

export interface AdminArenaData {
  now: string
  arenas: AdminArena[]
}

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
  created_at: string
}

export interface ArenaInput {
  title?: unknown
  category?: unknown
  timeControlMs?: unknown
  incrementMs?: unknown
  minRating?: unknown
  maxRating?: unknown
  startsAt?: unknown
  endsAt?: unknown
  isPublished?: unknown
}

function requireDb() {
  const admin = getSupabaseAdmin()
  if (!admin) throw new ArenaError(503, 'INTERNAL_ERROR', 'اتصال به دیتابیس برقرار نیست.')
  return admin
}

function table(name: string): any {
  return requireDb().from(name as never) as never
}

function toAdminArena(
  row: ArenaRow,
  now: Date,
  counts: {
    participants: Map<string, number>
    waiting: Map<string, number>
    openMatches: Map<string, number>
    totalMatches: Map<string, number>
  },
): AdminArena {
  let status: ArenaStatus
  if (row.cancelled_at) status = 'cancelled'
  else if (!row.is_published) status = 'draft'
  else if (row.finalized_at || now.getTime() >= Date.parse(row.ends_at)) status = 'finished'
  else if (now.getTime() >= Date.parse(row.starts_at)) status = 'active'
  else status = 'upcoming'
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    timeControlMs: Number(row.time_control_ms),
    incrementMs: Number(row.increment_ms),
    minRating: Number(row.min_rating),
    maxRating: row.max_rating === null ? null : Number(row.max_rating),
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    isPublished: row.is_published,
    cancelledAt: row.cancelled_at,
    finalizedAt: row.finalized_at,
    createdAt: row.created_at,
    status,
    participantCount: counts.participants.get(row.id) ?? 0,
    waitingCount: counts.waiting.get(row.id) ?? 0,
    openMatches: counts.openMatches.get(row.id) ?? 0,
    totalMatches: counts.totalMatches.get(row.id) ?? 0,
  }
}

export async function getAdminArenaData(): Promise<AdminArenaData> {
  const now = new Date()
  const nowIso = now.toISOString()
  const { data, error } = await table('arena_events')
    .select('*')
    .order('starts_at', { ascending: false })
  if (error) throw error
  const rows = (data ?? []) as ArenaRow[]
  const counts = {
    participants: new Map<string, number>(),
    waiting: new Map<string, number>(),
    openMatches: new Map<string, number>(),
    totalMatches: new Map<string, number>(),
  }
  if (rows.length > 0) {
    const ids = rows.map((row) => row.id)
    const [participantsRes, queueRes, matchesRes] = await Promise.all([
      table('arena_participants').select('arena_id').in('arena_id', ids),
      table('arena_queue')
        .select('arena_id')
        .in('arena_id', ids)
        .eq('status', 'waiting')
        .gt('expires_at', nowIso),
      table('arena_matches').select('arena_id, status').in('arena_id', ids),
    ])
    if (participantsRes.error) throw participantsRes.error
    if (queueRes.error) throw queueRes.error
    if (matchesRes.error) throw matchesRes.error
    for (const row of (participantsRes.data ?? []) as Array<{ arena_id: string }>) {
      counts.participants.set(row.arena_id, (counts.participants.get(row.arena_id) ?? 0) + 1)
    }
    for (const row of (queueRes.data ?? []) as Array<{ arena_id: string }>) {
      counts.waiting.set(row.arena_id, (counts.waiting.get(row.arena_id) ?? 0) + 1)
    }
    for (const row of (matchesRes.data ?? []) as Array<{ arena_id: string; status: string }>) {
      counts.totalMatches.set(row.arena_id, (counts.totalMatches.get(row.arena_id) ?? 0) + 1)
      if (row.status === 'matched' || row.status === 'playing') {
        counts.openMatches.set(row.arena_id, (counts.openMatches.get(row.arena_id) ?? 0) + 1)
      }
    }
  }
  return {
    now: nowIso,
    arenas: rows.map((row) => toAdminArena(row, now, counts)),
  }
}

function normalizeInput(input: ArenaInput, current?: ArenaRow): {
  title: string
  category: ArenaCategory
  time_control_ms: number
  increment_ms: number
  min_rating: number
  max_rating: number | null
  starts_at: string
  ends_at: string
  is_published: boolean
} {
  const title = String(input.title ?? current?.title ?? '').trim()
  if (title.length < 2 || title.length > 80) {
    throw new ArenaError(400, 'INVALID_TITLE', 'عنوان آرنا باید بین ۲ تا ۸۰ نویسه باشد.')
  }
  const categoryRaw = String(input.category ?? current?.category ?? '')
  if (categoryRaw !== 'bullet' && categoryRaw !== 'blitz' && categoryRaw !== 'rapid') {
    throw new ArenaError(400, 'INVALID_CATEGORY', 'دسته‌بندی آرنا معتبر نیست.')
  }
  const timeControlMs = Math.floor(Number(input.timeControlMs ?? current?.time_control_ms ?? 0))
  if (
    !Number.isFinite(timeControlMs) ||
    timeControlMs < MIN_TIME_CONTROL_MS ||
    timeControlMs > MAX_TIME_CONTROL_MS
  ) {
    throw new ArenaError(400, 'INVALID_TIME_CONTROL', 'زمان بازی معتبر نیست.')
  }
  const incrementMs = Math.floor(Number(input.incrementMs ?? current?.increment_ms ?? 0))
  if (!Number.isFinite(incrementMs) || incrementMs < 0 || incrementMs > 60_000) {
    throw new ArenaError(400, 'INVALID_INCREMENT', 'زمان افزایشی معتبر نیست.')
  }
  const minRating = Math.floor(Number(input.minRating ?? current?.min_rating ?? 500))
  const maxRaw = input.maxRating === undefined ? current?.max_rating ?? null : input.maxRating
  const maxRating =
    maxRaw === null || maxRaw === undefined || maxRaw === '' ? null : Math.floor(Number(maxRaw))
  if (
    !Number.isFinite(minRating) ||
    minRating < 0 ||
    minRating > 4000 ||
    (maxRating !== null && (!Number.isFinite(maxRating) || maxRating < 100 || maxRating > 5000)) ||
    (maxRating !== null && maxRating < minRating)
  ) {
    throw new ArenaError(400, 'INVALID_RATING_RANGE', 'بازهٔ ریتینگ معتبر نیست.')
  }
  const startsRaw = String(input.startsAt ?? current?.starts_at ?? '')
  const endsRaw = String(input.endsAt ?? current?.ends_at ?? '')
  const starts = Date.parse(startsRaw)
  const ends = Date.parse(endsRaw)
  if (!Number.isFinite(starts) || !Number.isFinite(ends) || ends <= starts) {
    throw new ArenaError(400, 'INVALID_SCHEDULE', 'زمان پایان باید بعد از زمان شروع باشد.')
  }
  if (!isSameTehranDay(new Date(starts).toISOString(), new Date(ends).toISOString())) {
    throw new ArenaError(
      400,
      'INVALID_SCHEDULE',
      'آرنا باید در یک روز برگزار شود؛ زمان پایان باید در همان روز باشد.',
    )
  }
  const isPublished =
    input.isPublished === undefined
      ? current?.is_published ?? true
      : Boolean(input.isPublished)
  return {
    title,
    category: categoryRaw,
    time_control_ms: timeControlMs,
    increment_ms: incrementMs,
    min_rating: minRating,
    max_rating: maxRating,
    starts_at: new Date(starts).toISOString(),
    ends_at: new Date(ends).toISOString(),
    is_published: isPublished,
  }
}

export async function createArenaEvent(input: ArenaInput): Promise<AdminArena> {
  const row = normalizeInput(input)
  const { data, error } = await table('arena_events')
    .insert({ ...row, created_by: null })
    .select('*')
    .single()
  if (error) throw error
  const created = data as ArenaRow
  return toAdminArena(created, new Date(), {
    participants: new Map(),
    waiting: new Map(),
    openMatches: new Map(),
    totalMatches: new Map(),
  })
}

export async function updateArenaEvent(arenaId: string, input: ArenaInput): Promise<AdminArena> {
  const { data: existingData, error: existingError } = await table('arena_events')
    .select('*')
    .eq('id', arenaId)
    .maybeSingle()
  if (existingError) throw existingError
  const existing = existingData as ArenaRow | null
  if (!existing) throw new ArenaError(404, 'ARENA_NOT_FOUND', 'این آرنا پیدا نشد.')
  if (existing.finalized_at || existing.cancelled_at) {
    throw new ArenaError(409, 'ARENA_FINALIZED', 'آرنای پایان‌یافته یا لغوشده قابل ویرایش نیست.')
  }
  const row = normalizeInput(input, existing)
  const { data, error } = await table('arena_events')
    .update({ ...row, updated_at: new Date().toISOString() })
    .eq('id', arenaId)
    .select('*')
    .single()
  if (error) throw error
  const updated = data as ArenaRow
  return toAdminArena(updated, new Date(), {
    participants: new Map(),
    waiting: new Map(),
    openMatches: new Map(),
    totalMatches: new Map(),
  })
}

export async function setArenaPublished(arenaId: string, isPublished: boolean): Promise<void> {
  const { data, error } = await table('arena_events')
    .select('*')
    .eq('id', arenaId)
    .maybeSingle()
  if (error) throw error
  const existing = data as ArenaRow | null
  if (!existing) throw new ArenaError(404, 'ARENA_NOT_FOUND', 'این آرنا پیدا نشد.')
  if (existing.finalized_at || existing.cancelled_at) {
    throw new ArenaError(409, 'ARENA_FINALIZED', 'آرنای پایان‌یافته یا لغوشده قابل ویرایش نیست.')
  }
  const updated = await table('arena_events')
    .update({ is_published: isPublished, updated_at: new Date().toISOString() })
    .eq('id', arenaId)
  if (updated.error) throw updated.error
}

export async function cancelArenaEvent(arenaId: string): Promise<void> {
  const { data, error } = await table('arena_events')
    .select('*')
    .eq('id', arenaId)
    .maybeSingle()
  if (error) throw error
  const existing = data as ArenaRow | null
  if (!existing) throw new ArenaError(404, 'ARENA_NOT_FOUND', 'این آرنا پیدا نشد.')
  if (existing.finalized_at) return
  const nowIso = new Date().toISOString()
  const updated = await table('arena_events')
    .update({ cancelled_at: nowIso, updated_at: nowIso })
    .eq('id', arenaId)
  if (updated.error) throw updated.error
  await finalizeArena(arenaId)
}

export async function deleteArenaHistory(arenaId: string): Promise<void> {
  const { data, error } = await table('arena_events')
    .select('*')
    .eq('id', arenaId)
    .maybeSingle()
  if (error) throw error
  const existing = data as ArenaRow | null
  if (!existing) throw new ArenaError(404, 'ARENA_NOT_FOUND', 'این آرنا پیدا نشد.')
  if (
    !existing.cancelled_at &&
    !existing.finalized_at &&
    Date.parse(existing.ends_at) > Date.now()
  ) {
    throw new ArenaError(
      409,
      'ARENA_NOT_FINISHED',
      'فقط تاریخچهٔ آرنای پایان‌یافته یا لغوشده قابل حذف است.',
    )
  }
  const removed = await table('arena_events').delete().eq('id', arenaId)
  if (removed.error) throw removed.error
}
