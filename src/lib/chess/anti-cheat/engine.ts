import type { Chess } from 'chess.js'
import * as nodeModule from 'node:module'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import {
  MOVE_SEARCH_GRACE_MS,
  runMoveSearch,
  runSearch,
  SEARCH_TIMEOUT_MS,
  type EngineMove,
  type EngineMoveOptions,
  type EngineTransport,
} from './engine-protocol'
import {
  assertEngineBudgetAvailable,
  chargeEngineSearch,
} from '@/lib/chess/analysis/engine-budget'
import {
  activeEngineVariant,
  EngineBusyError,
  EnginePoolUnavailableError,
  getSharedEnginePool,
  type EnginePool,
} from './engine-pool'

export type { EngineMove, EngineMoveOptions } from './engine-protocol'
export { engineOptionsForRating } from './engine-protocol'
export { EngineBusyError } from './engine-pool'

/**
 * Stockfish access for the anti-cheat analyser.
 *
 * Three properties matter here, and each is a consequence of where this runs.
 *
 * First, the engine is a WASM module that can only handle one search at a
 * time, so calls are serialised through a promise chain. Concurrent callers
 * would otherwise interleave `position` and `go` commands and receive each
 * other's moves.
 *
 * Second, the engine is loaded once and kept warm. It costs about 140ms to
 * start, which is comparable to the search itself, so reloading per game would
 * double the cost of the whole analyser. Under pm2's single fork mode the
 * process is long-lived, so the engine survives between requests.
 *
 * Third, the engine output arrives on stdout rather than through a callback,
 * because that is how the Emscripten build of Stockfish reports. Output is
 * therefore captured by installing a stdout writer for the duration of one
 * search and restoring it immediately afterwards, including on failure.
 *
 * The `lite-single` build is deliberate, and it is a real compromise rather than an
 * equivalent: Chess.com runs the full NNUE build server-side for its Game Review and
 * reports diminishing returns only past the low 20s of depth, so this build at depth 12
 * is meaningfully weaker than what the review is measured against. The full build is
 * roughly 50x larger and needs SharedArrayBuffer with cross-origin isolation, which a
 * serverless deployment cannot promise.
 *
 * The depth and its measured cost are documented on `DEFAULT_ENGINE_DEPTH` in replay.ts.
 * The 11ms-at-depth-8 figure that used to be quoted here was measured on a much cheaper
 * position set than this project actually analyses; the numbers now recorded there are
 * from the engine's own output on real positions and are the ones to trust.
 */

/** Estimated strength of the lite build, used to convert move quality to Elo. */
export const ENGINE_ELO = 2200

/**
 * Which build of Stockfish this process runs.
 *
 * `lite-single` is one and a half megabytes and loads in about a tenth of a second;
 * `single` is the same engine with the full network, about ninety megabytes, and loads
 * in seconds. The small one is the default because a deployment pays for that weight
 * on every cold start and on every function size limit it counts against, and because
 * the review runs over every move of a game, where load time is paid once against tens
 * of seconds of search.
 *
 * The full network is what you want when the answer has to be the strongest one rather
 * than a fast one: set `STOCKFISH_VARIANT=single` and the engine loads it instead. The
 * depth asked for is a separate question, and the review's twelve is the right answer
 * for a pass over a whole game whether this is the small build or the large one.
 */
/**
 * The WASM build the in-process engine loads.
 *
 * Separate from the pool's variant: this process can only run the Emscripten
 * build, so a native pool changes nothing here.
 */
const WASM_VARIANT = process.env.STOCKFISH_VARIANT === 'single' ? 'single' : 'lite-single'

/**
 * The engine's name as it is stored beside a cached answer.
 *
 * A function rather than a constant, because the engine in use is decided when the
 * pool starts: a configured native binary that cannot run falls back to the WASM
 * workers, and the answer must be cached under the engine that actually produced
 * it. The same position answered by the small build, the full one and the native
 * one is three different answers, and a cache that served one for another would be
 * answering a question with a different question's answer.
 */
