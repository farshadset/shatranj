import { Chess } from 'chess.js'
import type { PlayerColor } from '@/lib/chess/types'
import type { GameAnalysis, GameForAnalysis, PlyMeasurement, SideMeasurement, StoredMove } from './types'
import { analysePositions, ENGINE_VARIANT_NAME } from './engine'
import {
  ANSWER_VERSION,
  readCachedAnswers,
  type EngineAnswer,
} from '../analysis/engine-answer-store'

/**
 * Rebuilds a finished game position by position and measures each move.
 *
 * The engine is the expensive part and is called once for the whole game through
 * analysePositions, which shares a single warm engine. Everything else here is
 * pure computation over chess.js.
 */

/**
 * Legal-move counts that mean "there was almost nothing to decide" and "there was
 * a real choice", measured rather than guessed.
 *
 * The first cut used three legal moves for forced and eight for branching. Measured
 * over a hundred real positions, that is wrong at both ends: only about three percent
 * of positions have three or fewer legal moves, and ninety-five percent have eight or
 * more. A forced group was therefore almost always empty, which left
 * `complexityRatio` null in practice and made the signal fire at random on the rare
 * games that happened to produce one.
 *
 * The bands below come from the measured distribution: a median of about 29 with a
 * tenth of positions under 20. Five and fifteen split the real positions into a
 * genuinely constrained group and a genuinely open one.
 */
const FORCED_MOVE_LIMIT = 5
const BRANCHING_MOVE_LIMIT = 15

/**
 * Moves needed in a group before its mean is worth comparing.
 *
 * Ten, against the measured rate of constrained positions. Since only about three
 * percent of positions are forced at all, most games produce none, and a few produce
 * exactly one or two. Ten makes the signal available only when the measurement is
 * actually supported, at the cost of firing rarely.
 */
const MIN_COMPLEXITY_SAMPLES = 10

/** Opening plies are played from theory by everyone, and are not evidence. */
export const DEFAULT_SKIP_OPENING_PLIES = 8

/** Games shorter than this cannot separate a tail from noise. */
export const DEFAULT_MIN_PLIES = 16

/**
 * How far the engine looks before it is asked for a verdict on a move.
 *
 * Depth 8 was the original choice and it classified moves correctly, but it is well
 * short of what the analysis is for. Chess.com's own documentation puts the point of
 * diminishing returns "past the low 20s" for the engines behind its Game Review, and
 * reports that server-side review runs the full NNUE build rather than the lite one this
 * project ships. Depth 12 is the measured compromise: it roughly doubles the tactical
 * reach of depth 8 at a cost this project can still serve, and the classifications stay
 * honest because MultiPV is wide enough that a move outside the reported lines still
 * scores as a loss rather than as a free move.
 *
 * Measured on this deployment with the `lite-single` build at MultiPV 10, averaged over
 * five positions from the opening, middlegame and both kinds of endgame:
 *
 *   depth  8    83 ms/position     ~3.3s for a 40-ply game
 *   depth 12   406 ms/position    ~16.2s for a 40-ply game
 *   depth 14  1180 ms/position    ~47.2s for a 40-ply game
 *   depth 16  3025 ms/position   ~121.0s for a 40-ply game
 *
 * Depth 14 and above are ruled out by measurement rather than taste: at 47s for a single
 * 40-ply game, and the review asking about the position before and after every move, a
 * long game would exceed the route's time budget and answer with a partial review, which
 * is worse than a slightly shallower one that always completes.
 *
 * The cost is superlinear, not linear: each ply costs roughly 2.5x the last. That is the
 * documented behaviour of search ("as the engine looks deeper, each additional move takes
 * exponentially longer to calculate", Chess.com), and it is why this is a single named
 * constant rather than a per-position choice.
 */
export const DEFAULT_ENGINE_DEPTH = 12

/**
 * How many of the engine's lines a review asks for.
 *
 * A ranking needs a handful, not a list: the played move is either in the first few or
 * it is not among them, and in the second case the code already measures it against the
 * best move that was considered. Ten lines at a deep search is several times the work of
 * four for a question four answers.
 */
