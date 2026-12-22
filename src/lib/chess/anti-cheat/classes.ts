/**
 * The move classes and the winning-chance curve they are read on.
 *
 * These are the pieces of the review that the rest of the app needs without the review
 * itself: the best-move endpoint judges a free move on the same bands, the live bar
 * classifies a bot game's move, and the analysis page draws the same labels. Keeping
 * them in a module with no opening book behind it means importing a class does not drag
 * a book of theory into the bundle of a page that never shows one.
 *
 * Chess.com's own documentation is the source, and it makes a point that changes the
 * design: they do not classify by centipawn loss. They use an Expected Points model,
 * where a move is judged by how much it worsened the player's *chance of winning*, and
 * the chance of winning is itself a function of how strong the player is. The bands
 * are published — Best 0.00, Excellent 0.00–0.02, Good 0.02–0.05, Inaccuracy
 * 0.05–0.10, Mistake 0.10–0.20, Blunder 0.20–1.00 — and are used here as published.
 *
 * That distinction is not cosmetic. Dropping a bishop matters far more at 2200 than
 * at 800, and a fixed centipawn threshold would call the same move a blunder for
 * one player and an inaccuracy for another. Classifying this way would also mean a
 * beginner could never be shown a blunder, since every move of theirs would sit
 * above the line.
 *
 * Brilliant and Great are separate, and both are near-best moves that are good for an
 * additional reason: a Brilliant move is a sound piece sacrifice, and a Great move is
 * one that changed the state of the game — turning a losing position into an equal one,
 * an equal one into a winning one, or finding the only good move in the position. Miss
 * is the fourth: a move that let the opponent's mistake go unpunished.
 *
 * What is not reproduced is stated where it is used rather than hidden: the exact
 * rating-to-gradient mapping in the expected points (Chess.com publishes only that a
 * lower-rated player's curve is slightly flatter, not the curve), the generosity they
 * apply to newer players on Great and Brilliant, and the accuracy arithmetic itself,
 * which they call CAPS2 and have not published.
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

/**
 * How steeply a centipawn advantage becomes winning chance at the reference rating.
 *
 * 0.0035 is the logistic gradient measured against Chess.com on the 72-ply reference
 * game (190320508082): the published bands then agree with 33 of 49 ordinary moves,
 * against 26 with the earlier 800-centipawns-per-win curve. A smaller gradient
 * saturates too late and calls ordinary positions equal; a larger one calls ordinary
 * slips blunders.
 */
const EXPECTED_POINTS_GRADIENT = 0.0035

/**
 * The rating the gradient is anchored at, and how far it may move from there.
 *
 * Chess.com says only that lower ratings use a slightly flatter evaluation-to-score
 * curve than master ratings. That is a qualitative statement, so this is an
 * approximation rather than a reproduction: ±10% across ±1000 rating points from
 * 1500, clamped at the ends. The shape matters more than the exact figure; the
 * alternative — ignoring rating altogether — got the ordinary inaccuracy on the
 * reference game wrong at 800 rating and could never change at any strength.
 */
const EXPECTED_POINTS_ANCHOR_RATING = 1500
const EXPECTED_POINTS_RATING_RANGE = 1000
const EXPECTED_POINTS_RATING_SWING = 0.1

function expectedPointsGradient(rating: number | null | undefined): number {
  if (rating === null || rating === undefined || !Number.isFinite(rating)) {
    return EXPECTED_POINTS_GRADIENT
  }
  const offset = Math.max(
    -1,
    Math.min(1, (rating - EXPECTED_POINTS_ANCHOR_RATING) / EXPECTED_POINTS_RATING_RANGE)
  )
  return EXPECTED_POINTS_GRADIENT * (1 + offset * EXPECTED_POINTS_RATING_SWING)
}

/**
 * Winning chance from an engine evaluation, as a number between 0 and 1.
 *
 * The optional rating makes the curve slightly flatter for lower-rated players, the
 * direction Chess.com documents. Their exact curve is unpublished, so this is the
 * stated approximation above, not a claim to reproduce their numbers.
 */
export function expectedWinChance(cp: number, rating?: number | null): number {
  // A mate is a certainty, so it is mapped past the logistic's range rather than
  // clamped at a large number that would overflow the arithmetic below.
  const mateLike = Math.abs(cp) >= 5000
  if (mateLike) return cp > 0 ? 1 : 0
  return 1 / (1 + Math.exp(-cp * expectedPointsGradient(rating)))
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
  'miss',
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
  miss: 'از دست رفته',
}
