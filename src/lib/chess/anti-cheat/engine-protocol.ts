/**
 * The Stockfish command protocol and its parsing, shared by every runner.
 *
 * The same WASM build answers both runtimes now — the server process through the
 * glue's Emscripten interface, and a browser through a Web Worker — and a
 * centipawn loss computed from one runtime's answer must mean the same thing
 * computed from the other's. This is that part: the wire, the `info` parser, the
 * mate encoding and the per-rung search settings. It is pure on purpose: no
 * imports that a browser bundle cannot carry, so both runners can depend on it.
 */

/** The engine's answer for one position. */
export interface EngineMove {
  /** UCI move, e.g. "e2e4". */
  uci: string
  /** Evaluation in centipawns from the side-to-move's point of view. */
  cp: number
  /** The top few moves and their evaluations, best first. */
  topMoves: Array<{ uci: string; cp: number }>
}

/** How the engine's strength is bounded when it is asked for a move. */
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
 * What a runner gives this module to drive an engine with.
 *
 * Both transports answer the same shape: one Searchfish that processes one command
 * at a time and reports through a single output channel. The server registers its
 * listener in a module variable because the Emscripten build calls the factory's
 * own `listener`; the Worker calls back its message handler. That difference ends
 * at this interface.
 */
export interface EngineTransport {
  sendCommand: (command: string) => void
  /**
   * Installs the output handler for the search about to run, or null to detach.
   * Never left dangling: every exit path of a search clears it before returning.
   */
  attachListener: (listener: ((line: string) => void) | null) => void
}

/**
 * How long one search may run before it is given up on.
 *
 * The server's measured cost at depth 19 averaged 3.3s a position, so the depth a
 * caller asks for is reached several times over inside this ceiling even on a slow
 * machine, and the timeout only ever fires on a depth that cannot be reached at
 * all. A search that hits it has produced no answer, which is why it rejects rather
 * than resolving with whatever it had.
 */
export const SEARCH_TIMEOUT_MS = 30_000

/** Long enough that the engine always gets to answer for itself first. */
export const MOVE_SEARCH_GRACE_MS = 5_000

/** Stands in for a forced mate, which Stockfish reports as a number of plies. */
export const MATE_CP = 10_000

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
 *
 * The distance is taken from the absolute value because the engine counts both
 * directions: a positive score is "the side to move mates in N", a negative one is
 * "the side to move is mated in N". Clamping the signed value instead of its
 * magnitude flattened every "mated in" score onto the same number, so a mate in one
 * and a mate in three arrived as the same -10000 — and after the sign flip the review
 * keeps evaluations in, that made a player delivering mate indistinguishable from a
 * player facing mate next move, on the single move where the difference decides
 * whether the game is over.
 */
function mateCp(plies: number): number {
  const distance = Math.min(Math.abs(Math.round(plies)), MATE_PLY_SPAN)
  const magnitude = MATE_CP - distance
  return plies >= 0 ? magnitude : -magnitude
}

