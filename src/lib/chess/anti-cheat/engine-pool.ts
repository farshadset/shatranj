import { existsSync } from 'node:fs'
import { availableParallelism, cpus } from 'node:os'
import { resolve } from 'node:path'

/**
 * A bounded pool of Stockfish worker threads.
 *
 * The engine itself is single-threaded WASM. Running two instances in the main Node
 * thread would only interleave them on one core, so the pool uses real worker threads:
 * each worker loads its own engine and searches one position at a time. The pool is
 * bounded on both sides — a fixed number of workers, and a queue with a deadline — so
 * a burst of reviews cannot allocate an unbounded number of searches or hold requests
 * open until the process is killed.
 *
 * Browser analysis is still the first choice. This is the server fallback, and the
 * pool exists so that fallback does not serialise every visitor behind one engine.
 */

export class EngineBusyError extends Error {
  readonly status = 503
  readonly code = 'ENGINE_BUSY'

  constructor(
    message = 'موتور تحلیل در حال حاضر ظرفیت آزاد ندارد. کمی بعد دوباره تلاش کنید.',
    readonly retryAfterSeconds = 5,
  ) {
    super(message)
    this.name = 'EngineBusyError'
  }
}

export class EnginePoolUnavailableError extends Error {
  constructor(message = 'استخر موتور تحلیل در دسترس نیست.') {
    super(message)
    this.name = 'EnginePoolUnavailableError'
  }
}

type WorkerType = import('node:worker_threads').Worker
type WorkerCtor = typeof import('node:worker_threads').Worker

export type EngineTaskKind = 'search' | 'move'

export interface EngineTaskPayload {
  fen: string
  depth?: number
  width?: number
  options?: Record<string, unknown>
}

interface PendingTask {
  id: number
  kind: EngineTaskKind
  payload: EngineTaskPayload
  priority: number
  seq: number
  timeoutMs: number
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  queueTimer?: ReturnType<typeof setTimeout>
  execTimer?: ReturnType<typeof setTimeout>
}

interface Slot {
  worker: WorkerType
  ready: boolean
  busy: PendingTask | null
  index: number
  removed: boolean
}

export class EnginePool {
  private readonly slots: Slot[] = []
  private readonly queue: PendingTask[] = []
  private nextId = 1
  private nextSeq = 1
  private closed = false

  constructor(
    private readonly maxQueue: number,
    private readonly queueTimeoutMs: number,
  ) {}

  get size(): number {
    return this.slots.filter((slot) => !slot.removed).length
  }

  get busy(): number {
    return this.slots.filter((slot) => !slot.removed && slot.busy).length
  }

  get queued(): number {
    return this.queue.length
  }

  get usable(): boolean {
    return !this.closed && this.size > 0
  }

  async spawn(
    WorkerCtor: WorkerCtor,
    workerPath: string,
    variant: string,
    index: number,
  ): Promise<void> {
    return new Promise((resolvePromise, rejectPromise) => {
      let worker: WorkerType
      try {
        worker = new WorkerCtor(workerPath, {
          workerData: { variant, engineDir: resolve(process.cwd(), 'engine'), searchTimeoutMs: 30_000 },
          resourceLimits: { maxOldGenerationSizeMb: 256 },
        })
      } catch (error) {
        rejectPromise(error instanceof Error ? error : new Error(String(error)))
        return
      }

      const slot: Slot = { worker, ready: false, busy: null, index, removed: false }
      this.slots.push(slot)

      let settled = false
      const startupTimer = setTimeout(() => {
        fail(new Error('engine worker did not become ready in time'))
      }, 15_000)

      const cleanupStartup = () => {
        clearTimeout(startupTimer)
      }

      const ready = () => {
        if (settled) return
        settled = true
        cleanupStartup()
        slot.ready = true
        resolvePromise()
        this.pump()
      }

      const fail = (error: Error) => {
        cleanupStartup()
        const wasSettled = settled
        settled = true
        this.dropSlot(slot, error)
        if (!wasSettled) rejectPromise(error)
      }

      worker.on('message', (raw: unknown) => {
        const message = raw as {
          type?: string
          id?: number
          ok?: boolean
          result?: unknown
          error?: string
        }
        if (message.type === 'ready') {
          ready()
          return
        }
        if (message.type === 'fatal') {
          fail(new Error(message.error ?? 'engine worker failed to load'))
          return
        }
        if (message.type === 'result') {
          this.onResult(slot, message)
        }
      })
      worker.on('error', (error) => fail(error))
      worker.on('exit', (code) => {
        if (this.closed || slot.removed) return
        fail(new Error(`engine worker ${index} exited with code ${code}`))
      })
      // A worker that is warm but idle must not keep a short-lived script alive.
      worker.unref()
    })
  }

