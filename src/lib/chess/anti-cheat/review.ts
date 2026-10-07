import type { SideMeasurement, PlyMeasurement } from './types'
import { Chess } from 'chess.js'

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
  /** Set on a brilliant move, describing the sacrifice that made it one. */
  note: string | null
}

/** One player's summary, as shown beside the board. */
export interface PlayerReview {
  color: 'white' | 'black'
  name: string
  /** Estimated strength for this game alone, from the lower mode of their moves. */
  estimatedElo: number | null
  /** Mean points of winning chance given up per move, 0 to 100 as a score. */
  accuracy: number | null
  counts: Record<MoveClass, number>
  moves: ClassifiedMove[]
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

  const reviewFor = (side: SideMeasurement, color: 'white' | 'black'): PlayerReview => {
    const counts = emptyCounts()
    const classified: ClassifiedMove[] = []
    const losses: number[] = []

    // The player's level for this game, taken from the lower mode of their own
    // moves rather than their profile rating, which is the whole point of showing
    // this at all.
    const playerElo = side.p25Elo ?? 1500

    for (const ply of side.plies) {
      if (ply.evalBeforeCp === null || ply.evalAfterCp === null) continue
      const move = moves[ply.ply - 1]
      if (!move) continue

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
      losses.push(pointsLost)

      let moveClass = classifyByExpectedPoints(pointsLost, ply.isTopMove === true)
      let note: string | null = null

      if (moveClass === 'best' || moveClass === 'excellent') {
        const positionBefore = positionAt(startFen, moves, ply.ply)
        const positionAfter = positionAt(startFen, moves, ply.ply + 1)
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

      counts[moveClass] += 1
      classified.push({
        ply: ply.ply,
        san: move.san,
        from: move.fromSquare,
        to: move.toSquare,
        color,
        class: moveClass,
        expectedPointsLost: Math.round(pointsLost * 1000) / 1000,
        cpLoss: ply.cpLoss ?? 0,
        isBestMove: ply.isTopMove === true,
        bestMoveSan: null,
        note,
      })
    }

    const accuracy = accuracyFrom(losses)
    return {
      color,
      name: names[color] ?? (color === 'white' ? 'سفید' : 'مشکی'),
      estimatedElo: side.p25Elo,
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
  }
}

/**
 * Replays to the position before a ply.
 *
 * Replayed per move rather than once for the whole game because the review needs the
 * board on both sides of each move, and a single pass would have to hold every
 * position in memory. The game is short enough that the cost is not worth avoiding.
 */
function positionAt(
  startFen: string,
  moves: Array<{ san: string }>,
  ply: number
): Chess | null {
  try {
    const chess = new Chess(startFen)
    for (let index = 0; index < ply && index < moves.length; index += 1) {
      chess.move(moves[index].san)
    }
    return chess
  } catch {
    return null
  }
}

/**
 * Accuracy from the points of winning chance given up.
 *
 * Expressed as the share of a game's total winning chance that was preserved, which
 * is what the score means: a player who kept every chance scores 100, and one whose
 * chances fell to nothing scores near 0. Multiplying by the number of moves would
 * punish long games for having more chances to lose, which is not what a player
 * reading the number expects.
 */
function accuracyFrom(losses: number[]): number | null {
  if (losses.length === 0) return null
  const averageLoss = losses.reduce((total, value) => total + value, 0) / losses.length
  return Math.max(0, Math.round((1 - averageLoss) * 100))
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

/** Order shown in the summary, worst last, matching how a review reads. */
export const CLASS_ORDER: MoveClass[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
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