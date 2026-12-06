export class TaskLimitError extends Error {
  readonly status = 503
  readonly code = 'SERVER_BUSY'

  constructor(
    message = 'سرور در حال حاضر ظرفیت آزاد ندارد؛ کمی بعد دوباره تلاش کنید.',
    readonly retryAfterSeconds = 10,
  ) {
    super(message)
    this.name = 'TaskLimitError'
  }
}

interface Waiter {
  run: () => Promise<unknown>
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

/**
 * Bounds how many CPU-heavy tasks this process runs at once.
 *
 * The engine pool already bounds individual searches, but a full-game review or an
 * avatar classification can hold several searches or seconds of tensor work. On the
 * two-core production box, letting those callers queue without a ceiling turns one
 * slow request into a process-wide slowdown. This gate queues a short, fixed number
 * and refuses the rest with a retryable 503 instead.
 */
export class TaskLimiter {
  private active = 0
  private readonly queue: Waiter[] = []
  private readonly limit: number
  private readonly maxQueue: number
  private readonly waitTimeoutMs: number
  private readonly retryAfterSeconds: number

  constructor(options: {
    limit: number
    maxQueue?: number
    waitTimeoutMs?: number
    retryAfterSeconds?: number
  }) {
    this.limit = Math.max(1, Math.floor(options.limit))
    this.maxQueue = Math.max(0, Math.floor(options.maxQueue ?? 0))
    this.waitTimeoutMs = Math.max(1_000, Math.floor(options.waitTimeoutMs ?? 10_000))
    this.retryAfterSeconds = Math.max(1, Math.floor(options.retryAfterSeconds ?? 10))
  }

  get activeCount(): number {
    return this.active
  }

  get queuedCount(): number {
    return this.queue.length
  }

  run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) {
      if (this.maxQueue === 0 || this.queue.length >= this.maxQueue) {
        return Promise.reject(new TaskLimitError(undefined, this.retryAfterSeconds))
      }
      return new Promise<T>((resolvePromise, rejectPromise) => {
        const waiter: Waiter = {
          run: task as () => Promise<unknown>,
          resolve: resolvePromise as (value: unknown) => void,
          reject: rejectPromise,
          timer: setTimeout(() => {
            const index = this.queue.indexOf(waiter)
            if (index >= 0) {
              this.queue.splice(index, 1)
            }
            rejectPromise(new TaskLimitError(undefined, this.retryAfterSeconds))
          }, this.waitTimeoutMs),
        }
        this.queue.push(waiter)
      })
    }

    return this.start(task)
  }

  private start<T>(task: () => Promise<T>): Promise<T> {
    this.active += 1
    const run = Promise.resolve().then(task)
    run.then(
      () => this.finish(),
      () => this.finish(),
    )
    return run
  }

  private finish(): void {
    this.active -= 1
    const waiter = this.queue.shift()
    if (!waiter) {
      return
    }
    clearTimeout(waiter.timer)
    this.active += 1
    const run = Promise.resolve().then(waiter.run)
    run.then(
      (value) => {
        waiter.resolve(value)
        this.finish()
      },
      (error) => {
        waiter.reject(error)
        this.finish()
      },
    )
  }
}

export function taskLimiterEnvInt(
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(process.env[name])
  if (!Number.isFinite(parsed) || parsed < min) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}
