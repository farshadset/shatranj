import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { reviewAndAwardBotStars, type BotStarAward } from '@/lib/chess/bot-star-award'

/**
 * The queue between a web request and the machine that reviews bot games.
 *
 * A row is a promise to run one star review. The laptop claims it when its
 * connection is good, and the server's fallback claims whatever has waited too
 * long - so the queue is what keeps a player from waiting on a laptop that is
 * off, without ever putting the laptop in the request path.
 */

export interface LaptopJob {
  id: string
  kind: string
  roomId: string
  payload: Record<string, unknown>
  status: string
  claimedBy: string | null
  createdAt: string
}

export interface BotStarJobPayload {
  clientId: string
  botTierId: string
  humanColor: 'white' | 'black'
  status: string
  winner?: string | null
  drawReason?: string | null
}

interface JobRow {
  id: string
  kind: string
  room_id: string
  payload: Record<string, unknown> | null
  status: string
  claimed_by: string | null
  created_at: string
}

/** How long a queued star review may wait for a machine before the server takes it. */
export const STAR_JOB_FALLBACK_SECONDS = 600

function requireClient() {
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('پایگاه داده در دسترس نیست.')
  return admin
}

function toJob(row: JobRow): LaptopJob {
  return {
    id: row.id,
    kind: row.kind,
    roomId: row.room_id,
    payload: row.payload ?? {},
    status: row.status,
    claimedBy: row.claimed_by,
    createdAt: row.created_at,
  }
}

/**
 * Queues one star review. A second request for the same game is a no-op: the
 * partial unique index refuses it and that refusal is the answer, not an error.
 */
export async function enqueueBotStarJob(input: {
  roomId: string
  payload: BotStarJobPayload
}): Promise<boolean> {
  const admin = requireClient()
  const { error } = await admin
    .from('laptop_jobs' as never)
    .insert({ kind: 'bot-star', room_id: input.roomId, payload: input.payload } as never)
  if (error) {
    if (error.code === '23505') return false
    throw new Error(error.message)
  }
  return true
}

type RpcResult = { data: unknown; error: { message: string } | null }

async function claim(runner: string, olderThanSeconds?: number): Promise<LaptopJob | null> {
  const admin = requireClient()
  // Called as a method, not as an extracted function: the client's `rpc` reads
  // `this.rest` and an unbound copy dies.
  type Rpc = (fn: string, args: Record<string, unknown>) => Promise<RpcResult>
  const { data, error } = olderThanSeconds
    ? await (admin.rpc as unknown as Rpc)('claim_stale_laptop_job', {
        p_runner: runner,
        p_older_than_seconds: olderThanSeconds,
      })
    : await (admin.rpc as unknown as Rpc)('claim_laptop_job', { p_runner: runner })
  if (error) throw new Error(error.message)
  const rows = (Array.isArray(data) ? data : data ? [data] : []) as JobRow[]
  return rows[0] ? toJob(rows[0]) : null
}

/** Takes the oldest queued job, atomically. Null when the queue is empty. */
export function claimLaptopJob(runner: string): Promise<LaptopJob | null> {
  return claim(runner)
}

/** Takes a job nobody finished in time, for the server's fallback pass. */
export function claimStaleLaptopJob(
  runner: string,
  olderThanSeconds = STAR_JOB_FALLBACK_SECONDS,
): Promise<LaptopJob | null> {
  return claim(runner, olderThanSeconds)
}

export async function finishLaptopJob(
  id: string,
  input: {
    ok: boolean
    source: 'laptop' | 'server'
    result?: unknown
    error?: string
  },
): Promise<void> {
  const admin = requireClient()
  const { error } = await admin
    .from('laptop_jobs' as never)
    .update({
      status: input.ok ? 'done' : 'failed',
      source: input.source,
      finished_at: new Date().toISOString(),
      last_error: input.error ? input.error.slice(0, 500) : null,
      result: input.result ?? null,
    } as never)
    .eq('id', id)
  if (error) throw new Error(error.message)
}

/** Runs one claimed star job through the shared award, on whichever machine. */
export async function runBotStarJob(
  job: LaptopJob,
  machine: 'laptop' | 'server',
): Promise<BotStarAward | null> {
  const payload = job.payload as unknown as BotStarJobPayload
  try {
    const award = await reviewAndAwardBotStars({
      roomId: job.roomId,
      humanColor: payload.humanColor,
      clientId: payload.clientId,
      botTierId: payload.botTierId,
      status: payload.status,
      winner: payload.winner ?? null,
      drawReason: payload.drawReason ?? null,
    })
    await finishLaptopJob(job.id, { ok: Boolean(award), source: machine, result: award })
    return award
  } catch (error) {
    await finishLaptopJob(job.id, {
      ok: false,
      source: machine,
      error: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}

/**
 * The server's fallback: claims star reviews that waited too long and runs them
 * here. Called from the analyse cron so a queued star is never lost to a laptop
 * that went away.
 */
export async function processStaleBotStarJobs(limit = 2): Promise<number> {
  let processed = 0
  for (let index = 0; index < limit; index += 1) {
    const job = await claimStaleLaptopJob('server-fallback')
    if (!job) break
    try {
      await runBotStarJob(job, 'server')
    } catch (error) {
      console.warn('[laptop-jobs] stale job failed', job.id, error)
    }
    processed += 1
  }
  return processed
}

export interface LaptopJobsSummary {
  queued: number
  claimed: number
  doneToday: number
  failedToday: number
}

/** Counts for the panel, by status in the last day. */
export async function summariseLaptopJobs(): Promise<LaptopJobsSummary> {
  const admin = requireClient()
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { data, error } = await admin
    .from('laptop_jobs' as never)
    .select('status, created_at')
    .gte('created_at', since)
    .limit(5000)
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as unknown as Array<{ status: string }>
  return {
    queued: rows.filter((row) => row.status === 'queued').length,
    claimed: rows.filter((row) => row.status === 'claimed').length,
    doneToday: rows.filter((row) => row.status === 'done').length,
    failedToday: rows.filter((row) => row.status === 'failed').length,
  }
}