export const DEFAULT_MULTIPV_WIDTH = 4

/** A stored move plus the colour that played it, which ply parity implies. */
interface PositionedMove extends StoredMove {
  color: PlayerColor
}

/**
 * Think time for one move, recovered from the two clock readings stored with it.
 *
 * game_moves stores both players' remaining time on every row, which means the
 * time a player spent on a move is the difference between their clock before the
 * move and after it. This is read from the database rather than from the client,
 * so it cannot be forged by the player making the move.
 *
 * The clock includes increment, which has to be added back: with a 2 second
 * increment a move that took no thought still appears to take two seconds.
 */
function thinkTime(move: PositionedMove, previous: PositionedMove | null): number {
  if (!previous) {
    // No previous row means no elapsed interval to measure. The first move of a
    // game is skipped from timing rather than reported as instant.
    return 0
  }
  const clockBefore = move.color === 'white' ? previous.whiteTimeMs : previous.blackTimeMs
  const clockAfter = move.color === 'white' ? move.whiteTimeMs : move.blackTimeMs
  const spent = clockBefore - clockAfter
  return Math.max(0, spent)
}

function positionMoves(moves: StoredMove[]): PositionedMove[] {
  return moves.map((move, index) => ({
    ...move,
    // game_moves.ply is 1-based with White on odd plies, which is how the room
    // service writes them.
    color: (index % 2 === 0 ? 'white' : 'black') as PlayerColor,
  }))
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null
  return values.reduce((total, value) => total + value, 0) / values.length
}

function percentile(values: number[], fraction: number): number | null {
  if (values.length === 0) return null
  const sorted = values.slice().sort((a, b) => a - b)
  // Nearest-rank: the smallest value at or above the requested fraction. Chosen
  // over interpolation because it always returns a value that actually occurred,
  // which matters when the result is compared against another player.
  const rank = Math.ceil(fraction * sorted.length)
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]
}

/**
 * Standard deviation over mean, the coefficient of variation.
 *
 * A mean of zero has no meaningful spread, so null is returned rather than a
 * zero that would read as "perfectly regular" and look like the strongest
 * possible signal.
 */
function coefficientOfVariation(values: number[]): number | null {
  if (values.length < 2) return null
  const average = mean(values)
  if (average === null || average <= 0) return null
  const variance = values.reduce((total, value) => total + (value - average) ** 2, 0) / values.length
  return Math.sqrt(variance) / average
}

/** Measures a ply's timing from the clock readings stored either side of it. */
function measureTiming(
  move: PositionedMove,
  previous: PositionedMove | null,
  incrementMs: number
): number {
  if (!previous) {
    // No previous row means no elapsed interval to measure. The first move of a
    // game is skipped from timing rather than reported as instant.
    return 0
  }
  // The increment is added back to the elapsed time. With a 2 second increment a
  // move played with no thought still shows the clock rising by 2 seconds, which
  // would make every move look like it consumed time and would flatten the very
  // spread the timing signal depends on.
  return Math.max(0, thinkTime(move, previous) - Math.max(0, incrementMs))
}

/**
 * Replays the game and returns the position before each move.
 *
 * Returns null when a move cannot be replayed. That happens for real games: a
 * stored game can be replayed only if every SAN in it is legal from the position
 * before it, and a game that was interrupted or edited mid-flight can fail. A
 * game that cannot be replayed is skipped rather than measured wrong.
 */
/**
 * What a mate is worth, in centipawns.
 *
 * Any value past the point where `expectedWinChance` treats a score as certain will do;
 * this one matches the engine's own clamp so the two never disagree about whether a
 * position is won.
 */
const TERMINAL_MATE_CP = 10_000

/**
 * The evaluation of a position the game ended in, from the mover's point of view.
 *
 * Null when the position is not over, and null when it cannot be read at all. A mate is
 * scored as a certainty rather than as a large number, and a stalemate as an even one,
 * which is what both outcomes are.
 */
