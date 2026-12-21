import { existsSync } from 'node:fs'
import { availableParallelism, cpus } from 'node:os'
import { resolve } from 'node:path'
import { NativeEngine } from './native-engine'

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
  kind: 'worker' | 'native'
  worker: WorkerType | null
  native: NativeEngine | null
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

  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private idleCallback: (() => void) | null = null

  constructor(
    private readonly maxQueue: number,
    private readonly queueTimeoutMs: number,
    private readonly idleTimeoutMs = 0,
  ) {}

  /**
   * Runs `callback` once after the pool has been idle for the configured time.
   *
   * The engine processes hold memory but no CPU while idle, so on a small box
   * the right default is to keep them while play is likely and then let them
   * go: a warm engine during a session, no permanent cost during a quiet hour.
   * Zero disables it and keeps the pool for the process's life.
   * The callback is expected to close the pool; the owner also drops its
   * reference so the next request builds a fresh one.
   */
  onIdle(callback: () => void): void {
    this.idleCallback = callback
    this.armIdleTimer()
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private armIdleTimer(): void {
    this.clearIdleTimer()
    if (this.closed || this.idleTimeoutMs <= 0 || !this.idleCallback) return
    if (this.queue.length > 0 || this.busy > 0) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.closed) return
      if (this.queue.length > 0 || this.busy > 0) {
        this.armIdleTimer()
        return
      }
      const callback = this.idleCallback
      this.idleCallback = null
      callback?.()
    }, this.idleTimeoutMs)
    // A background timer must not keep a short-lived process alive.
    this.idleTimer.unref?.()
  }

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

      const slot: Slot = {
        kind: 'worker',
        worker,
        native: null,
        ready: false,
        busy: null,
        index,
        removed: false,
      }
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

  /**
   * A slot backed by a native Stockfish process instead of a worker.
   *
   * The process is started and shaken hands with before the slot is marked
   * ready, so a binary that cannot run fails here rather than on the first move.
   */
  async spawnNative(binaryPath: string, index: number): Promise<void> {
    return new Promise((resolvePromise, rejectPromise) => {
      let slot: Slot | null = null
      let settled = false

      const fail = (error: Error) => {
        // A process that dies after a successful start still has to lose its
        // slot; only the spawn promise is guarded by `settled`.
        if (slot) this.dropSlot(slot, error)
        if (settled) return
        settled = true
        rejectPromise(error)
      }

      const native = new NativeEngine(binaryPath, fail)
      slot = {
        kind: 'native',
        worker: null,
        native,
        ready: false,
        busy: null,
        index,
        removed: false,
      }
      this.slots.push(slot)

      native.start().then(() => {
        if (settled || !slot || slot.removed) return
        settled = true
        slot.ready = true
        resolvePromise()
        this.pump()
      }, fail)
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
    this.clearIdleTimer()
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
    this.clearIdleTimer()
    this.idleCallback = null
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
        slot.worker?.terminate()
      } catch {
        // Already gone.
      }
      slot.native?.kill()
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

    if (slot.kind === 'native') {
      const payload = task.payload
      const running =
        task.kind === 'search'
          ? slot.native!.search(
              payload.fen,
              payload.depth ?? 8,
              payload.width ?? 10,
              task.timeoutMs,
            )
          : slot.native!.move(payload.fen, payload.options ?? {}, task.timeoutMs)
      running.then(
        (result) => {
          if (slot.busy !== task) return
          clearTimeout(task.execTimer)
          slot.busy = null
          task.resolve(result)
          this.pump()
          this.armIdleTimer()
        },
        (error: unknown) => {
          if (slot.busy !== task) return
          this.dropSlot(slot, error instanceof Error ? error : new Error(String(error)))
        },
      )
      return
    }

    try {
      slot.worker!.postMessage({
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
    this.armIdleTimer()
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
      slot.worker?.terminate()
    } catch {
      // Already gone.
    }
    slot.native?.kill()

    console.warn('[engine] engine slot removed:', error.message)
    if (this.slots.length === 0) {
      this.rejectQueue(new EnginePoolUnavailableError('هیچ worker موتوری باقی نماند.'))
    }
    this.armIdleTimer()
  }

  private rejectQueue(error: Error): void {
    const queued = this.queue.splice(0)
    for (const task of queued) {
      clearTimeout(task.queueTimer)
      task.reject(error)
    }
  }
}

/**
 * The native engine, when this process was told to use one.
 *
 * Off by default. `ENGINE_NATIVE=1` is the master switch and unsetting it is the
 * rollback to the WASM pool; `STOCKFISH_NATIVE_PATH` names the binary and must
 * exist. A configured engine that cannot start does not take analysis down and is
 * not mixed into the cache: the pool marks native unavailable and rebuilds on the
 * WASM workers, and the variant name follows the engine that answered.
 *
 * `STOCKFISH_NATIVE_VARIANT` names the engine in stored answers. It must change
 * whenever the binary changes (a new Stockfish version), or old answers would be
 * served for a new engine.
 */
export interface NativeEngineConfig {
  path: string
  variant: string
}

export function nativeEngineConfig(): NativeEngineConfig | null {
  if (process.env.ENGINE_NATIVE !== '1') return null
  const binaryPath = process.env.STOCKFISH_NATIVE_PATH?.trim() ?? ''
  if (!binaryPath || !existsSync(/*turbopackIgnore: true*/ binaryPath)) return null
  const variant = process.env.STOCKFISH_NATIVE_VARIANT?.trim() || 'native'
  return { path: binaryPath, variant }
}

/**
 * The engine actually answering in this process, and whether native has already
 * failed here.
 *
 * A native binary that cannot run is a bad day, not a reason to take analysis
 * down: the first failure marks native unavailable for the rest of the process
 * and the pool is built from the WASM workers instead. The variant name follows
 * the engine in use, because a cached answer is only worth serving to the engine
 * that produced it. Unsetting ENGINE_NATIVE and restarting is still the manual
 * rollback.
 */
let activeVariant: string | null = null
let nativeUnavailable = false

function wasmVariant(): 'single' | 'lite-single' {
  return process.env.STOCKFISH_VARIANT === 'single' ? 'single' : 'lite-single'
}

/** The name the configured engine would have, before anything has started. */
export function configuredEngineVariant(): string {
  const native = nativeUnavailable ? null : nativeEngineConfig()
  return native ? `native-${native.variant}` : wasmVariant()
}

/** The name of the engine actually in use, for cache keys beside an answer. */
export function activeEngineVariant(): string {
  return activeVariant ?? configuredEngineVariant()
}

function positiveInt(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number(process.env[name])
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

/**
 * How long a pool survives with nothing to do.
 *
 * One hour: a break between games keeps the engine warm, and a quiet stretch
 * gives the memory back instead of holding two full NNUE processes on a 2GB
 * box. `0` keeps it for the process's life. The processes use no CPU while
 * idle, so this is about memory, not load.
 */
function readIdleTimeoutMs(): number {
  const raw = process.env.ENGINE_IDLE_TIMEOUT_MS
  if (raw === undefined || raw.trim() === '') return 60 * 60 * 1000
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed < 0) return 60 * 60 * 1000
  return Math.round(parsed)
}

async function createPool(): Promise<EnginePool | null> {
  // Until an engine actually starts, the cache key says WASM: a failed native
  // attempt must never leave answers labelled as native.
  activeVariant = wasmVariant()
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

  const idleTimeoutMs = readIdleTimeoutMs()
  const pool = new EnginePool(maxQueue, queueTimeoutMs, idleTimeoutMs)
  const native = nativeUnavailable ? null : nativeEngineConfig()
  if (native) {
    await Promise.allSettled(
      Array.from({ length: workers }, (_, index) =>
        pool.spawnNative(native.path, index),
      ),
    )
    if (pool.usable) {
      activeVariant = `native-${native.variant}`
      console.info(
        `[engine] native pool ready: ${pool.size} process(es) from ${native.path}, ` +
          `variant ${native.variant}, queue ${maxQueue}`,
      )
      return pool
    }
    // One bad binary must not take analysis down, and a review must not be
    // stored under the native key when the WASM build answered it.
    nativeUnavailable = true
    console.warn(
      '[engine] no native engine could start; staying on the WASM pool for this process. ' +
        'Unset ENGINE_NATIVE to make that explicit.',
    )
    pool.close()
  }

  const wasmPool = new EnginePool(maxQueue, queueTimeoutMs, idleTimeoutMs)
  await Promise.allSettled(
    Array.from({ length: workers }, (_, index) =>
      wasmPool.spawn(WorkerCtor, workerPath, variant, index),
    ),
  )

  if (!wasmPool.usable) {
    console.warn('[engine] no worker could start; falling back to the in-process engine')
    wasmPool.close()
    return null
  }

  console.info(
    `[engine] worker pool ready: ${wasmPool.size} worker(s), queue ${maxQueue}, ` +
      `queue timeout ${queueTimeoutMs}ms`,
  )
  return wasmPool
}

type EnginePoolGlobal = {
  __chillichessEnginePool?: Promise<EnginePool | null>
}

/**
 * Starts a pool and installs it as the process-wide one.
 *
 * The idle callback drops the reference before closing, so the next request
 * builds a fresh pool instead of finding a closed one. The identity check keeps
 * an old pool's timer from clearing a newer pool that was built in the meantime.
 */
function startPool(globals: EnginePoolGlobal): Promise<EnginePool | null> {
  const promise = createPool().catch((error: unknown) => {
    console.warn('[engine] pool creation failed:', error)
    return null
  })
  globals.__chillichessEnginePool = promise
  void promise.then((pool) => {
    if (!pool) return
    pool.onIdle(() => {
      if (globals.__chillichessEnginePool !== promise) return
      globals.__chillichessEnginePool = undefined
      pool.close()
      console.info('[engine] pool released after being idle; the next request starts it again')
    })
  })
  return promise
}

/**
 * The process-wide pool. A rejected creation is cached as null for the same reason a
 * successful one is cached: a missing worker file should not be retried on every move.
 */
export async function getSharedEnginePool(): Promise<EnginePool | null> {
  const globals = globalThis as unknown as EnginePoolGlobal
  if (!globals.__chillichessEnginePool) {
    return startPool(globals)
  }
  const promise = globals.__chillichessEnginePool
  const pool = await promise
  if (!pool || pool.usable) return pool
  if (globals.__chillichessEnginePool !== promise) {
    return globals.__chillichessEnginePool
  }
  // Every slot died (a native process crashed, for instance). Rebuild once: if
  // native is what failed, it is marked unavailable and this lands on WASM.
  // A null pool stays cached, as before, so a missing engine is not retried
  // on every request.
  return startPool(globals)
}
