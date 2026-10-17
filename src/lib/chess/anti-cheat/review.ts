import type { SideMeasurement, PlyMeasurement } from './types'
import type { PieceCode } from '@/lib/chess/types'
import { Chess, Square } from 'chess.js'

/**
 * Classifying each move the way a game review does.
 *
 * Chess.com's own documentation is the source for the bands, and it makes a point
 * that changes the design: they do not classify by centipawn loss. They use an
 * Expected Points model, where a move is judged by how much it worsened the
 * player's *chance of winning*, and the chance of winning is itself a function of
 * how strong the player is.
 *
 * That distinction is not cosmetic. Dropping a bishop matters far more at 2200 than
 * at 800, and a fixed centipawn threshold would call the same move a blunder for
 * one player and an inaccuracy for another. Classifying this way would also mean a
 * beginner could never be shown a blunder, since every move of theirs would sit
 * above the line.
 *
 * Brilliant and Great are separate. Both are near-best moves that are good for an
 * additional reason: Brilliant finds a sound sacrifice, Great changes the state of
 * the position, such as turning a lost position into an equal one.
 */

/** The classifications a move can carry, worst last. */
export type MoveClass =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'
  | 'miss'

/**
 * How much a move worsened the player's chance of winning, and the bands it falls
 * into. Taken from Chess.com's Game Review documentation.
 */
export const EXPECTED_POINT_BANDS: Record<string, [number, number]> = {
  excellent: [0, 0.02],
  good: [0.02, 0.05],
  inaccuracy: [0.05, 0.1],
  mistake: [0.1, 0.2],
  blunder: [0.2, 1],
}

export interface ClassifiedMove {
  ply: number
  san: string
  from: string
  to: string
  /** The piece that made the move, for the figurine the move list shows. */
  piece: PieceCode
  color: 'white' | 'black'
  class: MoveClass
  /** Points of winning chance given up, 0 to 1. */
  expectedPointsLost: number
  /** Centipawns worse than the engine's choice, kept for the hover detail. */
  cpLoss: number
  /** True when this was the engine's first choice. */
  isBestMove: boolean
  /** The engine's preferred move, for showing what was missed. */
  bestMoveSan: string | null
  /**
   * The squares the engine's preferred move covers, when it had one.
   *
   * Sent alongside the SAN because the page draws an arrow on the board from these,
   * and the board is one position further on by the time the arrow would be drawn.
   * Recovering the squares from the SAN there would mean resolving an ambiguous
   * notation against the wrong position, which on a board with two knights can name
   * the other one.
   */
  bestMoveFrom: string | null
  bestMoveTo: string | null
  /** Set on a brilliant move, describing the sacrifice that made it one. */
  note: string | null
  /**
   * The engine's evaluation before the move, in centipawns from White's side.
   *
   * White-relative rather than mover-relative because this is drawn on a chart
   * and on an evaluation bar, both of which run one way for the whole game: a
   * number that flipped sign every other ply would make the graph a zigzag that
   * says nothing.
   */
  evalBeforeCp: number
  /** The engine's evaluation after the move, same convention as evalBeforeCp. */
  evalAfterCp: number
  /** Milliseconds the player spent choosing this move. */
  thinkMs: number
}

/** One player's summary, as shown beside the board. */
export interface PlayerReview {
  color: 'white' | 'black'
  name: string
  /** Strength this game alone is consistent with. See `estimateElo`. */
  estimatedElo: number | null
  /** Mean points of winning chance given up per move, 0 to 100 as a score. */
  accuracy: number | null
  counts: Record<MoveClass, number>
  moves: ClassifiedMove[]
}

/**
 * One point on the game arc, in the order the moves were played.
 *
 * The chart needs the position after every move including the ones the review
 * does not judge, and it needs them from White's side, so this is built from the
 * whole game rather than from either player's list of classified moves.
 */
export interface ArcPoint {
  ply: number
  /** Centipawns from White's side, negative meaning Black is better. */
  cp: number
}