export function engineVariantName(): string {
  return activeEngineVariant()
}

/** Bumped whenever the signals or scoring change, so stored scores stay interpretable. */
export const ANALYZER_VERSION = 'anti-cheat-v1'

interface StockfishHandle {
  sendCommand: (command: string) => void
  /**
   * The Emscripten module's call interface. Not used by the search code, which goes
   * through `sendCommand`, but `sendCommand` is built on top of it below.
   */
  ccall?: (...args: unknown[]) => unknown
}

function isSearchable(): boolean {
  // stockfish.js is a CommonJS native-WASM module, so it cannot be bundled for
  // the browser and is loaded only on the server. Next.js statically analyses
  // requires, so this indirection through a variable keeps it out of any client
  // bundle.
  return typeof process !== 'undefined' && process.versions?.node != null
}

let enginePromise: Promise<StockfishHandle> | null = null
let queue: Promise<unknown> = Promise.resolve()

/**
 * Serialises work onto one engine instance.
 *
 * Every search runs to completion before the next starts, because the engine
 * keeps a single search state and a second `position` command mid-search would
 * abandon the first result.
 */
function withEngine<T>(task: (engine: StockfishHandle) => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const engine = await getEngine()
    try {
      return await task(engine)
    } catch (error) {
      /* The instance is thrown away when a search fails on it. A Stockfish that has
         failed mid-search — a search that ran past its timeout, a command it did not
         like — is not an engine that will answer the next question, and reusing it
         turns one failure into every failure after it. The next search loads a new
         one, which costs a moment and is worth it. */
      enginePromise = null
      throw error
    }
  })
  // Swallow rejection on the chain itself so one failed search cannot poison
  // every later one, while still returning the rejection to this caller.
  queue = run.catch(() => undefined)
  return run
}

/**
 * The day's engine-seconds gate around one task.
 *
 * `demand` decides whether the search is refused when the daily allowance is gone, or
 * merely recorded. The refusers are the repeated, unbounded paths — the review asked
 * again, the best-move key asked again — where a refusal mails the cost back to the
 * caller too, since their browser carries the same engine. `suggestEngineMove` is
 * recorded rather than gated: it is one bounded search per bot move inside a live game,
 * and refusing it would strand a player mid-game for the sake of less than a second
 * of CPU.
 *
 * The charge is the measured wall time of the task, which on a single-vCPU function
 * is the Active CPU the request actually spent. Charged in `finally` so a search that
 * died at its timeout still pays for the seconds it burned — a 30-second timeout is
 * exactly the cost that must be recorded, because it produced nothing.
 */
async function withinEngineBudget<T>(
  demand: boolean,
  task: () => Promise<T>
): Promise<T> {
  if (demand) {
    await assertEngineBudgetAvailable()
  }
  const startedAt = Date.now()
  try {
    return await task()
  } finally {
    await chargeEngineSearch((Date.now() - startedAt) / 1000)
  }
}

/**
 * `createRequire`, whichever shape the module system hands it back in.
 *
 * Under a plain runtime `node:module` is the module and the function is a property
 * of it. A server bundle replaces it with its own shim for Node built-ins, and that
 * shim arrives as a namespace with the function on `default`, so reading only
 * `.createRequire` yields undefined and every attempt below fails for the same
 * uninteresting reason. Both shapes are accepted, because which one appears depends
 * on the bundler rather than on anything this file decides.
 */
/**
 * Where the engine files live, given the build that was asked for.
 *
 * The copy under `engine/` is what a deployment uses, and the node_modules path is kept
 * as a fallback so the engine still runs before the copy step has ever been run locally.
 *
 * Which of the two is used is decided by whether the directory holds the build that was
 * asked for, not by whether it holds an `index.js`. `engine/` is a copy of one chosen
 * build, so a directory left behind by a run with the other `STOCKFISH_VARIANT` looks
 * perfectly valid and then cannot load anything — and an engine that cannot load is
 * silent: no answer, no error, nothing on the page but a search that never comes back,
 * which reads as a button that does nothing.
 */