  run(
    kind: EngineTaskKind,
    payload: EngineTaskPayload,
    options: { priority?: 'high' | 'low'; timeoutMs: number },
  ): Promise<unknown> {
    if (!this.usable) {
      return Promise.reject(new EnginePoolUnavailableError())
    }
    if (this.queue.length >= this.maxQueue) {
      return Promise.reject(
        new EngineBusyError('صف موتور تحلیل پر است. کمی بعد دوباره تلاش کنید.', 10),
      )
    }

    return new Promise((resolvePromise, rejectPromise) => {
      const task: PendingTask = {
        id: this.nextId++,
        kind,
        payload,
        priority: options.priority === 'high' ? 1 : 0,
        seq: this.nextSeq++,
        timeoutMs: options.timeoutMs,
        resolve: resolvePromise,
        reject: rejectPromise,
      }
      // Under pressure a low-priority request waits longer instead of failing
      // sooner. Delay is the one cost that does not change what a plan was
      // promised: the daily quota is untouched, and paid requests keep their
      // place at the front of the queue.
      const underPressure = this.queue.length >= Math.max(1, this.maxQueue / 2)
      const queueTimeoutMs =
        options.priority === 'high' || !underPressure
          ? this.queueTimeoutMs
          : Math.round(this.queueTimeoutMs * 2)
      task.queueTimer = setTimeout(() => {
        const index = this.queue.indexOf(task)
        if (index >= 0) this.queue.splice(index, 1)
        rejectPromise(new EngineBusyError('درخواست در صف موتور بیش از حد منتظر ماند.', 10))
      }, queueTimeoutMs)
      this.queue.push(task)
      this.queue.sort((a, b) => b.priority - a.priority || a.seq - b.seq)
      this.pump()
    })
  }

  close(): void {
    this.closed = true
    this.rejectQueue(new EnginePoolUnavailableError('استخر موتور تحلیل بسته شد.'))
    for (const slot of this.slots) {
      if (slot.removed) continue
      slot.removed = true
      if (slot.busy) {
        clearTimeout(slot.busy.execTimer)
        slot.busy.reject(new EnginePoolUnavailableError('استخر موتور تحلیل بسته شد.'))
        slot.busy = null
      }
      try {
        slot.worker.terminate()
      } catch {
        // Already gone.
      }
    }
    this.slots.length = 0
  }

  private pump(): void {
    while (!this.closed) {
      const slot = this.slots.find((entry) => !entry.removed && entry.ready && !entry.busy)
      if (!slot) return
      const task = this.queue.shift()
      if (!task) return
      this.assign(slot, task)
    }
  }

  private assign(slot: Slot, task: PendingTask): void {
    clearTimeout(task.queueTimer)
    slot.busy = task
    task.execTimer = setTimeout(() => {
      this.dropSlot(
        slot,
        new EngineBusyError('اجرای موتور بیش از سقف زمانی طول کشید و متوقف شد.', 10),
      )
    }, task.timeoutMs + 5_000)

    try {
      slot.worker.postMessage({
        type: 'task',
        id: task.id,
        kind: task.kind,
        ...task.payload,
        timeoutMs: task.timeoutMs,
      })
    } catch (error) {
      this.dropSlot(slot, error instanceof Error ? error : new Error(String(error)))
    }
  }