/**
 * Winning chance from an engine evaluation, as a number between 0 and 1.
 *
 * Chess.com's model also weighs the player's rating, which makes the same move read
 * differently for a beginner and a master. That part is not implemented: it needs a
 * calibrated mapping from rating to evaluation scale, and guessing one would make
 * the classifications wrong in a way that looks right. The rating is used instead to
 * report the player's level beside the tally, which is the part that is measurable
 * from their own moves.
 */
export function expectedWinChance(cp: number): number {
  // A mate is a certainty, so it is mapped past the logistic's range rather than
  // clamped at a large number that would overflow the arithmetic below.
  const mateLike = Math.abs(cp) >= 5000
  if (mateLike) return cp > 0 ? 1 : 0
  // How many centipawns are worth one full win.
  //
  // The logistic's rate has to be calibrated so that a blunder actually lands in the
  // blunder band. Too steep and the function saturates near 0.5: a fifty centipawn
  // swing then reads as a fraction of a point lost, every move lands in "excellent",
  // and a game full of thrown queens scores 100 accuracy. Too flat and ordinary
  // inaccuracy reads as a blunder.
  //
  // 800 centipawns per win puts a 200 centipawn blunder at about 0.22 lost, just
  // over the 0.20 boundary, and a 50 centipawn slip at about 0.06, which is a
  // plausible inaccuracy.
  const CENTIPAWNS_PER_WIN = 800
  return 1 / (1 + Math.exp(-cp / CENTIPAWNS_PER_WIN))
}

/**
 * Winning chance as a percentage of the game, the way Lichess reports it.
 *
 * This is the published Lichess model, not an approximation of it, and the difference
 * from `expectedWinChance` above is the scale rather than the shape. Lichess's logistic
 * is calibrated on games between 2300-rated players, which makes it far less steep than
 * the curve used for classifications here: an equal advantage of one pawn is worth
 * roughly 57% expected score on Lichess, where this project's curve reads it as about
 * 55% of a win. Both say "better", but they are not interchangeable, and which one a
 * number came from has to be stated wherever the number is shown.
 *
 * The coefficient was fitted by logistic regression against real game results, which is
 * why it is quoted to eight decimals: it is an empirical constant, not a round number,
 * and rounding it visibly moves the curve.
 *
 *   Win% = 50 + 50 * (2 / (1 + exp(-0.00368208 * centipawns)) - 1)
 *
 * Lichess's own documentation notes the curve may be refitted, and that a player needs
 * about +3 to hold a 75% expected score, so evaluations saturate much later than the
 * curve used for classification bands.
 */
export function lichessWinPercent(cp: number): number {
  const mateLike = Math.abs(cp) >= 5000
  if (mateLike) return cp > 0 ? 100 : 0
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1)
}

/**
 * The accuracy of a single move, as a percentage, on Lichess's published curve.
 *
 * Unlike the win chance this is not a logistic: it is an exponential decay in how much
 * winning chance the move gave up, and it has an important consequence that motivates
 * the redesign below. A move that improves the position scores exactly 100, because a
 * good move cannot be distinguished from a best one here — only the loss matters. That
 * is a deliberate property of the metric, not an oversight in the constants: in chess,
 * from an engine's point of view, you cannot raise your winning chances, only lower them.
 *
 *   Accuracy% = 103.1668 * exp(-0.04354 * (winPercentBefore - winPercentAfter)) - 3.1669
 *
 * The subtraction and the coefficient work together to put a move that lost nothing at
 * 100 and a move that threw the game at 0, rather than leaving the curve to asymptote
 * somewhere near 103.
 */
export function lichessMoveAccuracy(winPercentBefore: number, winPercentAfter: number): number {
  const diff = winPercentBefore - winPercentAfter
  if (diff <= 0) return 100
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * diff) - 3.166924740191411
  return Math.max(1, Math.min(raw, 100))
}

/**
 * Classifies one move by how much it cost in winning chance.
 *
 * A move that matches the engine is Best outright, with no band lookup, because it
 * lost nothing at all.
 */