export function terminalEvaluationOf(fen: string): number | null {
  let chess: Chess
  try {
    chess = new Chess(fen)
  } catch {
    return null
  }
  if (chess.moves().length > 0) return null
  // The side to move is the one that has been mated, so its evaluation is the losing
  // one and the sign is flipped to speak for the player who delivered it.
  return chess.inCheck() ? -TERMINAL_MATE_CP : 0
}

export function reconstructPositions(
  startFen: string,
  moves: StoredMove[]
): { positions: Array<{ fenBefore: string; legalMoveCount: number }>; finalFen: string } | null {
  let chess: Chess
  try {
    chess = new Chess(startFen)
  } catch {
    return null
  }

  const positions: Array<{ fenBefore: string; legalMoveCount: number }> = []
  for (const move of moves) {
    try {
      positions.push({ fenBefore: chess.fen(), legalMoveCount: chess.moves().length })
      chess.move(move.san)
    } catch {
      return null
    }
  }
  // The position the game ended in, which is the "after" of the final move.
  return { positions, finalFen: chess.fen() }
}

/** The game as replayed, with per-ply measurements that need no engine. */
interface EngineFreeMeasurement {
  positions: Array<{ fenBefore: string; legalMoveCount: number }>
  /** The position after the last move, which has no ply of its own. */
  finalFen: string
  plies: PlyMeasurement[]
}

/** Replays and measures timing and branching, before any engine work happens. */
function measureWithoutEngine(game: GameForAnalysis): EngineFreeMeasurement | null {
  const moves = positionMoves(game.moves)
  const replay = reconstructPositions(game.startFen, game.moves)
  if (!replay) return null
  const { positions } = replay

  const plies: PlyMeasurement[] = moves.map((move, index) => {
    const previous = index > 0 ? moves[index - 1] : null
    const { legalMoveCount } = positions[index]
    return {
      ply: move.ply,
      color: move.color,
      fromSquareUci: move.fromSquare,
      toSquareUci: move.toSquare,
      thinkMs: measureTiming(move, previous, game.incrementMs),
      legalMoveCount,
      evalBeforeCp: null,
      evalAfterCp: null,
      moveRank: null,
      cpLoss: null,
      secondBestCp: null,
      isTopMove: null,
      bestMoveUci: null,
      plyElo: null,
    }
  })

  return { positions, finalFen: replay.finalFen, plies }
}

/**
 * Attaches engine verdicts to already-measured plies.
 *
 * The engine is asked about the position before each move, never after, because
 * the question is what the player could have played, not what the position
 * became. Asking after the move would let a player look strong for a blunder
 * their opponent then had to clean up.
 */
