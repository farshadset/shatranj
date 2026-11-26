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
 * What is not reproduced is stated where it is used rather than hidden: the rating term
 * in the expected points (they scale a position's worth by the player's strength, and
 * that calibration is not published), the generosity they apply to newer players on
 * Great and Brilliant, and the accuracy arithmetic itself, which they call CAPS2 and
 * have not published.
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