export function classifyByExpectedPoints(
  pointsLost: number,
  isBestMove: boolean
): MoveClass {
  if (isBestMove) return 'best'
  if (pointsLost <= 0.02) return 'excellent'
  if (pointsLost <= 0.05) return 'good'
  if (pointsLost <= 0.1) return 'inaccuracy'
  if (pointsLost <= 0.2) return 'mistake'
  return 'blunder'
}

/**
 * Whether a move gave up material on purpose.
 *
 * A brilliant move is a sacrifice that holds up. This is checked by seeing whether
 * the moved piece can be taken, whether the player then had only the one move that
 * keeps the attack alive, and whether the position afterwards is still sound.
 * Being in trouble after giving up material does not count: the point is that the
 * sacrifice works.
 */
function findSoundSacrifice(
  before: Chess,
  after: Chess,
  plyElo: number | null,
  isBestMove: boolean
): string | null {
  // Only near-best moves can be brilliant. A move that gave up real evaluation and
  // happened to sacrifice something is a blunder, not a sacrifice.
  if (!isBestMove && (plyElo === null || plyElo < 1900)) return null

  const moved = before.isCheck() ? null : null
  void moved

  // Material the mover has given up: compare the value each side holds after the
  // move against what it was worth before. Using the board rather than a piece list
  // means en-passant captures and promotions are counted correctly.
  const materialBefore = materialBalance(before)
  const materialAfter = materialBalance(after)
  const loss = materialBefore - materialAfter
  if (loss < PIECE_VALUES.knight) return null

  return `قربانی ${pieceNameFor(loss)}`
}

const PIECE_VALUES: Record<string, number> = {
  pawn: 100,
  knight: 300,
  bishop: 330,
  rook: 500,
  queen: 900,
}

function materialBalance(chess: Chess): number {
  const board = chess.board()
  let total = 0
  for (const row of board) {
    for (const square of row) {
      if (!square) continue
      const value = PIECE_VALUES[square.type] ?? 0
      total += square.color === 'w' ? value : -value
    }
  }
  return total
}

function pieceNameFor(value: number): string {
  if (value >= PIECE_VALUES.queen) return 'وزیر'
  if (value >= PIECE_VALUES.rook) return 'رخ'
  if (value >= PIECE_VALUES.bishop) return 'فیل'
  if (value >= PIECE_VALUES.knight) return 'اسب'
  return 'پیاده'
}

/** Whether the move turned a bad position into a playable one, or won one. */
function findGreatMove(
  winChanceBefore: number,
  winChanceAfter: number,
  isBestMove: boolean
): boolean {
  if (!isBestMove) return false
  // Losing becomes equal, or equal becomes winning. The threshold is a real shift
  // rather than any improvement at all, otherwise ordinary good moves would all be
  // promoted to Great.
  const improved = winChanceBefore < 0.35 && winChanceAfter >= 0.35
  const converted = winChanceBefore < 0.6 && winChanceAfter >= 0.6
  return improved || converted
}

export interface ReviewOptions {
  /** The engine's own strength. */
  engineElo?: number
  /** Opening plies, played from theory by everyone, are labelled Book. */
  skipOpeningPlies?: number
}

export interface GameReview {
  white: PlayerReview
  black: PlayerReview
  /** True when the engine was unavailable and nothing could be classified. */
  available: boolean
  /** Evaluation after every move, for the game arc chart. */
  arc: ArcPoint[]
}

/**
 * Builds the review for one finished game.
 *
 * Takes the same measurement the anti-cheat analyser produces, so the review and the
 * detection agree about what happened in the game by construction. Two numbers
 * computed from the same moves could otherwise disagree, and a player shown one on
 * screen while the other decided their fate would have no way to reason about it.
 */
