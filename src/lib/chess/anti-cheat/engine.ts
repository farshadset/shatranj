import type { Chess } from 'chess.js'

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
 * The `lite-single` build is deliberate. Detecting engine assistance is about
 * whether a move is better than a strong human finds it, which saturates at low
 * search depth, and the full build is roughly 50x larger and needs SharedArrayBuffer
 * with cross-origin isolation. Measured on this deployment, the lite build
 * answers a position in about 11ms at depth 8, so a 60-ply game costs well
 * under a second.
 */

/** Estimated strength of the lite build, used to convert move quality to Elo. */
export const ENGINE_ELO = 2200

/**
 * How many of the engine's best lines to report.
 *
 * Only the moves the engine lists can be evaluated: a played move outside this many
 * has no evaluation at all and is measured against the best one, which reports its
 * loss as zero. With three lines, a mistake that is only the engine's fifth choice
 * was therefore invisible, and a game full of them classified as flawless.
 *
 * Ten is chosen so that most real mistakes fall inside the reported set, at roughly
 * double the search cost of three.
 */
const TOP_MOVES = 10

/** Bumped whenever the signals or scoring change, so stored scores stay interpretable. */
export const ANALYZER_VERSION = 'anti-cheat-v1'

export interface EngineMove {
  /** UCI move, e.g. "e2e4". */
  uci: string
  /** Evaluation in centipawns from the side-to-move's point of view. */
  cp: number
  /** The top few moves and their evaluations, best first. */
  topMoves: Array<{ uci: string; cp: number }>
}

interface StockfishHandle {
  sendCommand: (command: string) => void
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
    return task(engine)
  })
  // Swallow rejection on the chain itself so one failed search cannot poison
  // every later one, while still returning the rejection to this caller.
  queue = run.catch(() => undefined)
  return run
}

