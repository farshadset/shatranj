import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { enqueueAnalysis } from './store'
import { engineVariantName } from './engine'
import {
  AUDIT_ENGINE_DEPTH,
  AUDIT_MAX_SERVER_GAMES,
  AUDIT_MIN_PLIES,
  decideAudit,
  dayBoundsUtc,
  iranDateKey,
  previousDay,
  seededRandom,
  weightedSample,
  type AuditDecision,
} from './audit-rules'

/**
 * The daily anti-cheat audit: choosing which games get an engine pass, and
 * recording who did them.
 *
 * The selection is a weighted random sample, seeded by the audit day, so the
 * same day produces the same list however often the planner runs. Games already
 * queued or reviewed are never chosen again; the row in `anti_cheat_audit_games`
 * is both the record and the exclusion set.
 *
 * The owner's laptop runs the same selection with `planLaptopAudit` and records
 * its games with `recordAuditGame`; the server's planner (`runDailyAudit`) then
 * sees those rows and stays out of the way when the minimum is covered.
 */

/** Rows read per day are bounded: a day with more games than this is sampled from the newest. */
const MAX_DAY_GAMES = 1000

export interface AuditCandidate {
  roomId: string
  weight: number
}

export interface AuditContext {
  auditDay: string
  gameCount: number
  laptopGames: number
  serverGames: number
  decision: AuditDecision
  candidates: AuditCandidate[]
}

interface AuditRow {
  room_id: string
  source: string
}

function requireClient() {
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('پایگاه داده در دسترس نیست؛ متغیرهای Supabase را بررسی کنید.')
  return admin
}

/**
 * Everything the planner needs for one audit day.
 *
 * Reads only. Weights come from what the server already knows: how often the
 * same browser sits in that day's games, and whether the room was reported.
 * They never come from a client's own analysis claim, which a cheater could
 * forge to lower their chance of being audited.
 */
export async function readAuditContext(now: Date): Promise<AuditContext> {
  const admin = requireClient()
  const auditDay = decideAudit({ now, gameCount: 0, laptopGames: 0, serverGames: 0 }).auditDay
  const { start, end } = dayBoundsUtc(auditDay)

  const { data: gameRows, error: gamesError } = await admin
    .from('games')
    .select('room_id, ended_at')
    .gte('ended_at', start)
    .lt('ended_at', end)
    .eq('opponent_is_bot', false)
    .gte('move_count', AUDIT_MIN_PLIES)
    .order('ended_at', { ascending: false })
    .limit(MAX_DAY_GAMES)
  if (gamesError) throw new Error(gamesError.message)

  const roomIds = ((gameRows ?? []) as Array<{ room_id: string }>).map((row) => row.room_id)
  const gameCount = roomIds.length

  const { data: auditRows, error: auditError } = await admin
    .from('anti_cheat_audit_games' as never)
    .select('room_id, source')
    .eq('audit_day', auditDay)
  if (auditError) throw new Error(auditError.message)
  const audited = (auditRows ?? []) as unknown as AuditRow[]
  const auditedIds = new Set(audited.map((row) => row.room_id))
  const laptopGames = audited.filter((row) => row.source === 'laptop').length
  const serverGames = audited.filter((row) => row.source === 'server').length

  const unreviewed = roomIds.filter((roomId) => !auditedIds.has(roomId))

  const alreadyHandled = new Set<string>()
  if (unreviewed.length > 0) {
    const [{ data: queued }, { data: analysed }] = await Promise.all([
      admin.from('game_analysis_queue').select('room_id').in('room_id', unreviewed),
      admin.from('game_strength_analyses').select('room_id').in('room_id', unreviewed),
    ])
    for (const row of (queued ?? []) as Array<{ room_id: string }>) alreadyHandled.add(row.room_id)
    for (const row of (analysed ?? []) as Array<{ room_id: string }>) alreadyHandled.add(row.room_id)
  }

  const pool = unreviewed.filter((roomId) => !alreadyHandled.has(roomId))

  const clientsByRoom = new Map<string, string[]>()
  const clientCounts = new Map<string, number>()
  if (pool.length > 0) {
    const { data: sessions } = await admin
      .from('game_sessions')
      .select('room_id, client_id')
      .in('room_id', pool)
    for (const row of (sessions ?? []) as Array<{ room_id: string; client_id: string | null }>) {
      if (!row.client_id) continue
      const list = clientsByRoom.get(row.room_id) ?? []
      list.push(row.client_id)
      clientsByRoom.set(row.room_id, list)
      clientCounts.set(row.client_id, (clientCounts.get(row.client_id) ?? 0) + 1)
    }
  }

  const reportedRooms = new Set<string>()
  if (pool.length > 0) {
    const { data: reports } = await admin
      .from('chat_reports' as never)
      .select('room_id')
      .in('room_id', pool)
    for (const row of (reports ?? []) as unknown as Array<{ room_id: string }>) {
      reportedRooms.add(row.room_id)
    }
  }

  const candidates: AuditCandidate[] = pool.map((roomId) => {
    const clients = clientsByRoom.get(roomId) ?? []
    const repeat = Math.max(0, ...clients.map((client) => (clientCounts.get(client) ?? 1) - 1))
    const weight = 1 + Math.min(4, repeat) + (reportedRooms.has(roomId) ? 2 : 0)
    return { roomId, weight }
  })

  const decision = decideAudit({ now, gameCount, laptopGames, serverGames })
  return { auditDay, gameCount, laptopGames, serverGames, decision, candidates }
}

