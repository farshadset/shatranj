import { TaskLimiter, taskLimiterEnvInt } from './task-limiter'

/**
 * Counts of the heavy work this server process is doing right now.
 *
 * Next compiles every route and every page into its own server bundle, so a counter
 * held in a module variable is a different counter in each of them: the best-move
 * route would increment one number and the admin dashboard would read another.
 * `globalThis` is the single object all bundles in one process share, which is the
 * same reason the engine pool lives there.
 *
 * These are per-process numbers. With one web container (the Arvan deployment) they
 * are the whole truth; behind several containers each dashboard sees its own share.
 */
export type LiveTaskKind = 'key'

interface LiveTaskCounters {
  key: number
}

interface ProcessGlobals {
  __chillichessLiveTasks?: LiveTaskCounters
  __chillichessReviewLimiter?: TaskLimiter
}

const globals = globalThis as ProcessGlobals

function counters(): LiveTaskCounters {
  return (globals.__chillichessLiveTasks ??= { key: 0 })
}

/** Counts a task for as long as it runs, so the dashboard can see work in flight. */
export function trackLiveTask<T>(kind: LiveTaskKind, task: () => Promise<T>): Promise<T> {
  const live = counters()
  live[kind] += 1
  return task().finally(() => {
    live[kind] = Math.max(0, live[kind] - 1)
  })
}

export function liveTaskCount(kind: LiveTaskKind): number {
  return counters()[kind]
}

/**
 * The limiter every full-game review queues on, shared across bundles.
 *
 * It lives here rather than in the review service so the admin dashboard can read
 * how many reviews are running or waiting without importing the engine and the whole
 * anti-cheat stack just to ask.
 */
export function sharedReviewLimiter(): TaskLimiter {
  return (globals.__chillichessReviewLimiter ??= new TaskLimiter({
    limit: taskLimiterEnvInt('GAME_REVIEW_CONCURRENCY', 2, 1, 4),
    maxQueue: taskLimiterEnvInt('GAME_REVIEW_QUEUE', 4, 0, 16),
    waitTimeoutMs: taskLimiterEnvInt('GAME_REVIEW_WAIT_MS', 30_000, 1_000, 120_000),
    retryAfterSeconds: 15,
  }))
}

/** Reviews running right now, and reviews queued behind them. */
export function reviewActivity(): { active: number; queued: number } {
  const limiter = sharedReviewLimiter()
  return { active: limiter.activeCount, queued: limiter.queuedCount }
}