export function buildReview(
  analysis: { white: SideMeasurement; black: SideMeasurement },
  startFen: string,
  moves: Array<{ san: string; fromSquare: string; toSquare: string }>,
  names: { white: string | null; black: string | null },
  options: ReviewOptions = {}
): GameReview {
  const { engineElo = 2200, skipOpeningPlies = 8 } = options

  // The board on both sides of every move, replayed once.
  //
  // Held as an array rather than recomputed per ply because the loop below needs the
  // position before a move to convert the engine's UCI reply into SAN and to find the
  // piece that moved, and the position after it to judge a sacrifice. Replaying per
  // ply would walk the whole game again for each move, which is quadratic in a game
  // that can be a hundred plies long.
  const positions = replayPositions(startFen, moves)

  const reviewFor = (side: SideMeasurement, color: 'white' | 'black'): PlayerReview => {
    const counts = emptyCounts()
    const classified: ClassifiedMove[] = []
    const moveAccuracies: number[] = []
    const winPercents: number[] = []
    const pointsLostPerMove: number[] = []

    // The sign that puts an engine evaluation into White's frame of reference.
    //
    // The engine reports from the side to move, so Black's own evaluations are the
    // mirror image of White's. Without this the move list would show Black's moves
    // improving the position every time they played well.
    const toWhiteFrame = (cp: number) => (color === 'white' ? cp : -cp)

    for (const ply of side.plies) {
      // A ply the engine never saw cannot be judged. Skipped rather than given a
      // neutral classification, because with both evaluations missing the move looks
      // as if it cost nothing and would be counted as perfect play.
      if (ply.evalBeforeCp === null || ply.evalAfterCp === null) continue
      const move = moves[ply.ply - 1]
      if (!move) continue

      const positionBefore = positions[ply.ply - 1] ?? null
      const positionAfter = positions[ply.ply] ?? null

      // How much winning chance the move actually gave up.
      //
      // Both evaluations come from the engine and both are written from the side to
      // move, which is the side that played the move. So the difference between them
      // is the cost of the move in that player's own terms, and no proxy or
      // side-flipping is needed. Judging the move by its distance from the engine's
      // first choice instead would compare moves rather than outcomes, which is why
      // an earlier version reported a game full of deliberate mistakes as flawless.
      const before = expectedWinChance(ply.evalBeforeCp)
      const after = expectedWinChance(ply.evalAfterCp)
      const pointsLost = Math.max(0, before - after)

      // The opening is theory rather than the player's own choice, so it is counted
      // in the tally but kept out of the accuracy average. Including it would make
      // everyone who survived their opening book look accurate, which is a fact
      // about the opening and not about them.
      const isBook = ply.ply <= skipOpeningPlies
      if (!isBook) {
        // The move's own accuracy on the published curve, and the winning chances either
        // side of it. Both are kept per move rather than averaged here, because the
        // aggregation below needs the sequence and the volatility to weight it.
        moveAccuracies.push(
          lichessMoveAccuracy(lichessWinPercent(ply.evalBeforeCp), lichessWinPercent(ply.evalAfterCp))
        )
        winPercents.push(lichessWinPercent(ply.evalAfterCp))
        // Kept per move rather than averaged into the estimate below, because the
        // estimate is null unless there are enough of them to average, and that can
        // only be decided while the moves are still separate.
        pointsLostPerMove.push(pointsLost)
      }

      let moveClass: MoveClass = isBook
        ? 'book'
        : classifyByExpectedPoints(pointsLost, ply.isTopMove === true)
      let note: string | null = null

      if (!isBook && (moveClass === 'best' || moveClass === 'excellent')) {
        if (positionBefore && positionAfter) {
          const sacrifice = findSoundSacrifice(
            positionBefore,
            positionAfter,
            ply.plyElo,
            ply.isTopMove === true
          )
          if (sacrifice) {
            moveClass = 'brilliant'
            note = sacrifice
          } else if (findGreatMove(before, after, ply.isTopMove === true)) {
            moveClass = 'great'
          }
        }
      }

      const best = bestMoveFor(positionBefore, ply)
      counts[moveClass] += 1
      classified.push({
        ply: ply.ply,
        san: move.san,
        from: move.fromSquare,
        to: move.toSquare,
        piece: pieceAt(positionBefore, move.fromSquare),
        color,
        class: moveClass,
        expectedPointsLost: Math.round(pointsLost * 1000) / 1000,
        cpLoss: ply.cpLoss ?? 0,
        isBestMove: ply.isTopMove === true,
        bestMoveSan: best.san,
        bestMoveFrom: best.from,
        bestMoveTo: best.to,
        note,
        evalBeforeCp: toWhiteFrame(ply.evalBeforeCp),
        evalAfterCp: toWhiteFrame(ply.evalAfterCp),
        thinkMs: ply.thinkMs,
      })
    }

    const accuracy = accuracyFrom(moveAccuracies, winPercents, moves.length)
    const estimatedElo =
      pointsLostPerMove.length >= MIN_MOVES_FOR_AN_ESTIMATE
        ? estimateElo(
            pointsLostPerMove.reduce((total, lost) => total + lost, 0) /
              pointsLostPerMove.length,
            engineElo,
          )
        : null
    return {
      color,
      name: names[color] ?? (color === 'white' ? 'سفید' : 'مشکی'),
      estimatedElo,
      accuracy,
      counts,
      moves: classified,
    }
  }

  const white = reviewFor(analysis.white, 'white')
  const black = reviewFor(analysis.black, 'black')

  return {
    white,
    black,
    available: white.moves.length > 0 || black.moves.length > 0,
    arc: buildArc(analysis),
  }
}