async function getEngine(): Promise<StockfishHandle> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const { createRequire } = await import('node:module')
      const { readFile } = await import('node:fs/promises')
      const require_ = createRequire(import.meta.url)
      const initEngine = require_('stockfish')

      // The engine's Emscripten glue detects Node and sets `fetch = null` before
      // loading the wasm, expecting the Node loader to read the file through
      // readFileSync instead. It does read synchronously as a fallback, but only
      // for the module's own path resolution, and the resulting binary comes back
      // as a promise it does not await, so the first search dies with
      // "fetch is not a function".
      //
      // The fix is to give the module the binary up front, which is exactly what
      // the stockfish wrapper does when a build ships a split wasm: it sets
      // wasmBinary on the options object before instantiating. Reading it here and
      // letting the wrapper's locateFile find it keeps the same mechanism without
      // reimplementing the factory.
      const wasmPath = require_.resolve('stockfish/bin/stockfish-19-lite-single.wasm')
      const wasmBinary = await readFile(wasmPath)

      // A fetch shim that serves only this file. The engine nulls the global
      // during load, so it is installed immediately before and removed straight
      // after, and it is scoped to this one path so it cannot mask a real network
      // failure elsewhere.
      const originalFetch = globalThis.fetch
      globalThis.fetch = (async (input: unknown) => {
        const url = typeof input === 'string' ? input : String((input as { url?: string })?.url ?? '')
        if (url.endsWith('.wasm') || url.includes('stockfish-19-lite-single')) {
          return new Response(wasmBinary, {
            headers: { 'content-type': 'application/wasm' },
          })
        }
        return originalFetch(input as RequestInfo)
      }) as typeof fetch

      try {
        return (await initEngine('lite-single')) as StockfishHandle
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
 * Runs one search and resolves with the best move and the evaluation.
 *
 * Depth is fixed rather than time-limited on purpose: a time-based search
 * returns whatever it happened to finish, which varies with machine load and
 * would make scores incomparable between games.
 */
export function analysePosition(fen: string, depth = 8): Promise<EngineMove | null> {
  if (!isSearchable()) return Promise.resolve(null)

  return withEngine(async (engine) => {
    const { best, top } = await runSearch(engine, fen, depth)
    if (!best) return null
    return { uci: best.uci, cp: best.cp, topMoves: top }
  })
}

/**
 * Analyses many positions through one engine instance.
 *
 * Analyses are requested at a single depth for the whole batch rather than per
 * position, so a partially analysed game can never end up with scores mixed
 * from two different search depths.
 */
export function analysePositions(
  fens: string[],
  depth = 8,
  width = TOP_MOVES
): Promise<Array<EngineMove | null>> {
  if (!isSearchable() || fens.length === 0) return Promise.resolve(fens.map(() => null))

  return withEngine(async (engine) => {
    const out: Array<EngineMove | null> = []
    for (const fen of fens) {
      // Unwrapped here rather than pushed whole: runSearch returns the full
      // result including the ranking, but callers of the batch API want the
      // same EngineMove shape a single analysis returns.
      const { best, top } = await runSearch(engine, fen, depth, width)
      out.push(best ? { uci: best.uci, cp: best.cp, topMoves: top } : null)
    }
    return out
  })
}

interface RankedMove {
  uci: string
  cp: number
  depth: number
}

/**
 * Stands in for a forced mate, which Stockfish reports as a number of plies.
 * Clamping every score to this magnitude keeps a mate from dominating a mean of
 * ordinary evaluations, and keeps centipawn loss for a winning move finite.
 */
const MATE_CP = 10_000

/**
 * Whether a score is a forced mate.
 *
 * Every mating move is equally winning, but Stockfish names only the shortest mate
 * and scores the other mating moves as ordinary centipawns. Comparing those two
 * kinds of number directly would report a mate in two as several hundred
 * centipawns worse than a mate in one, which is not a real difference in the
 * quality of the decision.
 */
function isMate(cp: number): boolean {
  return Math.abs(cp) >= MATE_CP
}

/**
 * A mate is worth the same whatever its length, so all mates are reported at the
 * same value. Among mating moves the shorter one is still preferred, which is
 * handled by the engine's own multipv ordering rather than by the score.
 */
function normaliseForComparison(cp: number): number {
  return isMate(cp) ? MATE_CP : cp
}

/**
 * Parses one `info` line's principal variation and evaluation.
 *
 * A forced mate is reported as `score mate N` rather than `score cp N`, where N
 * counts plies rather than centipawns. A position decided by mate is the
 * clearest possible signal about move quality, so it is converted rather than
 * dropped: mates for the mover become a large positive score, mates against a
 * large negative one, and both are clamped so a mate cannot dominate a mean of
 * ordinary evaluations.
 */
function parseInfo(
  line: string
): { depth: number; cp: number; multipv: number; uci: string } | null {
  if (!line.startsWith('info ')) return null
  const tokens = line.trim().split(/\s+/)
  const depthIndex = tokens.indexOf('depth')
  const pvIndex = tokens.indexOf('pv')
  if (depthIndex < 0 || pvIndex < 0) return null
  const uci = tokens[pvIndex + 1]
  if (!uci) return null

  const scoreIndex = tokens.indexOf('score')
  let cp: number | null = null
  if (scoreIndex >= 0) {
    const unit = tokens[scoreIndex + 1]
    const value = Number(tokens[scoreIndex + 2])
    if (Number.isFinite(value)) {
      // Positive mate means the side to move mates in that many plies.
      if (unit === 'mate') cp = value > 0 ? MATE_CP : -MATE_CP
      else if (unit === 'cp') cp = value
    }
  }
  const depth = Number(tokens[depthIndex + 1])
  if (!Number.isFinite(depth) || cp === null) return null

  const multipvIndex = tokens.indexOf('multipv')
  const multipv = multipvIndex >= 0 ? Number(tokens[multipvIndex + 1]) : 1
  return { depth, cp, multipv: Number.isFinite(multipv) ? multipv : 1, uci }
}

/**
 * Centipawn loss of playing a worse move than the best one.
 *
 * Stockfish reports centipawns from the side to move, so the value has to be
 * normalised before comparing two different moves in the same position. Taking
 * the absolute value would say that a position which is lost either way has no
 * good moves, which is false: in a position that is lost, every move scores the
 * same and there is no such thing as losing more, so the difference from the
 * best move is what matters.
 *
 * This is why the reported cp stays signed and ordering happens on the signed
 * value: a positive score means the mover is better off after this move. The
 * centipawn loss a caller cares about is `best.cp - played.cp`, computed where
 * both are known.
 */
function signedCp(cp: number): number {
  return Math.max(-MATE_CP, Math.min(MATE_CP, cp))
}

function runSearch(
  engine: StockfishHandle,
  fen: string,
  depth: number,
  width = TOP_MOVES
): Promise<{ best: RankedMove | null; top: RankedMove[] }> {
  return new Promise((resolve, reject) => {
    const originalWrite = process.stdout.write.bind(process.stdout)
    // Only lines at the requested depth are considered. Stockfish re-reports its
    // best move as it searches deeper, and the leader at an intermediate depth
    // is frequently worse than the final answer: from the start position the
    // depth-5 leader is e2e3 while depth 8 settles on e2e4. Taking the best move
    // ever seen would therefore report e2e3, so each depth's line replaces the
    // previous one wholesale rather than merging across depths.
    const perDepth = new Map<number, RankedMove[]>()
    let bestDepth = -1
    let settled = false

    const restore = () => {
      process.stdout.write = originalWrite
    }

    const settle = (error?: Error) => {
      if (settled) return
      settled = true
      restore()
      if (error) {
        // Leaving the engine mid-search would corrupt the next caller, so it is
        // stopped before the rejection propagates.
        try {
          engine.sendCommand('stop')
        } catch {
          // The engine is already gone; nothing further to salvage.
        }
        reject(error)
        return
      }
      // Ordered by the engine's own multipv ranking rather than by centipawn value.
    // The two can disagree: in a position where the mover is losing badly, giving
    // away the queen can score better for the engine's ordering while every
    // score is negative, and sorting by the number would put the weakest move
    // first. multipv index is the engine's explicit statement of which move it
    // considers best.
    const ranked = (perDepth.get(bestDepth) ?? [])
        .filter((move): move is RankedMove => Boolean(move))
    const best = ranked[0] ?? null
    resolve({ best, top: ranked.slice(0, TOP_MOVES) })
    }

    const timer = setTimeout(() => {
      settle(new Error('Stockfish search timed out.'))
    }, 30_000)

    const settleAndClear = (error?: Error) => {
      // Cleared here rather than inside settle so no exit path can leave a timer
      // alive: a finished search would otherwise hold the process open for the
      // full 30 seconds.
      clearTimeout(timer)
      settle(error)
    }

    const record = (line: string) => {
      const parsed = parseInfo(line.trim())
      // Deeper output replaces shallower output outright.
      if (!parsed || parsed.depth < bestDepth) return
      bestDepth = parsed.depth
      const list = perDepth.get(parsed.depth) ?? []
      list[parsed.multipv - 1] = {
        uci: parsed.uci,
        cp: signedCp(parsed.cp),
        depth: parsed.depth,
      }
      perDepth.set(parsed.depth, list)
    }

    process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => {
      for (const line of String(chunk).split('\n')) {
        if (line.startsWith('bestmove')) {
          settleAndClear()
          break
        }
        record(line)
      }
      // Engine chatter is swallowed rather than forwarded so it cannot reach the
      // server's own stdout, but any write callback the caller passed is still
      // invoked so the write's signature is honoured.
      const callback = rest.find((value) => typeof value === 'function') as
        | ((...args: unknown[]) => void)
        | undefined
      callback?.()
      return true
    }) as typeof process.stdout.write

    try {
      engine.sendCommand('ucinewgame')
      // More than one variation per search, because "the played move was close to
      // the best one" is a comparison and a single line gives nothing to compare
      // against. The engine keeps the setting across searches, so it is set once
      // per search rather than tracked.
      engine.sendCommand(`setoption name MultiPV value ${Math.max(1, Math.trunc(width))}`)
      engine.sendCommand(`position fen ${fen}`)
      engine.sendCommand(`go depth ${Math.max(1, Math.trunc(depth))}`)
    } catch (error: unknown) {
      settleAndClear(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

/**
 * Whether the engine can be used at all.
 *
 * The analyser degrades rather than fails: if the engine is unavailable the
 * timing signals are still computable and still worth recording, so a missing
 * engine costs accuracy instead of breaking the pipeline.
 */
export function engineAvailable(): boolean {
  return isSearchable()
}

/** Converts a UCI move back to the square pair the rest of the codebase uses. */
export function uciToSquares(uci: string): { from: string; to: string } {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4) }
}

/** Convenience for callers that hold a Chess instance rather than a FEN string. */
export function analyseChess(chess: Chess, depth = 8): Promise<EngineMove | null> {
  return analysePosition(chess.fen(), depth)
}