function engineDirectory(variant: string): string {
  const candidates = [
    resolve(process.cwd(), 'engine'),
    resolve(process.cwd(), 'node_modules', 'stockfish')
  ]
  for (const candidate of candidates) {
    try {
      if (existsSync(resolve(candidate, `bin/stockfish-19-${variant}.js`))) return candidate
    } catch {
      // An unreadable directory is the expected case for the first candidate on a
      // machine where the copy has not run; fall through to the next.
    }
  }
  throw new Error(
    `the chess engine is not present: expected bin/stockfish-19-${variant}.js under engine/ or node_modules/stockfish`
  )
}

/**
 * webpack replaces `require` inside a bundle with its own module registry, and it
 * replaces the `node:module` binding with a stub whose `createRequire` is callable but
 * returns `undefined`. That is not a hypothetical: it is what the dev server does, and it
 * made the engine look absent on a machine where the files were sitting right there,
 * while the deployed bundle — built differently — loaded them without complaint.
 *
 * `__non_webpack_require__` is webpack's documented escape hatch for exactly this, and is
 * absent outside a bundle, so the plain `node:module` route stays as the fallback for
 * plain Node. Either way the require is created and then used to prove it works, because
 * a require that cannot be called is the failure being fixed here.
 */
declare const __non_webpack_require__: NodeRequire | undefined

function createRequireFrom(base: string): NodeRequire {
  const nonWebpack = typeof __non_webpack_require__ === 'function' ? __non_webpack_require__ : null
  if (nonWebpack) {
    const nodeModule_ = nonWebpack('node:module') as {
      createRequire?: (path: string) => NodeRequire
    }
    if (typeof nodeModule_.createRequire === 'function') {
      const required = nodeModule_.createRequire(base)
      if (typeof required === 'function') return required
    }
    return nonWebpack
  }

  const module_ = nodeModule as unknown as {
    createRequire?: (path: string) => NodeRequire
    default?: { createRequire?: (path: string) => NodeRequire }
  }
  const createRequire = module_.createRequire ?? module_.default?.createRequire
  if (typeof createRequire !== 'function') {
    throw new Error('createRequire is unavailable in this runtime.')
  }
  return createRequire(base)
}

/**
 * A `require` rooted at a directory that exists in the deployed output.
 *
 * The base is `process.cwd()` rather than `import.meta.url` because a server bundle
 * rewrites `import.meta.url` into the module's source path, a file that is in the
 * repository and not in the build output. A require based there is rooted in a
 * directory with no `node_modules` beneath it.
 *
 * Nothing here asks for the engine by package name. That was the previous approach and
 * it was the reason the engine was silently missing from production: resolving a bare
 * specifier like `stockfish/package.json` depends on a `node_modules` tree being present
 * next to the running server, which a traced deployment does not guarantee. The failure
 * named a module rather than the mistake, and it happened before any real load was
 * attempted, so a working engine on the very same deployment looked broken.
 *
 * Files are loaded by absolute path instead, which needs no `node_modules` at all.
 */
function engineRequire(): NodeRequire {
  return createRequireFrom(join(process.cwd(), 'package.json'))
}

/**
 * The line handler for the search currently in progress, or null when the engine is idle.
 *
 * `withEngine` serialises every search through one chain and there is a single engine
 * instance, so only one search can be listening at a time. Routing output through one
 * place rather than by replacing `process.stdout.write` also keeps unrelated writes from
 * being swallowed, and it is the channel the engine itself offers for this purpose.
 */
let activeListener: ((line: string) => void) | null = null