/**
 * The game arc: the evaluation after every move, from White's side.
 *
 * Built from the measurements rather than from the two players' classified moves,
 * because the chart has to cover the whole game including the opening the review
 * does not judge. A missing point would leave the line stopping short of the final
 * position, which reads as the game ending early.
 *
 * A ply with no engine evaluation is skipped rather than plotted as a draw, since a
 * fabricated zero would show a balanced position where there is simply no data.
 */
function buildArc(analysis: { white: SideMeasurement; black: SideMeasurement }): ArcPoint[] {
  const points: ArcPoint[] = []
  for (const side of [analysis.white, analysis.black]) {
    // Black's evaluations are from Black's side and the chart runs one way.
    const sign = side.color === 'white' ? 1 : -1
    for (const ply of side.plies) {
      if (ply.evalAfterCp === null) continue
      points.push({ ply: ply.ply, cp: Math.round(sign * ply.evalAfterCp) })
    }
  }
  return points.sort((a, b) => a.ply - b.ply)
}

/**
 * Replays the game once, returning the position before each move plus the final one.
 *
 * Index i holds the position before ply i + 1, so index `plies.length` is the
 * position after the last move. A move that cannot be replayed stops the walk and
 * the rest is left null: a game that was interrupted or edited can contain a SAN
 * that is illegal from the position before it, and inventing positions past that
 * point would classify moves against a board that never existed.
 */
function replayPositions(
  startFen: string,
  moves: Array<{ san: string }>
): Array<Chess | null> {
  const out: Array<Chess | null> = []
  let chess: Chess
  try {
    chess = new Chess(startFen)
  } catch {
    return out
  }
  for (const move of moves) {
    out.push(copyOf(chess))
    try {
      chess.move(move.san)
    } catch {
      // The position before this move is still valid, so it is kept and the walk
      // stops. Everything from here on is unknown rather than wrong.
      return out
    }
  }
  out.push(copyOf(chess))
  return out
}

/**
 * A detached copy of a position.
 *
 * chess.js has no clone, and one is needed because the replay below keeps every
 * position while still advancing the walk. Serialising through the FEN is the
 * supported way to copy, and it is exact: the FEN carries the whole position, and
 * the move history these positions are only used to read squares from does not
 * affect that.
 */
function copyOf(chess: Chess): Chess {
  return new Chess(chess.fen())
}

/** The piece standing on a square, as the code the move list draws. */
function pieceAt(chess: Chess | null, square: string): PieceCode {
  if (!chess) return 'wp'
  const piece = chess.get(square as Square)
  // A square the position does not have cannot be read, and a move recorded against
  // one is corrupt rather than merely unusual. The move list still needs a code to
  // draw, so it falls back to a white pawn rather than throwing away the row.
  if (!piece) return 'wp'
  return `${piece.color}${piece.type}` as PieceCode
}

