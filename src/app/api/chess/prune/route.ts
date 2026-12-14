import { asApiError, jsonResponse } from '@/lib/chess/http'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

/**
 * Closing rooms nobody finished.
 *
 * A manual trigger for the sweep. The database also runs it itself, hourly, through
 * pg_cron — the old external cron was never firing, which is how 45 rooms sat past
 * their own expiry and 434 sat on an expired clock for two weeks. Kept because a test
 * run can leave a room behind in seconds and this clears it now rather than in an
 * hour.
 *
 * It calls `close_stale_games`, which closes a room with the outcome it actually has,
 * rather than the older `prune_abandoned_rooms`, which deleted the row. A game that
 * ran out of time is a result, and deleting it threw the result away.
 *
 * Guarded by `CRON_SECRET` because the function is `SECURITY DEFINER` and a scheduled
 * route is a public URL otherwise. The scheduler sends the secret as a bearer token; a
 * plain invocation from a shell may send it in the header instead.
 */
export const dynamic = 'force-dynamic'

/** How long an open room may sit untouched before it counts as abandoned. */
const DEFAULT_WINDOW_HOURS = 24

/**
 * One page is committed per RPC. The page size is small enough that a delete
 * finishes inside the authenticator's 30s statement timeout even when the table
 * is large; the loop is capped so a single sweep cannot hold the route forever.
 */
const PRUNE_BATCH_SIZE = 2_000
const PRUNE_MAX_BATCHES = 10
/** Old engine answers are dropped after this long; they are recomputable. */
const ENGINE_ANSWERS_RETENTION_DAYS = 30
/** Filter refusals kept for spotting repeat offenders; no message text is in them. */
const MODERATION_EVENTS_RETENTION_DAYS = 180
/** A report is evidence; it is kept a year in case a ban or dispute is questioned. */
const CHAT_REPORTS_RETENTION_DAYS = 365
/** The audit trail of who analysed which game; metadata only, kept two years. */
const AUDIT_GAMES_RETENTION_DAYS = 730
/** Finished laptop jobs; a quarter is enough to answer questions about them. */
const LAPTOP_JOBS_RETENTION_DAYS = 90

function isAuthorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) return false

  const bearer = request.headers.get('authorization') ?? ''
  if (bearer.replace(/^Bearer\s+/i, '') === secret) return true

  const header = request.headers.get('x-cron-secret')
  return header?.trim() === secret
}