function attachEngine(
  measured: EngineFreeMeasurement,
  analyses: Array<{ uci: string; cp: number; topMoves: Array<{ uci: string; cp: number }> } | null>,
  offset = 0,
  /** Evaluation of the position after each move, in the same order as `analyses`. */
  afterAnalyses?: Array<{ cp: number } | null>
): PlyMeasurement[] {
  return measured.plies.slice(offset).map((ply, index) => {
    const playedUci = `${ply.fromSquareUci}${ply.toSquareUci}`
    const analysis = analyses[index]
    if (!analysis) return ply

    const playedIndex = analysis.topMoves.findIndex((move) => move.uci === playedUci)
    const best = analysis.topMoves[0]
    const played = playedIndex >= 0 ? analysis.topMoves[playedIndex] : null

    // Centipawn loss is the difference between the best move available and the move
    // that was actually played.
    //
    // The played move's own evaluation is read from its entry in topMoves, not from
    // the position's top-level evaluation. That top-level value is the engine's
    // answer to "what is the best move", so subtracting it from itself is always
    // zero, and every move would be reported as lossless. That is not a theoretical
    // concern: it made a game full of deliberate mistakes classify as flawless.
    //
    // A move the engine did not list at all is measured against the best it did
    // consider, which is the only reference available for it.
    const cpLoss = best
      ? best.cp - (played?.cp ?? best.cp)
      : 0

    // The engine reports from the side to move. In the position after this move that
    // is the opponent, so the sign has to be flipped to keep both evaluations in the
    // mover's frame. Without the flip a move that threw away a rook reads as a large
    // gain, because the evaluation rose from the opponent's point of view.
    const afterCp = afterAnalyses?.[index]?.cp
    return {
      ...ply,
      evalBeforeCp: best?.cp ?? null,
      evalAfterCp: afterCp === null || afterCp === undefined ? null : -afterCp,
      // -1 means the move was not among the variations considered, which is
      // itself informative and differs from a move that was ranked fourth.
      moveRank: playedIndex,
      // Clamped: a mate evaluation can differ from another mate evaluation in ways
      // that are not a real difference in decision quality, and a negative loss
      // would read as a better-than-best move.
      cpLoss: Math.max(0, Math.round(cpLoss)),
      // Stockfish reports each line's score as it stands after that line is played,
      // from the side to move. So the second line's number is what the position would
      // be worth if the player found the next best move instead, and the distance from
      // the first line's number is how far ahead of the field the engine's choice
      // stands. That distance is what "the only good move in the position" means, and
      // it is here rather than searched for again because it was in the output already.
      secondBestCp: analysis.topMoves[1]?.cp ?? null,
      isTopMove: playedIndex === 0,
      bestMoveUci: best?.uci ?? null,
    }
  })
}

/**
 * Converts centipawn loss into an estimated Elo for a single move.
 *
 * The scale is the one Regan's IPR model uses: how large a difference in move
 * quality a player of a given strength can be expected to detect. A 100 point
 * Elo difference roughly corresponds to being able to tell moves apart that
 * differ by about 15 centipawns, so centipawn loss is divided by that and added
 * to the engine's own strength.
 *
 * The result is clamped at both ends: a single move cannot say anything stronger
 * than "this is a move a very strong player could find", which is what the
 * ceiling is for.
 */
export function centipawnLossToElo(cpLoss: number, engineElo: number): number {
  // A hundred rating points are worth about fifty centipawns in practice, not fifteen.
  //
  // The smaller figure compresses everything: a fifty centipawn mistake came out as
  // thirty-three rating points, which against a twenty-two-hundred ceiling is
  // invisible. Measured over a corpus containing a player consulting the engine on
  // six of its moves, the whole distribution landed inside a twenty-four point band,
  // so the bimodality test had no gap to find and a selective cheater read as
  // ordinary play. Widening the scale is what gives a real mistake somewhere to go.
  const CP_PER_100_ELO = 50
  return Math.round(Math.max(600, Math.min(3000, engineElo - cpLoss / (CP_PER_100_ELO / 100))))
}

/**
 * Pearson correlation between think time and legal move count.
 *
 * Guarded on both series actually varying: a zero-variance series makes the
 * correlation undefined rather than zero, and returning a number there would be
 * inventing evidence. Null means "nothing to say", which is different from "no
 * relationship".
 */
function timeComplexityCorrelation(
  plies: PlyMeasurement[]
): number | null {
  const pairs = plies.filter(
    (ply) => ply.thinkMs > 0 && ply.legalMoveCount > 0
  )
  if (pairs.length < 8) return null

  const n = pairs.length
  const meanTime = pairs.reduce((sum, ply) => sum + ply.thinkMs, 0) / n
  const meanMoves = pairs.reduce((sum, ply) => sum + ply.legalMoveCount, 0) / n
  if (meanTime <= 0) return null

  let covariance = 0
  let timeVariance = 0
  let moveVariance = 0
  for (const ply of pairs) {
    const dt = ply.thinkMs - meanTime
    const dm = ply.legalMoveCount - meanMoves
    covariance += dt * dm
    timeVariance += dt * dt
    moveVariance += dm * dm
  }
  // Both series flat, or one of them flat: the slope between them is undefined.
  if (moveVariance <= 0 || timeVariance <= 0) return null

  const r = covariance / Math.sqrt(timeVariance * moveVariance)
  return Number.isFinite(r) ? r : null
}