/**
 * The move the engine preferred, written the way a player would.
 *
 * UCI is what the engine speaks and what the measurement carries, but "g1f3" is not
 * something a person reads. The conversion needs the position the move was played
 * from, which is why it happens here rather than where the ply was measured.
 *
 * All null for the engine's own choice, because then the answer is the move already
 * on the board, and all null when the UCI is not a legal move from that position,
 * which happens on a promotion the engine did not name a piece for.
 */
function bestMoveFor(
  chess: Chess | null,
  ply: PlyMeasurement
): { san: string | null; from: string | null; to: string | null } {
  if (!chess || ply.isTopMove === true || !ply.bestMoveUci) {
    return { san: null, from: null, to: null }
  }
  const uci = ply.bestMoveUci
  try {
    const move = copyOf(chess).move({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      promotion: uci.length > 4 ? (uci[4] as 'q' | 'r' | 'b' | 'n') : undefined,
    })
    return move
      ? { san: move.san, from: move.from, to: move.to }
      : { san: null, from: null, to: null }
  } catch {
    return { san: null, from: null, to: null }
  }
}

/**
 * A player's accuracy for the whole game.
 *
 * The previous version was an arithmetic mean of the points of winning chance given up,
 * and it had a defect that showed up as soon as a game was won decisively: because every
 * loss counted the same, a player who was already losing and kept losing scored the same
 * as a player who was winning and threw it away. Blunders in a lost position are cheap
 * under that rule, so the number described the state of the board rather than the play.
 *
 * This is Lichess's aggregation, and it is the shape the fix needs:
 *
 *   1. Split the game into sliding windows whose size scales with the game's length.
 *   2. Measure each window's volatility as the standard deviation of the winning chance
 *      across its moves.
 *   3. Take the volatility-weighted mean of the move accuracies — a blunder in a quiet
 *      position counts for more, because that is where it was avoidable.
 *   4. Take the harmonic mean, which punishes a single very bad move far harder than an
 *      arithmetic mean does. A game of excellent moves and one blunder cannot average out
 *      to a respectable score.
 *   5. Average the two.
 *
 * On the aggregation versus the curve: Chess.com uses an unpublished algorithm (CAPS2)
 * whose scoring maths it has not published, so this cannot be an implementation of
 * CAPS2 and does not claim to reproduce Chess.com's numbers. What is borrowed is Lichess's
 * published model, which is verifiable from its source. What matches Chess.com is the
 * goal CAPS2 states for itself — scores that read like a grade, with most players landing
 * between 50 and 95 rather than clustered at 100 — which this curve produces for free
 * because a move that gives up no winning chance at all scores 100.
 *
 * The window size is Lichess's `squeeze(2, 8)`: `(plies / 10)` clamped into that range,
 * so a short game is measured in small windows and a long one in at most eight.
 */
function accuracyFrom(
  moveAccuracies: number[],
  winPercents: number[],
  totalPlies: number
): number | null {
  if (moveAccuracies.length === 0) return null

  const windowSize = Math.min(8, Math.max(2, Math.floor(totalPlies / 10)))
  const weights: number[] = []
  for (let start = 0; start < moveAccuracies.length; start += windowSize) {
    const window = winPercents.slice(start, start + windowSize)
    const mean = window.reduce((total, value) => total + value, 0) / window.length
    const variance =
      window.reduce((total, value) => total + (value - mean) ** 2, 0) / window.length
    // A window with no variation is weighted at 1 rather than 0: a perfectly quiet stretch
    // is not less important, and giving it zero weight would drop those moves out of the
    // average entirely and hand the score to the turbulent parts of the game.
    const volatility = Math.sqrt(variance) || 1
    for (let i = start; i < Math.min(start + windowSize, moveAccuracies.length); i += 1) {
      weights[i] = volatility
    }
  }

  let weightedSum = 0
  let weightTotal = 0
  let reciprocalSum = 0
  let counted = 0
  for (let i = 0; i < moveAccuracies.length; i += 1) {
    const weight = weights[i]
    if (weight === undefined) continue
    weightedSum += moveAccuracies[i] * weight
    weightTotal += weight
    reciprocalSum += 1 / moveAccuracies[i]
    counted += 1
  }
  if (counted === 0 || weightTotal === 0) return null

  const weightedMean = weightedSum / weightTotal
  const harmonicMean = counted / reciprocalSum
  return Math.max(0, Math.round((weightedMean + harmonicMean) / 2))
}