export async function GET(request: Request): Promise<Response> {
  if (!isAuthorised(request)) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401
    )
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return jsonResponse(
      { error: { code: 'PERSISTENCE_UNAVAILABLE', message: 'پایگاه داده در دسترس نیست.' } },
      503
    )
  }

  const requested = Number(new URL(request.url).searchParams.get('hours'))
  const hours = Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_WINDOW_HOURS

  const closeResult = await admin.rpc('close_stale_games', {
    p_abandoned_after: `${hours} hours`,
  })
  if (closeResult.error) {
    console.warn(
      '[prune] close_stale_games failed; client_events retention still runs:',
      closeResult.error.message
    )
  }

  const row = (Array.isArray(closeResult.data) ? closeResult.data[0] : closeResult.data) as
    | {
        closed_waiting?: number
        closed_flag_fall?: number
        closed_abandoned?: number
        closed_no_contest?: number
      }
    | null

  // Bot games are exempt from the sweep above because they are resumed, not timed.
  // This is the other half of that rule: after half an hour with no authenticated
  // poll, the game is paused rather than left `active` forever. The ladder still
  // offers it back, and reopening resumes the same room.
  const idleBotResult = await admin.rpc('close_idle_bot_games', {
    p_idle_after: '30 minutes',
  })
  if (idleBotResult.error) {
    console.warn(
      '[prune] close_idle_bot_games failed; the rest of the sweep continues:',
      idleBotResult.error.message
    )
  }
  const closedIdleBotGames =
    typeof idleBotResult.data === 'number' ? idleBotResult.data : 0

  // The telemetry table is deliberately larger than the game tables and has no
  // reason to be kept forever. Its retention rides this sweep rather than its own
  // schedule: a failure to prune is not worth failing the room cleanup for, and a
  // failure to close rooms must not leave the telemetry backlog in place.
  let prunedEvents = 0
  let pruneBatches = 0
  let lastBatch = 0
  for (let batch = 0; batch < PRUNE_MAX_BATCHES; batch += 1) {
    const { data, error } = await admin.rpc('prune_client_events_batch', {
      p_retain_days: 30,
      p_batch_size: PRUNE_BATCH_SIZE,
    })
    if (error) {
      console.warn('[prune] client_events retention failed:', error.message)
      break
    }
    const removed = typeof data === 'number' ? data : 0
    prunedEvents += removed
    pruneBatches += 1
    lastBatch = removed
    if (removed < PRUNE_BATCH_SIZE) break
  }
  if (pruneBatches === PRUNE_MAX_BATCHES && lastBatch === PRUNE_BATCH_SIZE) {
    console.warn('[prune] client_events backlog remains; the next sweep continues it')
  }

  const dailyPrune = await admin.rpc('prune_daily_usage')
  if (dailyPrune.error) {
    console.warn('[prune] daily_usage retention failed:', dailyPrune.error.message)
  }

  // Visit aggregates are anonymous counts, kept a year at most.
  const visitPrune = await (
    admin.rpc as unknown as (
      fn: 'prune_daily_usage',
    ) => Promise<{ data: unknown; error: { message: string } | null }>
  )('prune_visit_daily' as 'prune_daily_usage')
  if (visitPrune.error) {
    console.warn('[prune] visit retention failed:', visitPrune.error.message)
  }

  // The engine's answer cache is recomputable, so old rows are dropped rather
  // than kept forever: a reviewed position writes about a kilobyte, and only a
  // recent game is likely to ask for the same position again.
  let prunedEngineAnswers = 0
  for (let batch = 0; batch < PRUNE_MAX_BATCHES; batch += 1) {
    // Newer than the generated types, so the call goes through the same
    // table-name escape the other new RPCs use.
    const { data, error } = await (admin.rpc as unknown as (
      fn: 'prune_abandoned_rooms',
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { message: string } | null }>)(
      'prune_engine_answers' as 'prune_abandoned_rooms',
      {
        p_retain_days: ENGINE_ANSWERS_RETENTION_DAYS,
        p_batch_limit: PRUNE_BATCH_SIZE,
      },
    )
    if (error) {
      console.warn('[prune] engine_answers retention failed:', error.message)
      break
    }
    const removed = typeof data === 'number' ? data : 0
    prunedEngineAnswers += removed
    if (removed < PRUNE_BATCH_SIZE) break
  }

  // Moderation records and reports are evidence, not history: the filter's
  // refusals matter for a few months of pattern and a report until it is read
  // and a while after in case it is disputed. Pruned here for the same reason as
  // the telemetry above, and with the same bounded batches.
  let prunedModerationEvents = 0
  let prunedChatReports = 0
  let prunedAuditGames = 0
  let prunedLaptopJobs = 0
  for (const { fn, retainDays, onRemoved } of [
    {
      fn: 'prune_moderation_events_batch',
      retainDays: MODERATION_EVENTS_RETENTION_DAYS,
      onRemoved: (removed: number) => {
        prunedModerationEvents += removed
      },
    },
    {
      fn: 'prune_chat_reports_batch',
      retainDays: CHAT_REPORTS_RETENTION_DAYS,
      onRemoved: (removed: number) => {
        prunedChatReports += removed
      },
    },
    {
      fn: 'prune_anti_cheat_audit_games_batch',
      retainDays: AUDIT_GAMES_RETENTION_DAYS,
      onRemoved: (removed: number) => {
        prunedAuditGames += removed
      },
    },
    {
      fn: 'prune_laptop_jobs_batch',
      retainDays: LAPTOP_JOBS_RETENTION_DAYS,
      onRemoved: (removed: number) => {
        prunedLaptopJobs += removed
      },
    },
  ] as const) {
    for (let batch = 0; batch < PRUNE_MAX_BATCHES; batch += 1) {
      const { data, error } = await (admin.rpc as unknown as (
        name: 'prune_abandoned_rooms',
        args: Record<string, unknown>,
      ) => Promise<{ data: unknown; error: { message: string } | null }>)(
        fn as 'prune_abandoned_rooms',
        { p_retain_days: retainDays, p_batch_size: PRUNE_BATCH_SIZE },
      )
      if (error) {
        console.warn(`[prune] ${fn} failed:`, error.message)
        break
      }
      const removed = typeof data === 'number' ? data : 0
      onRemoved(removed)
      if (removed < PRUNE_BATCH_SIZE) break
    }
  }

  if (closeResult.error) {
    const apiError = asApiError(closeResult.error)
    return jsonResponse(
      {
        error: { code: apiError.code, message: apiError.message },
        prunedClientEvents: prunedEvents,
        clientEventPruneBatches: pruneBatches,
      },
      apiError.status
    )
  }

  return jsonResponse(
    {
      ok: true,
      closed: {
        waiting: row?.closed_waiting ?? 0,
        flagFell: row?.closed_flag_fall ?? 0,
        abandoned: row?.closed_abandoned ?? 0,
        noContest: row?.closed_no_contest ?? 0,
        idleBotGames: closedIdleBotGames,
      },
      prunedClientEvents: prunedEvents,
      clientEventPruneBatches: pruneBatches,
      clientEventRetentionDays: 30,
      prunedEngineAnswers,
      engineAnswersRetentionDays: ENGINE_ANSWERS_RETENTION_DAYS,
      prunedModerationEvents,
      moderationEventsRetentionDays: MODERATION_EVENTS_RETENTION_DAYS,
      prunedChatReports,
      chatReportsRetentionDays: CHAT_REPORTS_RETENTION_DAYS,
      prunedAuditGames,
      auditGamesRetentionDays: AUDIT_GAMES_RETENTION_DAYS,
      prunedLaptopJobs,
      laptopJobsRetentionDays: LAPTOP_JOBS_RETENTION_DAYS,
      abandonedAfterHours: hours,
    },
    200
  )
}

/** The scheduler calls this with GET; anything else is not a scheduler. */
export async function POST(): Promise<Response> {
  return jsonResponse(
    { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.' } },
    405
  )
}