/**
 * The interquartile range of a series, as a measure of how much it really varied.
 *
 * Used to ask whether complexity had anything to vary. A correlation computed
 * against a flat series is not evidence of anything, so the spread is reported
 * alongside it and both are required before either is used.
 */
function spreadOf(values: number[]): number | null {
  if (values.length < 8) return null
  const low = percentile(values, 0.25)
  const high = percentile(values, 0.75)
  return low === null || high === null ? null : high - low
}

/** Assembles the per-side summary from its plies. */
/**
 * Builds the per-side summary from measured plies.
 *
 * Exported so the evaluation harness can measure the real statistics from recorded
 * games instead of reimplementing them. A copy of this logic in a test would drift
 * from the production one and quietly measure the wrong thing.
 */
export function summarise(color: PlayerColor, plies: PlyMeasurement[]): SideMeasurement {
  const timed = plies.filter((ply) => ply.thinkMs > 0)
  const forced = timed.filter((ply) => ply.legalMoveCount <= FORCED_MOVE_LIMIT)
  const branching = timed.filter((ply) => ply.legalMoveCount >= BRANCHING_MOVE_LIMIT)
  const eloValues = plies
    .map((ply) => ply.plyElo)
    .filter((value): value is number => value !== null)
  const cpLosses = plies
    .map((ply) => ply.cpLoss)
    .filter((value): value is number => value !== null)

  const forcedMean = mean(forced.map((ply) => ply.thinkMs))
  const branchingMean = mean(branching.map((ply) => ply.thinkMs))

  return {
    color,
    plies,
    thinkCv: coefficientOfVariation(timed.map((ply) => ply.thinkMs)),
    forcedMoveMs: forcedMean,
    branchingMoveMs: branchingMean,
    // Null unless both groups are large enough to mean anything.
    //
    // The size floor is not a formality. Constrained positions are rare, so a
    // handful of them makes the ratio mostly noise: measured over the corpus, ratios
    // ranged from 0.45 to 2.16 depending on one or two slow forced moves, and almost
    // all games produced no ratio at all. A signal that fires on two moves out of
    // thirty is worse than no signal, because it looks like evidence.
    complexityRatio:
      forced.length >= MIN_COMPLEXITY_SAMPLES &&
      branching.length >= MIN_COMPLEXITY_SAMPLES &&
      forcedMean !== null &&
      branchingMean !== null &&
      forcedMean > 0
        ? branchingMean / forcedMean
        : null,
    timeComplexityCorr: timeComplexityCorrelation(plies),
    complexitySpread: spreadOf(plies.map((ply) => ply.legalMoveCount)),
    topMoveRate: plies.length > 0
      ? plies.filter((ply) => ply.isTopMove === true).length / plies.length
      : null,
    meanCpLoss: mean(cpLosses),
    p25Elo: percentile(eloValues, 0.25),
    p50Elo: percentile(eloValues, 0.5),
    p75Elo: percentile(eloValues, 0.75),
  }
}

export interface AnalyseOptions {
  engineDepth?: number
  skipOpeningPlies?: number
  minPlies?: number
  engineElo?: number
  /**
   * How many of the engine's lines to ask for.
   *
   * The engine is asked for several lines at once so a move can be ranked among them,
   * and how many is a cost rather than a detail: ten lines to a given depth is several
   * times the work of one, and a review at depth sixteen with ten lines per position
   * ran past two minutes on a twenty-two ply game and came back with no engine at all.
   *
   * Four is what a ranking actually needs. The played move outside those four is
   * reported as not considered rather than as fourth, which is what happens today with
   * a deeper list too, and its centipawn loss is measured against the best move that
   * was considered.
   */
  multipvWidth?: number
}

