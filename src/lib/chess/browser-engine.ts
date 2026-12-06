/**
 * Stockfish running in this browser.
 *
 * The same `lite-single` WASM build the server analyses with runs here in a Web
 * Worker, so a player with a capable device pays the search on their own CPU
 * instead of the server's. The build is one file, about 1.8MB, single-threaded
 * and without a SharedArrayBuffer — which is the same compromise the server
 * makes, reached for a second reason: cross-origin isolation is not a thing a
 * static page can promise, and the lite build is the one that does not need it.
 *
 * Everything here is a fallback by design. A worker that will not start, a
 * download that stalls, a search that dies mid-flight — each is reported for the
 * person working on this next, and each costs the caller nothing more than
 * falling back to the server.
 */

import {
  runMoveSearch,
  runSearch,
  type EngineMove,
  type EngineMoveOptions,
  type EngineTransport,
} from '@/lib/chess/anti-cheat/engine-protocol'
import {
  clearBrowserEngineUnavailable,
  markBrowserEngineUnavailable,
} from '@/lib/chess/engine-capability'

/** Where the glue and its wasm live, copied there by `scripts/copy-engine.mjs`. */
const ENGINE_BASE = '/engine'

/**
 * The engine-as-worker URL.
 *
 * The glue is itself the worker: loaded from its own path it takes over the
 * worker's message channel, streams the wasm from the sibling path and posts every
 * output line as a string read straight from the engine's stdout. No hand-written
 * worker file sits between them, because this glue is already the wrapper its own
 * project ships for exactly this use.
 *
 * It must be the plain URL. Appending `#,worker` — which an earlier version of this
 * line did, reading the glue's own hash convention — sends this build of the glue
 * down its CommonJS-export branch instead of its worker branch: the worker starts,
 * evaluates a `module.exports` it has no `module` for, and never posts a single
 * line. Measured directly: plain URL answers `uciok` in ~3.6s and a 300ms search in
 * ~2s; `#,worker` says nothing at all. The client then sat out its 45s load timeout
 * before falling back to the server, which is why an engine game looked dead.
 */
const BROWSER_ENGINE_WORKER_URL = `${ENGINE_BASE}/stockfish-19-lite-single.js`

/**
 * A download that a bad connection could survive: the wasm is streamed, so this
 * bounds the whole load — fetch, compile and the first answer — rather than the
 * transfer alone.
 */
const LOAD_TIMEOUT_MS = 45_000

/** One search's ceiling. A phone pays more per depth than the measured server does. */
const SEARCH_TIMEOUT_MS = 30_000

/**
 * How long a failed load waits before another caller may try again.
 *
 * A site-entry warm-up can meet a tunnel that is still coming up; a search two
 * seconds later should not be told the engine is gone for the session because of it.
 * The wait is long enough that a dead network is not asked for 1.8MB on every press.
 */
const FAILURE_RETRY_MS = 30_000

export type BrowserEngineStatus = 'idle' | 'loading' | 'ready' | 'error'

/**
 * One worker, for the whole tab.
 *
 * The state machine is small and deliberately so: a load failure is remembered for
 * a cooldown, not for the session. Some failures are permanent — no wasm support, a
 * truncated worker script, a device that aborts the compile — but a warm-up can
 * also meet a tunnel that is still coming up. Retrying on the next explicit
 * warm-up, or after the cooldown, recovers the second without restarting 1.8MB on
 * every search.
 */
class EngineSession {
  private worker: Worker | null = null
  private loadPromise: Promise<Worker> | null = null
  private failed = false
  private failedAt = 0
  /**
   * The listener for the search in flight, or null while idle.
   *
   * The session is serialised — one search owns the channel until it settles —
   * so exactly like the server's runner there is only ever one listener at a
   * time.
   */
  private activeListener: ((line: string) => void) | null = null
  /**
   * The tail of the search queue.
   *
   * One worker has one output channel, and a listener attached for a search reads
   * every line that arrives. Two callers asking at once — the analysis page's
   * engine line and its review, or the room's live evaluation and the preload —
   * would otherwise interleave `ucinewgame`/`go` on that channel, and the engine
   * has been seen to trap in its wasm when the protocol is driven that way. The
   * queue keeps one search owning the channel until it settles.
   */
  private queue: Promise<void> = Promise.resolve()

  status(): BrowserEngineStatus {
    if (this.failed) return 'error'
    if (this.worker) return 'ready'
    if (this.loadPromise) return 'loading'
    return 'idle'
  }

  /** Resolves with the running worker, or rejects with why it could not be one. */
  ensureWorker(): Promise<Worker> {
    if (this.failed) {
      if (Date.now() - this.failedAt < FAILURE_RETRY_MS) {
        return Promise.reject(new Error('the browser engine failed recently'))
      }
      this.clearFailure()
    }
    this.loadPromise ??= this.startWorker()
    return this.loadPromise
  }

  /**
   * Forgets a failed load so an explicit warm-up can try again.
   *
   * Only the warm-up uses this. A caller that has just been told the engine is out
   * should get that answer, not start another download; a new game or a new visit is
   * a new decision, and the cooldown in `ensureWorker` covers the rest.
   */
  prepareForPreload(): void {
    if (this.failed) this.clearFailure()
  }

  private clearFailure(): void {
    this.failed = false
    this.failedAt = 0
    this.loadPromise = null
  }