async function getEngine(): Promise<StockfishHandle> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const require_ = engineRequire()

      // `scripts/copy-engine.mjs` runs before the build and copies the two files this
      // actually loads into `engine/`. The copy exists because a traced deployment does
      // not promise to carry the whole of node_modules, and the files the engine needs
      // are reached through a computed specifier that file tracing cannot follow.
      const engineDir = engineDirectory(WASM_VARIANT)
      const gluePath = resolve(engineDir, `bin/stockfish-19-${WASM_VARIANT}.js`)
      const wasmPath = resolve(engineDir, `bin/stockfish-19-${WASM_VARIANT}.wasm`)

      // The glue is called directly instead of through the package's wrapper.
      //
      // The wrapper builds its own options object containing only `locateFile`, so the
      // Emscripten factory finds no `listener` on it and sends every line to
      // `console.log` instead. That works on a workstation, where `console.log` happens
      // to end up at `process.stdout.write`, which is what the old code patched. Deployed,
      // it does not: the engine reported zero lines of output and every search died on
      // its timeout while loading the binary perfectly. `listener` is the channel the
      // engine defines for this, it is read by the factory directly, and it works the
      // same in every runtime.
      // Two stages, which is how the package's wrapper calls it too. The first call
      // resolves the binary and yields a function; the second is handed the options the
      // module is configured with, including the output listener.
      //
      // The require cache is cleared first, because the glue is a one-shot factory. Once
      // it has been called, that same cached module returns the instance it built rather
      // than a factory, so a second load in the same process gets an object where a
      // function is expected and dies on "stageOne is not a function". That is not a
      // corner case: the dev server loads this module into several bundles that share one
      // require cache, so whichever one ran first consumed the factory and every other
      // one failed afterwards, in the same process, on files that were present the whole
      // time. Each load therefore takes a fresh copy of the glue.
      delete require_.cache?.[gluePath]
      const loadModule = require_(gluePath) as (
        options: Record<string, unknown>
      ) => Promise<(options: Record<string, unknown>) => Promise<StockfishHandle>>

      // The glue detects Node and sets `fetch = null` before loading the wasm, expecting
      // the Node loader to read the file itself. It does read synchronously as a
      // fallback, but only for its own path resolution, and the resulting binary comes
      // back as a promise it never awaits, so the first search dies with
      // "fetch is not a function". Handing it the binary up front is what the package's
      // wrapper does when a build ships a split wasm.
      const wasmBinary = await readFile(wasmPath)

      const originalFetch = globalThis.fetch
      globalThis.fetch = (async (input: unknown) => {
        const url =
          typeof input === 'string'
            ? input
            : String((input as { url?: string })?.url ?? '')
        if (url.endsWith('.wasm') || url.includes('stockfish-19-lite-single')) {
          return new Response(wasmBinary, {
            headers: { 'content-type': 'application/wasm' },
          })
        }
        return originalFetch(input as RequestInfo)
      }) as typeof fetch

      const loadStartedAt = Date.now()
      try {
        const locateFile = (path: string) =>
          path.endsWith('.wasm') ? wasmPath : gluePath
        const stageOne = await loadModule({ wasmBinary, locateFile })
        const engine = await stageOne({
          wasmBinary,
          locateFile,
          listener: (line: string) => activeListener?.(line),
        })

        // Defined here rather than taken from the package wrapper, for the same reason
        // the factory is called directly. `go` has to be asynchronous, otherwise the
        // call blocks the loop that has to read the engine's own output back.
        const ccall = engine.ccall
        if (typeof ccall !== 'function') {
          throw new Error('the engine loaded but exposes no call interface, so it cannot be driven.')
        }
        engine.sendCommand = (command: string) => {
          setImmediate(() => {
            ccall('command', null, ['string'], [command], {
              async: /^go\b/.test(command),
            })
          })
        }

        console.log(`[anti-cheat] engine loaded in ${Date.now() - loadStartedAt}ms`)
        return engine
      } finally {
        globalThis.fetch = originalFetch
      }
    })().catch((error: unknown) => {
      // A failed load must not be cached, or the analyser would be permanently
      // disabled for the life of the process.
      enginePromise = null
      throw error
    })
  }
  return enginePromise
}