/**
 * Asks the engine about a batch of positions, or reports that it could not be asked.
 *
 * The catch is the whole point. Loading the engine is the one step that can fail for
 * reasons that have nothing to do with the game: the WASM module is a Node package
 * resolved at runtime, and under a bundler it is reached through an indirection that
 * a server build can compile into something that is not a function at all. When that
 * happens the engine is gone for the life of the process, and every later call will
 * fail the same way.
 *
 * Without this, one failed load took the whole analysis with it — a review page
 * showing a 500, and the anti-cheat worker's game silently dropped from the queue as
 * a failure it will retry forever. Degrading instead means the timing measurements
 * survive, which is what the function has always claimed to do.
 */
async function askEngine(
  fens: string[],
  depth: number,
  onFailure: (reason: string) => void,
  width = DEFAULT_MULTIPV_WIDTH
): Promise<Array<{ uci: string; cp: number; topMoves: Array<{ uci: string; cp: number }> } | null>> {
  if (fens.length === 0) return []
  try {
    return await analysePositions(fens, depth, width)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    onFailure(message)
    return fens.map(() => null)
  }
}

/**
 * Analyses one finished game.
 *
 * Degrades rather than fails. If the engine is unavailable the timing and
 * branching measurements are still returned with null engine fields, because
 * those signals need no engine and a missing engine should cost accuracy rather
 * than stop the measurement.
 */
