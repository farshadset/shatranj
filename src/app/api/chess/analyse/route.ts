import { NextResponse } from 'next/server'
import { drainAnalysisQueue } from '@/lib/chess/anti-cheat/worker'
import { runDailyAudit } from '@/lib/chess/anti-cheat/audit'
import { processStaleBotStarJobs } from '@/lib/chess/anti-cheat/laptop-jobs'

/**
 * Drains the anti-cheat analysis queue.
 *
 * Exists because the worker used to run on a fifteen-second interval, and an interval
 * does not survive a serverless function: the runtime freezes the instance as soon as the
 * response is sent, so the timer simply never fires again. Games were being queued by
 * `recordMove` and nothing was ever analysing them. The thirteen analyses on record came
 * from running the harness by hand, not from play.
 *
 * A cron job is the right shape for this. The work is a background cost that should not
 * sit on the path of a live player's move, it takes far longer than a request is allowed
 * to run, and it has to keep going whether or not anyone is currently playing.
 *
 * The queue is drained in small batches so each invocation stays inside the function
 * timeout. Whatever is left is picked up by the next tick rather than being forced
 * through, because a batch that overruns its budget loses all of its work.
 */
export const maxDuration = 300
// Kept as a plain daily-style endpoint that works however often it is called, because
// the scheduler on this deployment is deploy/cron.sh and analysis a day late is still
// better than never.
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  // Authorised by CRON_SECRET, which the scheduler sends as a bearer token on every
  // invocation.
  //
  // Deliberately not the service role key. That one does get through, and it is what a
  // local drain would send, but the secret is checked first because it rotates and
  // a key that outlasts its rotation window is one worth replacing. Keeping the two
  // separate means the endpoint can be opened up for manual draining without widening
  // which credential is load-bearing.
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return NextResponse.json(
      { error: 'analysis is not configured: CRON_SECRET is unset' },
      { status: 503 }
    )
  }
  if ((request.headers.get('authorization') ?? '') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  }

  const started = Date.now()
  try {
    // The daily sample first: after 02:00 Tehran it enqueues the day's audit
    // games unless the owner's laptop already covered them, and the drain below
    // analyses them in this same request. A failure here never blocks the queue.
    let audit: Awaited<ReturnType<typeof runDailyAudit>> | null = null
    try {
      audit = await runDailyAudit()
    } catch (error) {
      console.warn('[anti-cheat] daily audit planning failed:', error)
    }
    // Star reviews queued for the manager's machine and not finished in time
    // are taken here, so a laptop that went away never costs a player stars.
    let staleStarJobs = 0
    try {
      staleStarJobs = await processStaleBotStarJobs(2)
    } catch (error) {
      console.warn('[anti-cheat] stale star jobs failed:', error)
    }
    const outcomes = await drainAnalysisQueue(4)
    return NextResponse.json({
      analysed: outcomes.length,
      // Reported so a stalled queue is visible rather than silent. A count of zero here
      // is normal; a count of zero across every tick with a non-empty queue is not.
      results: outcomes.map((outcome) => ({
        roomId: outcome.roomId,
        analysed: outcome.analysed,
        warned: outcome.warned.length,
        reason: outcome.reason ?? null
      })),
      audit,
      staleStarJobs,
      elapsedMs: Date.now() - started
    })
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'analysis failed',
        elapsedMs: Date.now() - started
      },
      { status: 500 }
    )
  }
}