/**
 * The transport the shared protocol module drives.
 *
 * A fresh adapter per search, closed over the warm handle: the protocol attaches
 * and detaches only its own listener, and the module-level `activeListener` stays
 * the one channel the engine factory knows about.
 */
function transportFor(engine: StockfishHandle): EngineTransport {
  return {
    sendCommand: (command: string) => {
      engine.sendCommand(command)
    },
    attachListener: (listener) => {
      activeListener = listener
    },
  }
}

/**
 * How long one search may run before it is given up on.
 *
 * Thirty seconds is a ceiling rather than a target. Measured over a real 103-ply game,
 * a depth-19 search averaged 3.3s a position, so the depth this asks for is reached
 * several times over inside the ceiling and the timeout only ever fires on a depth that
 * cannot be reached at all — a search that hits it has produced no answer, which is why
 * it rejects rather than resolving with whatever it had. That is the right failure: a
 * review built from searches that all timed out is a review of no moves, and is far
 * better told apart from a review that measured something.
 */
const SEARCH_TIMEOUT = SEARCH_TIMEOUT_MS

interface PooledRankedMove {
  uci: string
  cp: number
  depth: number
}

interface PooledSearchResult {
  best: PooledRankedMove | null
  top: PooledRankedMove[]
}

function toEngineMove(result: PooledSearchResult): EngineMove | null {
  if (!result.best) return null
  return {
    uci: result.best.uci,
    cp: result.best.cp,
    topMoves: result.top.map(({ uci, cp }) => ({ uci, cp })),
  }
}

/**
 * One search through the worker pool, or null when the pool is not available.
 *
 * A worker that dies mid-search is treated as unavailable and the caller falls back
 * to the warm in-process engine. A full queue is different: that is backpressure, and
 * it is rethrown so the route can answer with a retry instead of spending the same
 * CPU on the main thread and making the overload worse.
 */
async function pooledSearch(
  fen: string,
  depth: number,
  width: number | undefined,
  priority: 'high' | 'low',
): Promise<PooledSearchResult | null> {
  const pool = await getSharedEnginePool()
  if (!pool || !pool.usable) return null
  try {
    return (await pool.run(
      'search',
      { fen, depth, width },
      { priority, timeoutMs: SEARCH_TIMEOUT },
    )) as PooledSearchResult
  } catch (error: unknown) {
    if (error instanceof EngineBusyError) throw error
    console.warn('[anti-cheat] engine worker search failed; using the in-process engine:', error)
    return null
  }
}

async function pooledMove(
  fen: string,
  options: EngineMoveOptions,
): Promise<{ uci: string | null } | null> {
  const pool = await getSharedEnginePool()
  if (!pool || !pool.usable) return null
  try {
    return (await pool.run(
      'move',
      { fen, options: options as unknown as Record<string, unknown> },
      { priority: 'low', timeoutMs: options.movetimeMs + MOVE_SEARCH_GRACE_MS },
    )) as { uci: string | null }
  } catch (error: unknown) {
    if (error instanceof EngineBusyError) throw error
    console.warn('[anti-cheat] engine worker move failed; using the in-process engine:', error)
    return null
  }
}

/**
 * Runs one search and resolves with the best move and the evaluation.
 *
 * Depth is fixed rather than time-limited on purpose: a time-based search
 * returns whatever it happened to finish, which varies with machine load and
 * would make scores incomparable between games.
 */
export function analysePosition(
  fen: string,
  depth = 8,
): Promise<EngineMove | null> {
  if (!isSearchable()) return Promise.resolve(null)

  return withinEngineBudget(true, async () => {
    const pooled = await pooledSearch(fen, depth, undefined, 'low')
    if (pooled) return toEngineMove(pooled)

    return withEngine(async (engine) => {
      const { best, top } = await runSearch(
        transportFor(engine),
        fen,
        depth,
        undefined,
        SEARCH_TIMEOUT
      )
      if (!best) return null
      return { uci: best.uci, cp: best.cp, topMoves: top }
    })
  })
}