  private startWorker(): Promise<Worker> {
    return new Promise<Worker>((resolve, reject) => {
      let worker: Worker
      try {
        worker = new Worker(BROWSER_ENGINE_WORKER_URL)
      } catch (error: unknown) {
        reject(this.fail(error instanceof Error ? error : new Error(String(error))))
        return
      }

      const timer = setTimeout(() => {
        settle(new Error(`the engine did not answer within ${LOAD_TIMEOUT_MS}ms of loading`))
      }, LOAD_TIMEOUT_MS)

      const fail = (error: unknown) => {
        worker.terminate()
        reject(this.fail(error instanceof Error ? error : new Error(String(error))))
      }

      const ready = () => {
        clearTimeout(timer)
        clearBrowserEngineUnavailable()
        this.worker = worker
        // Further message events are search output and are routed permanently
        // below, so the loading handler is replaced, not removed.
        worker.onmessage = this.routeLine
        resolve(worker)
      }

      const settle = (error?: Error) => {
        clearTimeout(timer)
        if (error) {
          fail(error)
          return
        }
        ready()
      }

      worker.onmessage = (event: MessageEvent) => {
        // The worker only posts strings on this channel before a progress port
        // is offered, and the load handler is only interested in readiness.
        if (typeof event.data !== 'string') return
        if (event.data.startsWith('uciok')) {
          settle()
          return
        }
        if (event.data.includes('uci string to send...')) {
          console.warn('[browser-engine] the engine answered before the commands reached it')
        }
      }
      worker.onerror = (error) => {
        fail(new Error(error.message || 'worker error while loading the engine'))
      }

      // Queued by the worker until it is ready, like every other command.
      worker.postMessage('uci')
    })
  }

  private fail(error: unknown): Error {
    if (!this.failed) {
      this.failed = true
      this.failedAt = Date.now()
      markBrowserEngineUnavailable()
      // Reported rather than swallowed: the fallback that follows is a network
      // request per search, and whoever comes next wants to know why it happened.
      console.warn('[browser-engine] the engine is unavailable, falling back to the server:', error)
    }
    return error instanceof Error ? error : new Error(String(error))
  }

  private routeLine = (event: MessageEvent) => {
    if (typeof event.data !== 'string') return
    this.activeListener?.(event.data)
  }

  /**
   * Runs one task on the worker.
   *
   * A task that throws terminates the instance the task ran on: an engine that
   * failed mid-search is not one that will answer the next question. The next
   * task starts a fresh one, since a restart from a compile that already
   * succeeded is quick — the retry question belongs to the caller, which usually
   * wants the network instead.
   */
  withEngine<T>(task: (transport: EngineTransport) => Promise<T>): Promise<T> {
    const result = this.queue.then(() => this.runTask(task))
    // The queue continues after a failed search: a search that failed terminates
    // the worker and clears the session, and the next task is the one that decides
    // whether a fresh worker can answer. Swallowing the failure on the queue tail
    // is what keeps one rejection from poisoning every later call.
    this.queue = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  private runTask<T>(task: (transport: EngineTransport) => Promise<T>): Promise<T> {
    return this.ensureWorker().then(
      (worker) =>
        new Promise<T>((resolve, reject) => {
          void task({
            sendCommand: (command: string) => {
              // A post into a terminated worker throws; the search in flight
              // rejects first and the teardown below has already caught it, so
              // this never becomes a promise chain failure on its own.
              try {
                worker.postMessage(command)
              } catch {
                // The caller's task is waiting on engine output that no longer
                // arrives; its own timeout ends it.
              }
            },
            attachListener: (listener) => {
              this.activeListener = listener
            },
          })
            .then(resolve)
            .catch((error: unknown) => {
              console.warn('[browser-engine] a search failed on this engine instance:', error)
              if (this.worker === worker) {
                this.worker = null
                this.loadPromise = null
              }
              reject(error instanceof Error ? error : new Error(String(error)))
            })
        })
    )
  }
}

const session = new EngineSession()

/** Whether the engine is loaded and can be asked questions right now. */
export function browserEngineReady(): boolean {
  return session.status() === 'ready'
}

/** What this session has decided about the engine, for the console and the tests. */
export function browserEngineStatus(): BrowserEngineStatus {
  return session.status()
}

/**
 * The engine's answer for many positions, in the server's own shape.
 *
 * Rejects — never resolves with nulls instead of answers — when the engine could
 * not be reached, so the caller falls back to the network with one catch. The
 * positions are searched one at a time through the single worker, which is what
 * the server does with its single instance too.
 */
export async function analysePositionsBrowser(
  fens: string[],
  depth: number,
  width: number
): Promise<Array<EngineMove | null>> {
  const out: Array<EngineMove | null> = []
  for (const fen of fens) {
    const { best, top } = await session.withEngine((transport) =>
      runSearch(transport, fen, depth, width, SEARCH_TIMEOUT_MS)
    )
    out.push(best ? { uci: best.uci, cp: best.cp, topMoves: top } : null)
  }
  return out
}

/**
 * The engine's move for a position, or null when it had none to offer.
 *
 * Null means a finished position, which is what the bot room reads as "the game
 * is over" — the same contract the server's runner is held to.
 */
export function suggestEngineMoveBrowser(
  fen: string,
  options: EngineMoveOptions
): Promise<string | null> {
  return session.withEngine((transport) => runMoveSearch(transport, fen, options))
}

/**
 * Starts the download and the compile without waiting for a question to need it.
 *
 * Worth calling on intent rather than on the move being due: a bot game started
 * from cold otherwise makes the player wait out 1.8MB before the first apparent
 * thought. Resolves true when the worker is answering, false when this device
 * cannot run it — never thrown, because a caller using this as a warm-up signal
 * loses nothing when the answer is no.
 */
export function preloadBrowserEngine(): Promise<boolean> {
  session.prepareForPreload()
  return session.ensureWorker().then(
    () => true,
    () => false
  )
}
