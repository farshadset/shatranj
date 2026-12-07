import { asApiError, jsonResponse } from '@/lib/chess/http'
import { CLASSROOM_IDLE_CLOSE_MINUTES } from '@/lib/classroom/limits'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

/**
 * Closes classes whose coach has been gone for a while.
 *
 * Unlike a game, an open classroom has no clock and no result, so there is nothing
 * to preserve once the coach has left: the room is a board nobody is teaching and
 * every student in it holds a long-poll. The host participant's `last_seen_at` is
 * the signal; this route is deliberately separate from the six-hourly game prune so
 * the 15-minute scheduler can reclaim these rooms without paying for the heavier
 * game sweep every time.
 *
 * Guarded by `CRON_SECRET` for the same reason as `/api/chess/prune`: the database
 * function is `SECURITY DEFINER` and the route is a public URL otherwise.
 */
export const dynamic = 'force-dynamic'

const DEFAULT_IDLE_MINUTES = CLASSROOM_IDLE_CLOSE_MINUTES
const BATCH_SIZE = 50
const MAX_BATCHES = 10
/** A signal is useful for seconds; keeping it for the room's lifetime is pure growth. */
const SIGNAL_TTL_MINUTES = 10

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
      401,
    )
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return jsonResponse(
      { error: { code: 'PERSISTENCE_UNAVAILABLE', message: 'پایگاه داده در دسترس نیست.' } },
      503,
    )
  }

  const requested = Number(new URL(request.url).searchParams.get('minutes'))
  const idleMinutes =
    Number.isFinite(requested) && requested >= 5
      ? Math.min(Math.round(requested), 24 * 60)
      : DEFAULT_IDLE_MINUTES

  let closed = 0
  let batches = 0
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const { data, error } = await admin.rpc('close_abandoned_classrooms', {
      p_idle_after: `${idleMinutes} minutes`,
      p_batch_limit: BATCH_SIZE,
    })
    if (error) {
      const apiError = asApiError(error)
      return jsonResponse(
        {
          error: { code: apiError.code, message: apiError.message },
          closedClassrooms: closed,
          classroomPruneBatches: batches,
        },
        apiError.status,
      )
    }
    const removed = typeof data === 'number' ? data : 0
    closed += removed
    batches += 1
    if (removed < BATCH_SIZE) break
  }

  if (batches === MAX_BATCHES && closed === MAX_BATCHES * BATCH_SIZE) {
    console.warn('[classroom-prune] backlog remains; the next sweep continues it')
  }

  const signalCutoff = new Date(Date.now() - SIGNAL_TTL_MINUTES * 60_000).toISOString()
  const { error: signalError } = await admin
    .from('classroom_events')
    .delete()
    .eq('kind', 'signal')
    .lt('created_at', signalCutoff)
  if (signalError) {
    console.warn('[classroom-prune] signal prune failed', { message: signalError.message })
  }

  return jsonResponse(
    {
      ok: true,
      closedClassrooms: closed,
      classroomPruneBatches: batches,
      classroomIdleMinutes: idleMinutes,
      signalTtlMinutes: SIGNAL_TTL_MINUTES,
    },
    200,
  )
}

export async function POST(): Promise<Response> {
  return jsonResponse(
    { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.' } },
    405,
  )
}