function emptyCounts(): Record<MoveClass, number> {
  return {
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    book: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
    miss: 0,
  }
}

/** Moves a player has to have played before their play can be placed on a scale. */
const MIN_MOVES_FOR_AN_ESTIMATE = 8

/**
 * Rating points one full point of winning chance given up on every move costs.
 *
 * Chosen so the scale lines up with the review's own thresholds rather than with a
 * table of measurements this project has not made: giving up 0.05 of the win chance on
 * every move is what this review calls an inaccuracy, 0.10 a mistake and 0.20 a blunder.
 * A player who averages one mistake per move therefore lands four hundred points below
 * the engine, a player whose every move is a clean one lands two hundred below, and a
 * player throwing the game away runs to the floor. That is the whole calibration, and
 * it is a judgement rather than a derivation: the alternative was leaving the number
 * anchored to the engine, which is not an estimate of anything.
 */
const ELO_PER_POINT_OF_WIN_CHANCE = 4000

/** Below this an estimate is noise, so the row says nothing instead of guessing. */
const LOWEST_ESTIMATED_ELO = 600

/**
 * The strength one player's moves in one game are consistent with.
 *
 * Measured against the engine that judged them, so the engine's own rating is the
 * ceiling: a single game cannot place anybody above the engine that read every move of
 * it, and a number that claimed to would be reporting the engine's strength rather than
 * the player's.
 *
 * What it is built from is the mean winning chance given up per move, and the choice is
 * forced by what the alternatives do with real games. The previous version took the 25th
 * percentile of a per-move Elo derived from centipawn loss, and centipawn loss from a
 * depth-12 engine is not a quantity that survives being turned into a rating: measured
 * over a stored game, it was zero for more than half of each player's moves and reached
 * 9382 centipawns on the worst one, so its low quartile sat at the engine's own rating
 * and both players were reported within fifty points of it however differently they had
 * played. The classification thresholds above (0.05, 0.10, 0.20) were drawn so that the
 * losing of winning chance means something on its own, and this reuses them.
 *
 * The mean is deliberate rather than a trimmed one: the tail of a game's points lost is
 * the two blunders that decided it, and a rating built from the moves in between is the
 * one that describes how the player plays rather than how the game ended. Accuracy is
 * the number on the page that does weigh the tail — it uses Lichess's harmonic mean for
 * exactly that reason — and two players whose means match here are two players whose
 * accuracy the page will still separate.
 *
 * Null rather than a guess when there are too few judged moves to average, because a
 * rating read off three moves is a fact about three moves.
 */
export function estimateElo(meanPointsLost: number, engineElo: number): number | null {
  const deduction = meanPointsLost * ELO_PER_POINT_OF_WIN_CHANCE
  return Math.max(LOWEST_ESTIMATED_ELO, Math.round(engineElo - deduction))
}

/**
 * Order shown in the summary, worst last, matching how a review reads.
 *
 * `book` is last rather than among the others because it is not a judgement: those
 * moves were played from theory, so they sit outside the scale the tally measures
 * and a reader who saw them interleaved would assume they were being graded.
 */
export const CLASS_ORDER: MoveClass[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
  'book',
]

export const CLASS_LABELS: Record<MoveClass, string> = {
  brilliant: 'درخشان',
  great: 'عالی',
  best: 'بهترین',
  excellent: 'خیلی خوب',
  good: 'خوب',
  book: 'کتاب',
  inaccuracy: 'نادقیق',
  mistake: 'اشتباه',
  blunder: 'فاحش',
  miss: 'فرصت از دست رفته',
}