/** Positions between budget reads inside one batch; see `analysePositions`. */
const BUDGET_READ_EVERY = 8

/** Seconds of search that may pass before the batch writes its charge. */
const CHARGE_EVERY_SECONDS = 15

/**
 * Analyses many positions through the worker pool, or one warm instance as fallback.
 *
 * Analyses are requested at a single depth for the whole batch rather than per
 * position, so a partially analysed game can never end up with scores mixed
 * from two different search depths.
 */
export async function analysePositions(
  fens: string[],
  depth = 8,
  width?: number,
  options: { priority?: 'high' | 'low'; budgetSeconds?: number } = {},
): Promise<Array<EngineMove | null>> {
  if (!isSearchable() || fens.length === 0) return fens.map(() => null)

  const pool = await getSharedEnginePool()
  if (pool?.usable) {
    try {
      return await analysePositionsPooled(
        pool,
        fens,
        depth,
        width,
        options.priority ?? 'low',
        options.budgetSeconds,
      )
    } catch (error: unknown) {
      if (error instanceof EngineBusyError) throw error
      if (error instanceof EnginePoolUnavailableError) {
        // The pool may have been released while idle between being read and
        // being used. Ask once more, which builds a fresh one; only a pool
        // that still cannot start falls back to the in-process engine.
        const fresh = await getSharedEnginePool()
        if (fresh?.usable) {
          return analysePositionsPooled(
            fresh,
            fens,
            depth,
            width,
            options.priority ?? 'low',
            options.budgetSeconds,
          )
        }
        console.warn(
          '[anti-cheat] the engine pool became unavailable; retrying the batch in-process:',
          error,
        )
        return analysePositionsLocal(fens, depth, width)
      }
      throw error
    }
  }

  return analysePositionsLocal(fens, depth, width)
}

/**
 * The bounded-concurrency batch.
 *
 * Each runner holds at most one search at a time and the pool owns the real limit, so
 * two reviews share the workers instead of one review claiming all of them. The
 * window is twice the worker count: enough to keep both workers fed while one position
 * finishes, small enough that a queued review cannot grow the queue without bound.
 */
async function analysePositionsPooled(
  pool: EnginePool,
  fens: string[],
  depth: number,
  width: number | undefined,
  priority: 'high' | 'low',
  budgetSeconds: number | undefined,
): Promise<Array<EngineMove | null>> {
  const out: Array<EngineMove | null> = new Array(fens.length).fill(null)
  let nextIndex = 0
  let completed = 0
  let unchargedSeconds = 0
  let chargeChain: Promise<void> = Promise.resolve()
  let failure: unknown = null

  const flushCharge = (seconds: number) => {
    chargeChain = chargeChain.then(() => chargeEngineSearch(seconds))
  }

  const runners = Array.from(
    { length: Math.min(Math.max(1, pool.size * 2), fens.length) },
    async () => {
      while (true) {
        if (failure) return
        const index = nextIndex
        nextIndex += 1
        if (index >= fens.length) return

        if (index % BUDGET_READ_EVERY === 0) {
          try {
            await assertEngineBudgetAvailable(budgetSeconds)
          } catch (error: unknown) {
            failure = error
            return
          }
        }

        const startedAt = Date.now()
        try {
          const result = (await pool.run(
            'search',
            { fen: fens[index], depth, width },
            { priority, timeoutMs: SEARCH_TIMEOUT },
          )) as PooledSearchResult
          out[index] = toEngineMove(result)
        } catch (error: unknown) {
          failure = error
          return
        } finally {
          unchargedSeconds += (Date.now() - startedAt) / 1000
          if (unchargedSeconds >= CHARGE_EVERY_SECONDS) {
            const seconds = unchargedSeconds
            unchargedSeconds = 0
            flushCharge(seconds)
          }
          completed += 1
        }

        if (completed % BUDGET_READ_EVERY === 0) {
          try {
            await assertEngineBudgetAvailable()
          } catch (error: unknown) {
            failure = error
            return
          }
        }
      }
    },
  )

  await Promise.all(runners)
  if (unchargedSeconds > 0) {
    const seconds = unchargedSeconds
    unchargedSeconds = 0
    flushCharge(seconds)
  }
  await chargeChain
  if (failure) throw failure
  return out
}