export function signedCp(cp: number): number {
  return Math.max(-MATE_CP, Math.min(MATE_CP, cp))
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
export function parseInfo(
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

interface RankedMove {
  uci: string
  cp: number
  depth: number
}

/**
 * Runs one position through the transport and resolves with its ranked answers.
 *
 * The transport is assumed to be owned by this function until it returns: the
 * caller keeps the engine serialised so there is only ever one listener attached,
 * which is what lets a new line belong to the search in flight.
 */
export function runSearch(
  transport: EngineTransport,
  fen: string,
  depth: number,
  width = 10,
  timeoutMs = SEARCH_TIMEOUT_MS,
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
      transport.attachListener(null)
      if (error) {
        // Leaving the engine mid-search would corrupt the next caller, so it is
        // stopped before the rejection propagates.
        try {
          transport.sendCommand('stop')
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
      const ranked = (perDepth.get(bestDepth) ?? []).filter(
        (move): move is RankedMove => Boolean(move)
      )
      const best = ranked[0] ?? null
      resolve({ best, top: ranked.slice(0, width) })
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
    }, timeoutMs)

    const settleAndClear = (error?: Error) => {
      // Cleared here rather than inside settle so no exit path can leave a timer
      // alive: a finished search would otherwise hold the worker open for the
      // full budget.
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

    transport.attachListener((line: string) => {
      if (line.startsWith('bestmove')) {
        settleAndClear()
        return
      }
      record(line)
    })

    try {
      transport.sendCommand('ucinewgame')
      // More than one variation per search, because "the played move was close to
      // the best one" is a comparison and a single line gives nothing to compare
      // against. The engine keeps the setting across searches, so it is set once
      // per search rather than tracked.
      transport.sendCommand(`setoption name MultiPV value ${Math.max(1, Math.trunc(width))}`)
      transport.sendCommand(`position fen ${fen}`)
      transport.sendCommand(`go depth ${Math.max(1, Math.trunc(depth))}`)
    } catch (error: unknown) {
      settleAndClear(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

/**
 * Runs the engine's own chosen move, deciding nothing about strength here.
 *
 * `options` carries the strength and the budget; the caller builds them from
 * `engineOptionsForRating` where a rung asked for a move. `timeoutMs` is sized
 * off the move time plus slack, because the search is bounded by `movetime` and
 * the depth ceiling is not reached before it in any position this is called with.
 */
export function runMoveSearch(
  transport: EngineTransport,
  fen: string,
  options: EngineMoveOptions,
  timeoutMs = options.movetimeMs + MOVE_SEARCH_GRACE_MS,
): Promise<string | null> {
  return new Promise<string | null>((resolve, reject) => {
    let settled = false
    let uci: string | null = null

    const settle = (error?: Error) => {
      if (settled) return
      settled = true
      transport.attachListener(null)
      if (error) {
        try {
          transport.sendCommand('stop')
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

    const timer = setTimeout(() => {
      settle(new Error(`Stockfish did not answer within ${timeoutMs}ms.`))
    }, timeoutMs)

    const settleAndClear = (error?: Error) => {
      clearTimeout(timer)
      settle(error)
    }

    transport.attachListener((line: string) => {
      if (!line.startsWith('bestmove')) return
      uci = line.trim().split(/\s+/)[1] ?? null
      settleAndClear()
    })

    try {
      transport.sendCommand('ucinewgame')
      transport.sendCommand('setoption name MultiPV value 1')
      // Set per search rather than once, because the same warm engine may serve
      // judging at full strength and a bot at a chosen strength, and whichever
      // ran last would otherwise decide what this one does.
      if (options.elo === null) {
        transport.sendCommand('setoption name UCI_LimitStrength value false')
      } else {
        transport.sendCommand('setoption name UCI_LimitStrength value true')
        transport.sendCommand(`setoption name UCI_Elo value ${Math.trunc(options.elo)}`)
      }
      transport.sendCommand(`position fen ${fen}`)
      transport.sendCommand(
        `go movetime ${Math.max(
          1,
          Math.trunc(options.movetimeMs)
        )} depth ${Math.max(1, Math.trunc(options.depth))}`
      )
    } catch (error: unknown) {
      settleAndClear(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

/**
 * Stockfish's `UCI_Elo` range.
 *
 * Below the floor the engine clamps and silently plays at 1320 whatever it is
 * told, so a rung under it would be a lie by a couple of hundred points. Above
 * the ceiling the limit has to be switched off instead, because there is nothing
 * to ask for: the engine is simply run at full strength.
 */
const ELO_FLOOR = 1320
const ELO_CEILING = 3190

/** The engine's own trade between depth and time, per band of the bot ladder. */
interface Band {
  /** Highest rung this band covers. */
  upTo: number
  depth: number
  movetimeMs: number
}

/**
 * Ordered from weakest rung to strongest.
 *
 * The bands partition the ladder's ratings: a rung is looked up, not interpolated.
 * Interpolation would look tidier and would hide the fact that the settings change
 * in steps because the trade between depth and time does.
 */
const BANDS: Band[] = [
  // Club strength. Fast enough that the rung is decided by play rather than by
  // whether the engine finished its search before the clock ran out.
  { upTo: 2500, depth: 7, movetimeMs: 120 },
  // Master strength. The first band where a deeper search changes what the
  // engine actually plays rather than just how sure it is of the same move.
  { upTo: 2900, depth: 9, movetimeMs: 260 },
  // Super grandmaster and above, still under the engine's own ceiling.
  { upTo: 3190, depth: 11, movetimeMs: 500 },
  // Past the ceiling. No strength limit and a deeper search, which is the only
  // thing left that separates one rung from the next.
  { upTo: 3400, depth: 12, movetimeMs: 800 },
  { upTo: Infinity, depth: 14, movetimeMs: 1200 },
]

/** The settings for a rung of the bot ladder. */
export function engineOptionsForRating(rating: number): EngineMoveOptions {
  const band = BANDS.find((entry) => rating <= entry.upTo) ?? BANDS[BANDS.length - 1]
  const withinEngineRange = rating >= ELO_FLOOR && rating <= ELO_CEILING
  return {
    elo: withinEngineRange ? rating : null,
    depth: band.depth,
    movetimeMs: band.movetimeMs,
  }
}