  private onResult(
    slot: Slot,
    message: { id?: number; ok?: boolean; result?: unknown; error?: string },
  ): void {
    const task = slot.busy
    if (!task || task.id !== message.id) return
    clearTimeout(task.execTimer)
    slot.busy = null
    if (message.ok) task.resolve(message.result)
    else task.reject(new Error(message.error ?? 'engine task failed'))
    this.pump()
  }

  private dropSlot(slot: Slot, error: Error): void {
    if (slot.removed) return
    slot.removed = true
    slot.ready = false

    if (slot.busy) {
      clearTimeout(slot.busy.execTimer)
      const task = slot.busy
      slot.busy = null
      task.reject(error)
    }

    const index = this.slots.indexOf(slot)
    if (index >= 0) this.slots.splice(index, 1)
    try {
      slot.worker.terminate()
    } catch {
      // Already gone.
    }

    console.warn('[engine] worker removed:', error.message)
    if (this.slots.length === 0) {
      this.rejectQueue(new EnginePoolUnavailableError('هیچ worker موتوری باقی نماند.'))
    }
  }

  private rejectQueue(error: Error): void {
    const queued = this.queue.splice(0)
    for (const task of queued) {
      clearTimeout(task.queueTimer)
      task.reject(error)
    }
  }
}

function positiveInt(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number(process.env[name])
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

async function createPool(): Promise<EnginePool | null> {
  const workerPath = resolve(process.cwd(), 'engine', 'engine-worker.cjs')
  if (!existsSync(workerPath)) {
    console.warn(
      '[engine] worker pool unavailable: engine/engine-worker.cjs is missing; ' +
        'falling back to the in-process engine. Run npm run engine:copy before a build.',
    )
    return null
  }

  let WorkerCtor: WorkerCtor
  try {
    const workerThreads = await import('node:worker_threads')
    WorkerCtor = workerThreads.Worker
  } catch (error) {
    console.warn('[engine] worker_threads is unavailable:', error)
    return null
  }

  const parallelism =
    typeof availableParallelism === 'function' ? availableParallelism() : cpus().length
  const defaultWorkers = Math.min(2, Math.max(1, parallelism))
  const workers = positiveInt('ENGINE_WORKERS', defaultWorkers, 1, 4)
  const maxQueue = positiveInt('ENGINE_MAX_QUEUE', 32, 1, 256)
  const queueTimeoutMs = positiveInt('ENGINE_QUEUE_TIMEOUT_MS', 45_000, 1_000, 300_000)
  const variant = process.env.STOCKFISH_VARIANT === 'single' ? 'single' : 'lite-single'

  const pool = new EnginePool(maxQueue, queueTimeoutMs)
  await Promise.allSettled(
    Array.from({ length: workers }, (_, index) =>
      pool.spawn(WorkerCtor, workerPath, variant, index),
    ),
  )

  if (!pool.usable) {
    console.warn('[engine] no worker could start; falling back to the in-process engine')
    pool.close()
    return null
  }

  console.info(
    `[engine] worker pool ready: ${pool.size} worker(s), queue ${maxQueue}, ` +
      `queue timeout ${queueTimeoutMs}ms`,
  )
  return pool
}

/**
 * The process-wide pool. A rejected creation is cached as null for the same reason a
 * successful one is cached: a missing worker file should not be retried on every move.
 */
export function getSharedEnginePool(): Promise<EnginePool | null> {
  const globals = globalThis as unknown as {
    __chillichessEnginePool?: Promise<EnginePool | null>
  }
  if (!globals.__chillichessEnginePool) {
    globals.__chillichessEnginePool = createPool().catch((error: unknown) => {
      console.warn('[engine] worker pool creation failed:', error)
      return null
    })
  }
  return globals.__chillichessEnginePool
}
