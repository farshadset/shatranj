import type { Chess } from 'chess.js'
import * as nodeModule from 'node:module'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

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
const ENGINE_VARIANT = process.env.STOCKFISH_VARIANT === 'single' ? 'single' : 'lite-single'

/**
 * The build's name as it is stored beside a cached answer.
 *
 * The name rather than the constant itself, because a stored answer has to say which
 * build gave it: the same position answered by the small build and by the full one is
 * two different answers, and a cache that served one for the other would be answering a
 * question with a different question's answer.
 */
export const ENGINE_VARIANT_NAME = ENGINE_VARIANT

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
      const engineDir = engineDirectory(ENGINE_VARIANT)
      const gluePath = resolve(engineDir, `bin/stockfish-19-${ENGINE_VARIANT}.js`)
      const wasmPath = resolve(engineDir, `bin/stockfish-19-${ENGINE_VARIANT}.wasm`)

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
const SEARCH_TIMEOUT_MS = 30_000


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
  width = TOP_MOVES,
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
 * The lowest number that still means "mate", and so the width of the band mates are
 * packed into.
 *
 * A mate is stored as `MATE_CP - plies`, which is how the engine itself reports one and
 * what keeps the distance instead of throwing it away: clamped to a single value, a mate
 * in three and a mate in one arrive at the reader as the same number, and the one thing
 * worth knowing about a position that is about to end is how long it has to run.
 * Plies are counted from the mate backwards, so the shortest mate — checkmate itself —
 * sits exactly on `MATE_CP` and the longest fits just above this floor.
 */
const MATE_PLY_SPAN = 999

const MATE_CP_FLOOR = MATE_CP - MATE_PLY_SPAN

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
  return Math.abs(cp) >= MATE_CP_FLOOR
}

/**
 * A mate score, as the engine's `score mate N` is written here.
 *
 * `plies` counts from the side to move, so a positive one is that side mating and a
 * negative one is that side being mated. A mate longer than the band would collide with
 * an ordinary evaluation, so it is held at the far end of it rather than allowed to.
 */