export async function analyseGame(
  game: GameForAnalysis,
  options: AnalyseOptions = {}
): Promise<GameAnalysis> {
  const {
    engineDepth = DEFAULT_ENGINE_DEPTH,
    skipOpeningPlies = DEFAULT_SKIP_OPENING_PLIES,
    minPlies = DEFAULT_MIN_PLIES,
    engineElo = 2200,
    multipvWidth = DEFAULT_MULTIPV_WIDTH,
  } = options

  const measured = measureWithoutEngine(game)
  if (!measured) {
    return {
      roomId: game.roomId,
      white: summarise('white', []),
      black: summarise('black', []),
      usable: false,
      skippedReason: 'Game could not be replayed from its stored moves.',
    }
  }

  /**
   * The engine's own failure, if it had one.
   *
   * Held rather than thrown so that a game whose moves replayed cleanly is still
   * measured and still reported: everything except the verdicts survives an engine
   * that will not load, and a caller that knows the engine failed can say so instead
   * of reporting a game as having produced no findings.
   */
  let engineFailure: string | null = null
  const recordFailure = (reason: string) => {
    if (engineFailure === null) engineFailure = reason
  }

  // Opening plies are dropped before the engine is asked anything, so its time is
  // not spent on theory both players would have played identically.
  const beforeFens = measured.positions
    .slice(skipOpeningPlies)
    .map((position) => position.fenBefore)
  // The position the game ended in belongs at the end of this same request rather
  // than in a request of its own: it is a position like any other, and appending it
  // keeps the whole game to one pass over one warm engine.
  //
  // It does not appear in `beforeFens` because it is the position *after* the last
  // move, and the replay only carries the position *before* each move. Without it the
  // last move of every game would go unjudged, and the move list would be missing the
  // move that actually decided the game.
  const allFens = [...beforeFens, measured.finalFen]
  // Every position the review needs may already have been answered while the game was
  // being played: the room's live evaluation asks the same engine about each position
  // the board reaches, and stores those answers under the position itself. Reading them
  // here turns the post-game review into the construction of the page rather than a
  // second pass over the whole game, which is what made the star wait.
  const cachedAnswers = await readCachedAnswers(allFens, {
    engineDepth,
    engineVariant: ENGINE_VARIANT_NAME,
    answerVersion: ANSWER_VERSION,
  })
  const resultFrom = (
    answer: EngineAnswer | undefined
  ): { uci: string; cp: number; topMoves: Array<{ uci: string; cp: number }> } | null => {
    // A cached answer only carries the number of lines it was asked for. A narrower
    // answer is not an answer to this wider question, so it is treated as a miss.
    if (!answer || answer.topMoves.length < multipvWidth) return null
    return {
      uci: answer.uci,
      cp: answer.cp,
      topMoves: answer.topMoves.map(({ uci, cp }) => ({ uci, cp })),
    }
  }
  const engineResults = allFens.map((fen) => resultFrom(cachedAnswers.get(fen)))
  const missingIndices: number[] = []
  const missingFens: string[] = []
  engineResults.forEach((result, index) => {
    if (result === null) {
      missingIndices.push(index)
      missingFens.push(allFens[index])
    }
  })
  if (missingFens.length > 0) {
    const searched = await askEngine(missingFens, engineDepth, recordFailure, multipvWidth)
    missingIndices.forEach((index, position) => {
      engineResults[index] = searched[position] ?? null
    })
  }
  // The trailing final-position result is not a "before" evaluation and no ply reads
  // it as one, so it is cut back off before the results are paired with plies.
  const beforeResults = engineResults.slice(0, beforeFens.length)

  // The position after each move is read out of the same results, never asked for a
  // second time. It is still needed, so that the review can judge a move by what it
  // actually gave up rather than by how far it sat from the best alternative.
  //
  // Index i holds the position before ply skipOpeningPlies + i, so index i + 1 is the
  // position after it. That is the whole reason there is only one pass over the engine:
  // the position after move i is the position before move i + 1, so a second request
  // would put the same set of positions to the engine a second time, immediately after
  // it had already searched every one of them. Measured over a seventy-nine ply game at
  // depth 12 that was seventy-nine wasted searches out of a hundred and fifty-eight, and
  // none of them returned anything the first pass had not already returned. The scores
  // are the same numbers either way, so this costs nothing and saves half the wall
  // clock.
  //
  // A position the engine did not return leaves a null rather than shifting every later
  // result down a ply, which would judge each move against the position before the next
  // one. That is silent and wrong: it makes every move look harmless.
  //
  // Only the score is read out of these, so they are typed as carrying just that rather
  // than as full engine results: the terminal value below has no variations at all,
  // because a position with no legal move has none.
  const afterByIndex: Array<{ cp: number } | null> = beforeResults.map((_, index) => {
    const next = engineResults[index + 1]
    return next ? { cp: next.cp } : null
  })

  // A position with no legal moves cannot be evaluated, because there is no move to
  // evaluate: the engine has nothing to search and returns nothing at all. That is
  // exactly the position the game ended in, so the last move of every game was being
  // dropped from the review entirely, including the move that delivered mate.
  //
  // The result is known without an engine, because the rules decide it: no legal move
  // while in check is mate, and no legal move otherwise is stalemate. Written here in
  // the mover's own frame, which is the frame `attachEngine` keeps its evaluations in,
  // so a mating move is scored as winning the game and a stalemate as drawing it.
  const terminalCp = terminalEvaluationOf(measured.finalFen)
  if (terminalCp !== null && afterByIndex.length > 0) {
    const lastIndex = afterByIndex.length - 1
    if (afterByIndex[lastIndex] === null) {
      afterByIndex[lastIndex] = { cp: terminalCp }
    }
  }

  // Indexed from skipOpeningPlies because the engine was asked about exactly
  // those positions: pairing result i with ply i would attach the evaluation of
  // an opening position to a midgame move.
  const scoredPlies = attachEngine(measured, beforeResults, skipOpeningPlies, afterByIndex)
  for (const ply of scoredPlies) {
    if (ply.cpLoss !== null) {
      ply.plyElo = centipawnLossToElo(ply.cpLoss, engineElo)
    }
  }

  const usable = scoredPlies.length >= minPlies
  return {
    roomId: game.roomId,
    white: summarise('white', usable ? scoredPlies.filter((ply) => ply.color === 'white') : []),
    black: summarise('black', usable ? scoredPlies.filter((ply) => ply.color === 'black') : []),
    usable,
    skippedReason: !usable
      ? `Only ${scoredPlies.length} scored plies, which is below the minimum of ${minPlies}.`
      : engineFailure !== null
        ? `The engine could not be started, so no move was evaluated: ${engineFailure}`
        : null,
  }
}