/**
 * The serial fallback, unchanged: one warm engine, one search at a time.
 *
 * The budget is read and charged once per batch, not once per search. Both are round
 * trips to the database, and the review asks about one position per ply: a forty-ply
 * game paid eighty of them, seconds of wall time that had nothing to do with the
 * search — measured on this deployment, a six-ply review spent most of its nine
 * seconds waiting on the counter rather than on the engine. Reading every eighth
 * position keeps the day's ceiling honest for a long batch, and charging every fifteen
 * seconds keeps a batch that dies part-way from spending unaccounted CPU. The cost is
 * also the database's: the same review used to make eighty calls to it through the
 * free plan's API.
 */
function analysePositionsLocal(
  fens: string[],
  depth: number,
  width?: number,
): Promise<Array<EngineMove | null>> {
  return withEngine(async (engine) => {
    const out: Array<EngineMove | null> = []
    let unchargedSeconds = 0
    const flushCharge = async () => {
      if (unchargedSeconds <= 0) return
      const seconds = unchargedSeconds
      unchargedSeconds = 0
      await chargeEngineSearch(seconds)
    }
    try {
      for (let index = 0; index < fens.length; index += 1) {
        const fen = fens[index]
        // A batch spans minutes, so the budget is re-read rather than trusted once:
        // a batch that starts inside the allowance can exhaust it, and a refusal
        // part-way is better than an unaccounted run to the end.
        if (index % BUDGET_READ_EVERY === 0) await assertEngineBudgetAvailable()
        // Unwrapped here rather than pushed whole: runSearch returns the full
        // result including the ranking, but callers of the batch API want the
        // same EngineMove shape a single analysis returns.
        const startedAt = Date.now()
        try {
          const { best, top } = await runSearch(
            transportFor(engine),
            fen,
            depth,
            width,
            SEARCH_TIMEOUT
          )
          out.push(best ? { uci: best.uci, cp: best.cp, topMoves: top } : null)
        } finally {
          // `finally` rather than after the push, so a search lost to its timeout,
          // the most expensive 30 seconds of all, is still charged.
          unchargedSeconds += (Date.now() - startedAt) / 1000
          if (unchargedSeconds >= CHARGE_EVERY_SECONDS) await flushCharge()
        }
      }
    } finally {
      await flushCharge()
    }
    return out
  })
}

/** Whether the engine can be used at all. */
export function engineAvailable(): boolean {
  return isSearchable()
}

/**
 * The engine's move for a position, as UCI.
 *
 * The rung's strength and budget come from the shared protocol, which carries the
 * ladder's measured bands; the move search runs through the worker pool when it is
 * available and through the serialised in-process engine otherwise.
 */
export async function suggestEngineMove(
  fen: string,
  options: EngineMoveOptions
): Promise<string | null> {
  if (!isSearchable()) return null

  const pooled = await pooledMove(fen, options)
  if (pooled) return pooled.uci

  return withEngine((engine) => runMoveSearch(transportFor(engine), fen, options))
}

/** Converts a UCI move back to the square pair the rest of the codebase uses. */
export function uciToSquares(uci: string): { from: string; to: string } {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4) }
}

/** Convenience for callers that hold a Chess instance rather than a FEN string. */
export function analyseChess(chess: Chess, depth = 8): Promise<EngineMove | null> {
  return analysePosition(chess.fen(), depth)
}