function mateCp(plies: number): number {
  // The distance is taken from the absolute value because the engine counts both
  // directions: a positive score is "the side to move mates in N", a negative one is
  // "the side to move is mated in N". Clamping the signed value instead of its
  // magnitude flattened every "mated in" score onto the same number, so a mate in one
  // and a mate in three arrived as the same -10000 — and after the sign flip the review
  // keeps evaluations in, that made a player delivering mate indistinguishable from a
  // player facing mate next move, on the single move where the difference decides
  // whether the game is over.
  const distance = Math.min(Math.abs(Math.round(plies)), MATE_PLY_SPAN)
  const magnitude = MATE_CP - distance
  return plies >= 0 ? magnitude : -magnitude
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
 * large negative one, and both keep N so the reader can be told how many moves
 * are left rather than only that the game is decided.
 */
function parseInfo(
  line: string
): { depth: number; cp: number; multipv: number; uci: string } | null {
  if (!line.startsWith('info ')) return null;
  const tokens = line.trim().split(/\s+/)
  const depthIndex = tokens.indexOf('depth')
  const pvIndex = tokens.indexOf('pv')
  if (depthIndex < 0 || pvIndex < 0) return null;
  const uci = tokens[pvIndex + 1]
  if (!uci) return null;

  const scoreIndex = tokens.indexOf('score')
  let cp: number | null = null
  if (scoreIndex >= 0) {
    const unit = tokens[scoreIndex + 1]
    const value = Number(tokens[scoreIndex + 2])
    if (Number.isFinite(value)) {
      // Positive mate means the side to move mates in that many plies; negative mate
      // means it is mated in them, and zero is a position that is already mate.
      if (unit === 'mate') cp = mateCp(value)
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
  width = TOP_MOVES,
): Promise<{ best: RankedMove | null; top: RankedMove[] }> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now()
    // Only lines at the requested depth are considered. Stockfish re-reports its
    // best move as it searches deeper, and the leader at an intermediate depth
    // is frequently worse than the final answer: from the start position the
    // depth-5 leader is e2e3 while depth 8 settles on e2e4. Taking the best move
    // ever seen would therefore report e2e3, so each depth's line replaces the
    // previous one wholesale rather than merging across depths.
    const perDepth = new Map<number, RankedMove[]>()
    let bestDepth = -1
    let settled = false
    // Counted so a failure can say whether the engine was silent or merely slow. Those
    // two need opposite fixes and the bare timeout message cannot tell them apart.
    let linesSeen = 0

    const settle = (error?: Error) => {
      if (settled) return
      settled = true
      // Cleared before anything else so a line arriving during teardown goes nowhere
      // rather than into a search that has already resolved.
      activeListener = null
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
      settle(
        new Error(
          `Stockfish search timed out after ${Date.now() - startedAt}ms ` +
            `for depth ${depth} after ${linesSeen} lines of output ` +
            `(best depth reached: ${bestDepth}). ` +
            (linesSeen === 0
              ? 'The engine produced no output at all, so it is not searching.'
              : 'The engine is searching but too slowly for the budget.')
        )
      )
    }, SEARCH_TIMEOUT_MS)

    const settleAndClear = (error?: Error) => {
      // Cleared here rather than inside settle so no exit path can leave a timer
      // alive: a finished search would otherwise hold the process open for the
      // full 30 seconds.
      clearTimeout(timer)
      settle(error)
    }

    const record = (line: string) => {
      linesSeen++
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

    // One line at a time, from the engine's own listener. The wrapper passed a whole
    // chunk when it wrote through stdout, so lines are still split: the factory emits a
    // line per call in practice, but the previous code depended on splitting and the
    // engine is free to batch.
    activeListener = (line: string) => {
      if (line.startsWith('bestmove')) {
        settleAndClear()
        return
      }
      record(line)
    }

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

/** How the bot asks the engine for a move, as opposed to asking it to judge one. */
export interface EngineMoveOptions {
  /**
   * The strength to play at, or null for the engine's own full strength.
   *
   * Stockfish's own `UCI_Elo` accepts 1320 to 3190. null is the only way to ask
   * for anything stronger, which is why the top of the bot ladder uses it rather
   * than passing a number the engine would silently round.
   */
  elo: number | null
  /** A ceiling on the search. The move time below is usually what ends it first. */
  depth: number
  /** A floor on thinking, so a position resolved in a millisecond is not a snap. */
  movetimeMs: number
}

/**
 * The engine's move for a position, as UCI.
 *
 * This is here rather than in the bot module because the engine instance is the
 * scarce resource: it is one WASM module that handles a single search at a time
 * and it costs about 140ms to start. A second module loading its own would mean
 * a second copy of a 45MB binary in the same process, and the two would fight
 * over the CPU the site already budgets for the analyser.
 *
 * It reads only `bestmove`. The analysis path above parses every `info` line to
 * build a ranked list, which is what scoring a played move needs and is wasted
 * work when the caller just wants a move to play.
 */
export function suggestEngineMove(
  fen: string,
  options: EngineMoveOptions
): Promise<string | null> {
  if (!isSearchable()) return Promise.resolve(null)

  return withEngine((engine) =>
    new Promise<string | null>((resolve, reject) => {
      let settled = false
      let uci: string | null = null

      const settle = (error?: Error) => {
        if (settled) return
        settled = true
        activeListener = null
        if (error) {
          try {
            engine.sendCommand('stop')
          } catch {
            // The engine is already gone; nothing further to salvage.
          }
          reject(error)
          return
        }
        // `(0000)` and an empty answer are Stockfish's way of saying it had no
        // move to offer, which is a terminal position rather than a failure.
        resolve(uci && uci !== '(0000)' ? uci : null)
      }

      // Long enough that the engine always gets to answer for itself first: the
      // search is bounded by `movetime`, and the depth ceiling is not reached
      // before it in any position this is called with.
      const timer = setTimeout(() => {
        settle(new Error(`Stockfish did not answer within ${options.movetimeMs + 5_000}ms.`))
      }, options.movetimeMs + 5_000)

      const settleAndClear = (error?: Error) => {
        clearTimeout(timer)
        settle(error)
      }

      activeListener = (line: string) => {
        if (!line.startsWith('bestmove')) return
        uci = line.trim().split(/\s+/)[1] ?? null
        settleAndClear()
      }

      try {
        engine.sendCommand('ucinewgame')
        engine.sendCommand('setoption name MultiPV value 1')
        // Set per search rather than once, because the same warm engine serves the
        // analyser at full strength and the bot at a chosen strength, and whichever
        // ran last would otherwise decide what this one does.
        if (options.elo === null) {
          engine.sendCommand('setoption name UCI_LimitStrength value false')
        } else {
          engine.sendCommand('setoption name UCI_LimitStrength value true')
          engine.sendCommand(`setoption name UCI_Elo value ${Math.trunc(options.elo)}`)
        }
        engine.sendCommand(`position fen ${fen}`)
        engine.sendCommand(`go movetime ${Math.max(1, Math.trunc(options.movetimeMs))} depth ${Math.max(1, Math.trunc(options.depth))}`)
      } catch (error: unknown) {
        settleAndClear(error instanceof Error ? error : new Error(String(error)))
      }
    })
  )
}

/** Converts a UCI move back to the square pair the rest of the codebase uses. */
export function uciToSquares(uci: string): { from: string; to: string } {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4) }
}

/** Convenience for callers that hold a Chess instance rather than a FEN string. */
export function analyseChess(chess: Chess, depth = 8): Promise<EngineMove | null> {
  return analysePosition(chess.fen(), depth)
}