export interface AuditRunSummary {
  auditDay: string
  action: AuditDecision['action']
  target: number
  laptopGames: number
  selected: string[]
}

/**
 * The server's pass. Called by the 15-minute analysis cron: after 02:00 Tehran,
 * and only when the laptop has not covered the day, it enqueues the rest of the
 * sample. The queue's own drain analyses them in the same request.
 */
export async function runDailyAudit(now = new Date()): Promise<AuditRunSummary> {
  const context = await readAuditContext(now)
  const { decision, auditDay } = context
  if (decision.action !== 'run' || decision.serverGames <= 0) {
    return {
      auditDay,
      action: decision.action,
      target: decision.target,
      laptopGames: context.laptopGames,
      selected: [],
    }
  }

  const selected = weightedSample(
    context.candidates,
    (candidate) => candidate.weight,
    decision.serverGames,
    seededRandom(`${auditDay}:server`),
  ).map((candidate) => candidate.roomId)

  let enqueued = 0
  for (const roomId of selected) {
    try {
      await enqueueAnalysis(roomId)
      enqueued += 1
    } catch (error) {
      console.warn('[anti-cheat] audit could not queue', roomId, error)
    }
  }

  if (enqueued > 0) {
    const admin = requireClient()
    const { error } = await admin
      .from('anti_cheat_audit_games' as never)
      .upsert(
        selected.slice(0, enqueued).map((roomId) => ({
          room_id: roomId,
          audit_day: auditDay,
          source: 'server',
          runner: 'cron',
          engine_variant: engineVariantName(),
          engine_sha256: null,
          engine_depth: AUDIT_ENGINE_DEPTH,
        })) as never,
        { onConflict: 'room_id', ignoreDuplicates: true } as never,
      )
    if (error) console.warn('[anti-cheat] audit rows not written:', error.message)
  }

  return {
    auditDay,
    action: decision.action,
    target: decision.target,
    laptopGames: context.laptopGames,
    selected: selected.slice(0, enqueued),
  }
}

/**
 * The owner's laptop: which games to analyse by hand, using the same weighted
 * sample. Returns nothing before 02:00 when the laptop has already covered the
 * day, or when the server has already taken the sample.
 */
