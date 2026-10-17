/**
 * Puzzle rating, by Glicko-2.
 *
 * This is deliberately a different system from the online Elo in ./elo.ts, and it
 * stays that way on purpose. A game's rating measures playing strength; a puzzle
 * rating measures tactical pattern recognition. Lichess keeps them in separate
 * "perfs" and Chess.com states the same thing about its Puzzle rating, so a
 * strong player can sit at 1600 online and 2200 on puzzles without one number
 * corrupting the other.
 *
 * The rating maths follows the two published systems rather than being invented:
 *
 *  - **Lichess** (modules/puzzle/src/main/PuzzleFinisher.scala) treats each
 *    attempt as a rated game in which the solver is White and the puzzle is
 *    Black, and runs the real Glicko-2 calculator over that single game. A solve
 *    is a win, a failure is a loss, and the puzzle's own rating and rating
 *    deviation are the opponent's. Only the first attempt on a given puzzle ever
 *    moves the rating, so replaying an easy puzzle cannot farm points.
 *
 *  - **Chess.com** (support.chess.com "How do Puzzle ratings work") describes the
 *    same consequences from the player's side: the change depends on the gap
 *    between your rating and the puzzle's, solving a puzzle far below you can
 *    earn nothing at all, and using a hint counts as a failed attempt.
 *
 * The implementation below is the standard algorithm from Glickman's Glicko-2
 * paper, using Lichess's constants (tau 0.75, initial volatility 0.06) and the
 * same bounded deviation Lichess clamps to. It is pure and side-effect free so
 * the arithmetic can be tested without a database; persisting a result lives in
 * the API route.
 */

/**
 * Glicko-2 works on a compressed scale where a 173.7178 point rating gap is one
 * standard deviation. Every rating and deviation is divided by this before the
 * maths and multiplied by it again afterwards.
 */
const SCALE = 173.7178

/**
 * Constrains how fast the volatility itself may move. Glickman's paper
 * recommends between 0.3 and 1.2; Lichess uses 0.75, which is what the puzzles
 * above are calibrated against.
 */
const TAU = 0.75

/** Volatility a solver starts from, and Lichess's default. */
export const DEFAULT_VOLATILITY = 0.06

/** Past this, a volatile rating may never settle down. */
export const MAX_VOLATILITY = 0.1

/** Below this a rating is treated as established; above it, as still provisional. */
export const MIN_DEVIATION = 50
export const MAX_DEVIATION = 350

/** Rating a solver starts from, before any puzzle has been attempted. */
export const DEFAULT_PUZZLE_RATING = 1500

/**
 * Rating deviation a solver starts from: how much this system admits it does not
 * know about them yet.
 *
 * Lichess starts a new account at 1500 with a deviation of 350, which lets the
 * first puzzle move the rating by well over a hundred points. That is defensible
 * for a game, where a whole game's play is a real sample, but a single puzzle is
 * a thinner one and a 100-point jump from one position reads as broken rather
 * than informative. 150 lands in between: the first puzzle is worth tens of
 * points, and the rating still converges on the solver's real strength within a
 * couple of dozen puzzles.
 */
export const DEFAULT_PUZZLE_DEVIATION = 150

/**
 * The rating floor and ceiling. Deliberately the range the puzzle catalogue
 * actually spans (610-2796) plus a little: a solver pushed past the top of the
 * pool has nothing left to learn from it, and one dragged below the bottom is
 * not being measured, just demoted.
 */
export const MIN_PUZZLE_RATING = 600
export const MAX_PUZZLE_RATING = 3000

/**
 * How much of a rating period a day is worth, from Lichess. Chosen so a typical
 * solver's deviation drifts from 60 to 110 over a year: enough that coming back
 * after a break costs a little rating, not enough to reset an established player.
 */
export const RATING_PERIODS_PER_DAY = 0.21436

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000

/** What one attempt on one puzzle scored. There is no draw. */
export type PuzzleScore = 1 | 0

export interface PuzzlePlayer {
  rating: number
  deviation: number
  volatility: number
}

export interface PuzzleOpponent {
  rating: number
  deviation: number
}

/**
 * The expected score, on the same 1/(1 + 10^(gap/400)) curve the rest of the
 * site uses for its Elo labels. Glicko-2 normally integrates this as an
 * exponential over the opponent's deviation; with a single opponent that
 * integral has a closed form and this is it:
 *
 *     E = 1 / (1 + exp(-g * (mu - mu_j)))     g = 1 / sqrt(1 + 3 * phi_j^2 / pi^2)
 *
 * A better-determined puzzle (small deviation) makes g approach 1, so E becomes
 * the plain logistic curve. A poorly determined puzzle pushes E toward 0.5,
 * which is the right answer: an uncertain puzzle cannot prove anything about you.
 */
export function expectedScore(player: PuzzlePlayer, puzzle: PuzzleOpponent): number {
  const mu = (player.rating - DEFAULT_PUZZLE_RATING) / SCALE
  const muPuzzle = (puzzle.rating - DEFAULT_PUZZLE_RATING) / SCALE
  const phiPuzzle = puzzle.deviation / SCALE
  const g = 1 / Math.sqrt(1 + (3 * phiPuzzle * phiPuzzle) / Math.PI ** 2)
  const raw = 1 / (1 + Math.exp(-g * (mu - muPuzzle)))
  // Clamped away from 0 and 1: at a 2400-point gap the logistic curve underflows
  // to exactly 1 in double precision, and v = 1 / (g^2 * E * (1 - E)) below would
  // divide by zero. The clamp is unreachable by any real rating gap and exists
  // only so the arithmetic cannot produce Infinity.
  return Math.min(1 - 1e-9, Math.max(1e-9, raw))
}