export async function planLaptopAudit(
  now: Date,
  limit?: number,
): Promise<{ auditDay: string; rooms: string[]; reason: string }> {
  const context = await readAuditContext(now)
  const { decision, auditDay } = context
  // Before 02:00 the server waits, but that is exactly the laptop's window, so
  // the too-early action is ignored here.
  if (decision.target === 0) {
    return { auditDay, rooms: [], reason: 'بازی‌ای برای ممیزی نبود' }
  }
  if (context.laptopGames >= decision.target) {
    return { auditDay, rooms: [], reason: 'لپ‌تاپ سهم امروز را انجام داده است' }
  }
  const remaining = Math.max(0, decision.target - context.laptopGames - context.serverGames)
  const count = Math.min(limit ?? remaining, remaining)
  const rooms = weightedSample(
    context.candidates,
    (candidate) => candidate.weight,
    count,
    seededRandom(`${auditDay}:laptop`),
  ).map((candidate) => candidate.roomId)
  return {
    auditDay,
    rooms,
    reason: rooms.length === 0 ? 'بازی قابل ممیزی باقی نمانده است' : `${rooms.length} بازی انتخاب شد`,
  }
}

export interface AuditGameRecord {
  roomId: string
  auditDay: string
  source: 'laptop' | 'server'
  runner: string
  engineVariant: string
  engineSha256: string | null
  engineDepth: number
}

/** Writes one audited game. The primary key makes a repeat a no-op. */
export async function recordAuditGame(record: AuditGameRecord): Promise<void> {
  const admin = requireClient()
  const { error } = await admin
    .from('anti_cheat_audit_games' as never)
    .upsert(
      {
        room_id: record.roomId,
        audit_day: record.auditDay,
        source: record.source,
        runner: record.runner,
        engine_variant: record.engineVariant,
        engine_sha256: record.engineSha256,
        engine_depth: record.engineDepth,
      } as never,
      { onConflict: 'room_id', ignoreDuplicates: true } as never,
    )
  if (error) throw new Error(error.message)
}

/**
 * Queues chosen games for a server-side analysis now, on an administrator's
 * request. The 02:00 rule and the laptop are for the automatic pass; this is the
 * deliberate manual one, so it takes an explicit list.
 */
export async function queueManualAudit(input: {
  rooms: string[]
  runner: string
  depth?: number
}): Promise<{ queued: string[] }> {
  const queued: string[] = []
  for (const roomId of input.rooms.slice(0, AUDIT_MAX_SERVER_GAMES)) {
    try {
      await enqueueAnalysis(roomId)
      queued.push(roomId)
    } catch (error) {
      console.warn('[anti-cheat] manual audit could not queue', roomId, error)
    }
  }
  for (const roomId of queued) {
    try {
      await recordAuditGame({
        roomId,
        auditDay: iranToday(),
        source: 'server',
        runner: input.runner,
        engineVariant: engineVariantName(),
        engineSha256: null,
        engineDepth: input.depth ?? AUDIT_ENGINE_DEPTH,
      })
    } catch (error) {
      console.warn('[anti-cheat] manual audit row not written', roomId, error)
    }
  }
  return { queued }
}

/** The day a manual audit is about: the last full Tehran day. */
function iranToday(): string {
  return previousDay(iranDateKey(new Date()))
}

/** The audit days the panel can show: the newest rows, grouped. */
export async function listAuditDays(limit = 30): Promise<
  Array<{ auditDay: string; laptop: number; server: number }>
> {
  const admin = requireClient()
  const { data, error } = await admin
    .from('anti_cheat_audit_games' as never)
    .select('audit_day, source')
    .order('audit_day', { ascending: false })
    .limit(limit * 40)
  if (error) throw new Error(error.message)
  const days = new Map<string, { auditDay: string; laptop: number; server: number }>()
  for (const row of (data ?? []) as unknown as Array<{ audit_day: string; source: string }>) {
    const key = String(row.audit_day)
    const entry = days.get(key) ?? { auditDay: key, laptop: 0, server: 0 }
    if (row.source === 'laptop') entry.laptop += 1
    else entry.server += 1
    days.set(key, entry)
  }
  return [...days.values()].slice(0, limit)
}