/**
 * The part of Glicko-2's volatility step that has no closed form: finding the
 * x that zeroes f, by the bisection-then-secant iteration from the paper.
 */
function solveVolatility(
  delta: number,
  phi: number,
  sigma: number,
  v: number
): number {
  const a = Math.log(sigma * sigma)

  // f(x) = e^x (d^2 - phi^2 - v - e^x) / (2 (phi^2 + v + e^x)^2) - (x - a) / tau^2
  const f = (x: number): number => {
    const ex = Math.exp(x)
    const denominator = phi * phi + v + ex
    return (
      (ex * (delta * delta - phi * phi - v - ex)) / (2 * denominator * denominator) -
      (x - a) / (TAU * TAU)
    )
  }

  // The two starting brackets differ by which side of the discriminant the
  // result lands, which is why this cannot be one formula.
  let bigA = a
  let bigB: number
  if (delta * delta > phi * phi + v) {
    bigB = Math.log(delta * delta - phi * phi - v)
  } else {
    let k = 1
    bigB = a - k * Math.abs(TAU)
    while (f(bigB) < 0) {
      k += 1
      bigB = a - k * Math.abs(TAU)
    }
  }

  let fA = f(bigA)
  let fB = f(bigB)
  while (Math.abs(bigA - bigB) > 1e-6) {
    const c = bigA + ((bigA - bigB) * fA) / (fB - fA)
    const fC = f(c)
    if (fC * fB < 0) {
      bigA = bigB
      fA = fB
    } else {
      fA /= 2
    }
    bigB = c
    fB = fC
  }
  return Math.exp(bigA / 2)
}

export interface PuzzleAttempt {
  solved: boolean
  /**
   * Chess.com's rule, kept deliberately: asking for the hint is scored as a
   * missed attempt even when the puzzle is then solved, because the point of a
   * hint is that the solver did not find the move.
   */
  hintUsed?: boolean
  /**
   * How long ago the solver last played, in milliseconds. Idle time widens the
   * deviation, which is how a rating becomes less certain about someone who has
   * not turned up for months. Omitted means "no gap".
   */
  elapsedMsSinceLastAttempt?: number
}

export interface PuzzleRatingUpdate extends PuzzlePlayer {
  /** Signed change. Negative when the solver did worse than their rating predicted. */
  delta: number
  /** What the solver scored: 1 for a solve, 0 for a miss or a hint. */
  score: PuzzleScore
  /** What the rating predicted, before the attempt. */
  expected: number
}

/** The state a solver starts from: Lichess's puzzle default, not an online rating. */
export function defaultPuzzlePlayer(): PuzzlePlayer {
  return {
    rating: DEFAULT_PUZZLE_RATING,
    deviation: DEFAULT_PUZZLE_DEVIATION,
    volatility: DEFAULT_VOLATILITY,
  }
}

/**
 * One attempt on one puzzle, as a single rated game against that puzzle.
 *
 * The deviation update is the interesting part. A single puzzle is a very small
 * sample, so it moves the rating only a little: the new deviation shrinks by
 * `1/v`, where v is large when the puzzle was well determined and the solver's
 * result was informative, and stays near where it was when the puzzle was
 * uncertain. That is what stops a solver from hopping between 600 and 2800
 * rating puzzles and collecting a decision every time.
 */
export function applyPuzzleAttempt(
  player: PuzzlePlayer,
  puzzle: PuzzleOpponent,
  attempt: PuzzleAttempt
): PuzzleRatingUpdate {
  const score: PuzzleScore = attempt.solved && !attempt.hintUsed ? 1 : 0
  const expected = expectedScore(player, puzzle)

  const mu = (player.rating - DEFAULT_PUZZLE_RATING) / SCALE
  const phi = player.deviation / SCALE
  const phiPuzzle = Math.max(puzzle.deviation, 1) / SCALE

  const g = 1 / Math.sqrt(1 + (3 * phiPuzzle * phiPuzzle) / Math.PI ** 2)

  // v is the information content of one result against this opponent. It is
  // maximal at an expected score of 0.5 and collapses to zero for a result that
  // surprised nobody, which is precisely when the rating should not move.
  const variance = 1 / (g * g * expected * (1 - expected))

  const delta = variance * g * (score - expected)

  const volatility = Math.min(
    MAX_VOLATILITY,
    Math.max(0.01, solveVolatility(delta, phi, player.volatility, variance))
  )

  // The rating period this attempt covers: the attempt itself, plus however much
  // idle time has accrued since the last one, expressed in the same units.
  const idlePeriods = Math.min(
    30,
    Math.max(0, (attempt.elapsedMsSinceLastAttempt ?? 0) / MILLISECONDS_PER_DAY) *
      RATING_PERIODS_PER_DAY
  )
  const phiStar = Math.sqrt(phi * phi + volatility * volatility * (1 + idlePeriods))

  const newDeviation = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / variance)
  const newMu = mu + newDeviation * newDeviation * g * (score - expected)

  const rawRating = DEFAULT_PUZZLE_RATING + SCALE * newMu
  const rating = Math.max(MIN_PUZZLE_RATING, Math.min(MAX_PUZZLE_RATING, Math.round(rawRating)))

  return {
    rating,
    deviation: Math.min(MAX_DEVIATION, Math.max(MIN_DEVIATION, Math.round(newDeviation * SCALE))),
    volatility,
    delta: rating - player.rating,
    score,
    expected,
  }
}

/**
 * True while a rating is still moving enough to be worth calling provisional.
 * Displayed as a badge, so a solver knows their number will still change.
 */
export function isProvisional(player: PuzzlePlayer): boolean {
  return player.deviation > 80
}
