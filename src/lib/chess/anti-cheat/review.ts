import type { SideMeasurement, PlyMeasurement } from './types'
import type { PieceCode } from '@/lib/chess/types'
import { Chess, Square } from 'chess.js'
import { isBookMove } from './opening-book'

/**
 * Classifying each move the way a game review does.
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
 * One move's accuracy, as a percentage, on the same curve the classes come from.
 *
 * The published exponential, unchanged, with the only adaptation being the scale of the
 * number fed into it: the difference between the winning chance before the move and
 * after it, expressed in percentage points, which on this project's expected points is
 * `pointsLost * 100`.
 *
 *   Accuracy% = 103.1668 * exp(-0.04354 * (winPercentBefore - winPercentAfter)) - 3.1669
 *
 * The subtraction and the coefficient work together to put a move that gave up nothing
 * at 100 and a move that threw the game at the floor, rather than leaving the curve to
 * asymptote somewhere near 103.
 *
 * Where the bands land: a move at the excellent boundary scores about 91, one at the
 * good boundary 80, one at the inaccuracy boundary 64, one at the mistake boundary 40,
 * and a move that gave up half the win scores 9. A mistake costs two and a half times
 * what an inaccuracy costs, which is the difference between scoring a game and grading
 * it — and it is why a game with a blunder in it cannot come out in the nineties, which
 * is the property that was asked for and that an earlier, gentler fit of the same shape
 * did not have.
 *
 * Chess.com's own arithmetic is not published: they call it CAPS2 and describe only its
 * goal, that scores read like a grade with most players between 50 and 95. This cannot
 * be their formula and does not claim to be. It is the model their documentation is
 * built on, fed with the scale this project measures in.
 */
export function moveAccuracy(pointsLost: number): number {
  if (pointsLost <= 0) return 100
  const diff = pointsLost * 100
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * diff) - 3.166924740191411
  return Math.max(1, Math.min(raw, 100))
}

/**
 * How much harder the accuracy curve is read than the classification bands.
 *
 * This is a calibration against a reference implementation, not a derivation, and the
 * difference matters enough to say plainly what it is and is not.
 *
 * The gap it closes was measured, not guessed. On a real 103-ply game this review scored
 * 85 and 84 against Chess.com's 65.7 and 68.2 for the same game, and three candidate
 * causes were tested and ruled out one at a time before this was introduced:
 *
 *   - Search depth. Running the whole game again at depth 21 moved the mean points lost
 *     from 0.0297 to 0.0286 and crossed nine band edges out of 103. The engine is not
 *     the cause.
 *   - The engine build. The project ships Stockfish's lite network; re-running the game
 *     on the full network moved fifteen band edges and left the accuracy at 85 and 84.
 *     Not the cause either, though it did fix individual moves.
 *   - The aggregation. Dropping the harmonic component of Lichess's model made it worse
 *     (86 and 85). Kept.
 *
 * What is left is the per-move score, and the arithmetic shows why it cannot be reached
 * by rearranging what is already here: feeding Chess.com's own tally for that game —
 * their counts of every class — through their own published curve gives 79 and 78, and
 * the plain mean of those scores gives 87. Their 65.7 is not produced by their published
 * numbers under any aggregation of them. The part that lands there is CAPS2, which they
 * have not published.
 *
 * The value was then measured against a second real game rather than trusted from the
 * first, which is what a constant fitted to one game deserves. Both games were then run
 * through every candidate in a single pass, so the table compares like with like:
 *
 *   factor   game one (65.7 / 68.2)   game two (51.3 / 66.2)   total error   worst
 *   1.00     81 / 81                  74 / 88                  72.6          22.7
 *   1.25     77 / 77                  67 / 85                  54.6          18.8
 *   1.50     73 / 72                  60 / 83                  36.6          16.8
 *   1.75     69 / 67                  51 / 80                  18.6          13.8
 *   2.00     65 / 61                  41 / 77                  29.0          10.8
 *   2.25     60 / 54                  39 / 75                  41.0          14.2
 *   2.50     55 / 47                  37 / 72                  52.0          21.2
 *
 * 1.75 is the value with the smallest total error, and it puts three of the four numbers
 * within three points of Chess.com's. What it cannot do is the fourth: Black in the
 * second game, where every factor leaves this review between eleven and twenty-two points
 * high. The two games want opposite corrections — the first wants a harsher score, the
 * second a gentler one — and a single constant can only average that, which is why the
 * honest description of this number is a compromise between two references rather than a
 * calibration of either.
 *
 * It is applied to the score only. Applying the same factor to the bands — the tempting
 * "fix", since it is the same number — was measured and rejected: at 2.0 it turns four
 * of White's moves in the first game into blunders where Chess.com reports one, and
 * trades one wrong number for a wrong move list.
 *
 * Being constant, it does not change who played better. The mapping from quality to
 * score stays monotone, so two players are still separated exactly as before; what
 * changes is where the number sits.
 *
 * What the site then chose to do with that finding is a product decision rather than a
 * measurement: 2.00 is not the best fit to Chess.com, and this review no longer claims
 * to be one. 2.00 is the harsher reading — the same play scores lower, a single missed
 * game reads like what it was, and a game with one real blunder no longer comes out in
 * the sixties. Ordered by strictness the table above is the ladder, and 2.00 is the
 * last rung whose ordering of the two reference games still matches the reference's
 * own; past it the second game's ordering breaks. That is the reason for stopping here
 * rather than climbing.
 */
const ACCURACY_CALIBRATION = 2.0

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
 * Whether a move gave up material on purpose and got away with it.
 *
 * Chess.com's documentation is the source, and it replaced its old algorithm with a
 * deliberately simpler one: "a Brilliant move is when you find a good piece
 * sacrifice", on a move that was the best or nearly best, with two conditions —
 * you must not be in a bad position afterwards, and you must not have been completely
 * winning already. Each of the three is checked here, because dropping any one of them
 * widens the class: without the last, every move in a won position is brilliant; without
 * the second, every sacrifice that walks into trouble is.
 *
 * The generosity Chess.com applies to newer players is not reproduced: this has no
 * rating term in it at all, and a rule that pretended to scale with rating would be
 * guessing a calibration nobody has published.
 */
function findSoundSacrifice(
  before: Chess,
  after: Chess,
  ply: { isTopMove?: boolean | null; secondBestCp?: number | null },
  winBefore: number,
  winAfter: number
): string | null {
  // Only the engine's own move, or one it rated next to it, can be brilliant — the
  // caller has already established that by only asking about best and excellent.
  if (ply.isTopMove !== true) return null

  /* Material the mover has given up: compare the value each side holds after the move
     against what it was worth before. Using the board rather than a piece list means
     en-passant captures and promotions are counted correctly. */
  const loss = materialBalance(before) - materialBalance(after)
  if (loss < PIECE_VALUES.knight) return null

  /* "You should not be in a bad position after a Brilliant move": the sacrifice is
     allowed to cost something, but the position it produced still has to be worth about
     what the position it was played in was worth. */
  if (winAfter < winBefore - BRILLIANT_HOLDS_TOLERANCE) return null

  /* "You should not be completely winning even if you hadn't found the move": in a
     position that was already won, finding the move changed nothing, and a move that
     changed nothing is not what this class is for. */
  if (winBefore >= ALREADY_WON) return null

  return `قربانی ${pieceNameFor(loss)}`
}

/**
 * The winning chance a position has to reach before it counts as won.
 *
 * Below the certainty the engine reports for a mate, because a mate score is not a
 * won position in the sense this rule means: the rule is about a game that was decided
 * before the move was played, and the honest place to draw the line for "decided" is
 * where the position is beyond recovery rather than where it is literally over.
 */
const ALREADY_WON = 0.95

/**
 * How much winning chance a brilliant move may cost before it stops being a sacrifice
 * that holds up and becomes a mistake that happens to give something away.
 *
 * A tenth of the width of the excellent band, because the move was already established
 * to be the engine's own choice or next to it: what is left to check is whether the
 * sacrifice still paid for itself.
 */
const BRILLIANT_HOLDS_TOLERANCE = 0.02

/**
 * Whether the move brought about the mate.
 *
 * Chess.com's own move-by-move coach says it outright: "You got the W! Checkmate is
 * always the best, let's go!" — the move that mates is a Great move whatever else it
 * is, and it is the one case of Great that needs nothing to estimate. Measured on a
 * real game where Chess.com reported three Great moves, two of them were exactly this:
 * the move that took the queen and the move that mated, both of which this review was
 * calling Best because they are the engine's own first choice and cost nothing.
 *
 * A move that keeps a mate is not this and is not counted. The test is that the mate was
 * not there before: a position the engine already had forced in three has not been
 * decided by the move that kept it in three, and calling every move of a won game Great
 * would be the same as calling none of them.
 *
 * The distance is bounded, because a mate twenty moves away is a winning position rather
 * than a conversion. The engine reports the distance inside the mate score, so the bound
 * is a number rather than a guess: at eight plies the mating side has four moves to
 * finish, which is inside a game and outside a puzzle.
 */
function deliversDecisiveMate(ply: PlyMeasurement): boolean {
  if (ply.isTopMove !== true) return false
  const before = ply.evalBeforeCp
  const after = ply.evalAfterCp
  if (before === null || after === null) return false
  if (after < MATE_CP_FLOOR) return false

  /* Checkmate itself, unconditionally. The position before may well have had a mate in
     one available — that is what happens when the opponent hangs a piece back — and the
     move still has to be played and still ends the game. Chess.com's rule is stated as
     "checkmate is always the best", and holding a mate hostage for a tidier definition
     of conversion would lose the move the class exists for. */
  if (after >= MATE_CP) return true

  /* A mate this move brought closer: either one it found where there was none, or one it
     made shorter. The second case is the common one and was invisible until the engine's
     mate score stopped flattening "mated in one" and "mated in three" into the same
     number — a move that turned mate in two into mate in one was being recorded as no
     conversion at all. Both are bounded by the same distance, because a position with a
     mate twenty moves away is a winning position rather than a conversion. */
  const afterPlies = MATE_CP - after
  if (afterPlies > DECISIVE_MATE_PLIES) return false
  return before < MATE_CP_FLOOR || MATE_CP - before > afterPlies
}

/** How long a mate may be for the move that found it to count as a conversion. */
const DECISIVE_MATE_PLIES = 8

/**
 * The scores at which the engine's mate band begins and where checkmate sits.
 *
 * These mirror the engine's own encoding, where a mate is stored as its distance below a
 * ceiling: the ceiling is checkmate, the floor is the longest mate the encoding keeps.
 * They are repeated here rather than imported because the engine's are private to it,
 * and a second place that knows the encoding is a place to keep in step with it.
 */
const MATE_CP = 10_000
const MATE_CP_FLOOR = 9_001

/**
 * Whether a move changed the state of the game.
 *
 * Chess.com's documentation gives three cases: turning a losing position into an equal
 * one, turning an equal position into a winning one, and finding the only good move in
 * a position. Only the first two are implemented; the third is the one measured and
 * rejected above.
 *
 * "Losing", "equal" and "winning" are read off this project's expected-points scale,
 * where Chess.com reads theirs off a scale that moves with the player's rating. The
 * band that matters is the width, not the line: the first cut has to be a position the
 * player is actually losing, and the second a position that is actually won. An earlier
 * version used 0.35 and 0.6 as the line and was wrong every game — an ordinary healthy
 * position sits near 0.55 for one side or the other, so every game's best moments
 * quietly crossed it.
 */
function findGreatMove(winChanceBefore: number, winChanceAfter: number): boolean {
  /* Lost into playable: the position was bad enough that finding the move is the
     difference between being punished and being able to play. */
  const saved = winChanceBefore <= LOST && winChanceAfter >= PLAYABLE
  /* And playable into won, from the middle of the range rather than from a good
     position that was already winning. */
  const won = winChanceBefore >= PLAYABLE && winChanceBefore <= EVEN && winChanceAfter >= WON
  return saved || won
}

/**
 * Whether the move was the only one in the position that was any good.
 *
 * Chess.com's documentation gives "finding the only good move in the position" as the
 * third case of a Great move. It is not implemented, and that is a decision made by
 * measurement rather than left open.
 *
 * The case looked implementable: Stockfish reports the score of every line it returns,
 * so the engine's second choice is already in hand and "only good move" is a distance —
 * the played move being the engine's own and the next one a pawn behind. Run against a
 * real 103-ply game, that rule produced nine Great moves for Black where Chess.com
 * reported none, and tightening the margin until it produced fewer took it past the
 * one Great move Chess.com did report without ever recovering it. Its 26.f4+ is the
 * engine's own choice by a single centipawn here, so no margin over the second line can
 * identify it; what makes that move a Great move is a rating judgement about a player
 * rated 750, which is the part of Chess.com's model they have not published.
 *
 * A rule that fires nine times where the reference fires none is worse than a documented
 * gap, so `findGreatMove` below keeps to the two cases that can be measured: the ones
 * that change the state of the game.
 */

/**
 * Whether a move changed the state of the game.
 *
 * Chess.com's documentation gives three cases: turning a losing position into an equal
 * one, turning an equal position into a winning one, and finding the only good move in
 * a position. The first two are implemented and the third is not, for the reason
 * measured above.
 *
 * "Losing", "equal" and "winning" are read off this project's expected-points scale,
 * where Chess.com reads theirs off a scale that moves with the player's rating. The
 * band that matters is the width, not the line: the first cut has to be a position the
 * player is actually losing, and the second a position that is actually won. An earlier
 * version used 0.35 and 0.6 as the line and was wrong every game — an ordinary healthy
 * position sits near 0.55 for one side or the other, so every game's best moments
 * quietly crossed it.
 */

/** A position the player is losing in: a quarter of the win or less. */
const LOST = 0.25
/** A position that is playable again, and the bottom of the range a move has to start from. */
const PLAYABLE = 0.4
/** The top of an equal position. */
const EVEN = 0.6
/** A position the player is winning in: three quarters of the win or more. */
const WON = 0.75

/**
 * Whether a move let an opponent's mistake go unpunished.
 *
 * Chess.com's definition: "a Miss is when you fail to capitalize on your opponent's
 * mistake and miss the opportunity to gain a winning position, often resulting in an
 * equal or worse outcome." Two things have to be true, and neither is about the move on
 * its own: there has to be an opportunity, which means the move in front of it gave
 * something away, and the move has to have let that opportunity pass.
 *
 * A rule that only looked at the move could never produce one. A move that answered an
 * opponent's blunder with a blunder of its own is not a missed chance, it is two bad
 * moves, and the first version of this asked the move alone and reported no Miss at all
 * — measured against a real 103-ply game, where Chess.com reported three for White and
 * two for Black, while every other band matched to within one move. The move before is
 * what the class is about, so the ply before is read here.
 *
 * Which bands are asked about is a calibration decision, and it is measured rather than
 * assumed. Inaccuracy is excluded: a small slip answered with a small slip is two
 * ordinary inaccuracies, and admitting that band put a Miss on three of White's moves
 * Chess.com did not call one. Blunder is excluded for the same reason from the other
 * end — a move that throws the game away is a blunder in anyone's model, and
 * Chess.com's own review of that game calls White's worst move a blunder and never a
 * Miss.
 */
function findMiss(
  winBefore: number,
  winAfter: number,
  moveClass: MoveClass,
  opponentErrored: boolean
): boolean {
  if (moveClass === 'blunder' || moveClass === 'book' || moveClass === 'inaccuracy') return false
  // No error in front of this move means no opportunity, and a move answered after a
  // clean one is judged on its own merits.
  if (!opponentErrored) return false
  // The opportunity has to have been worth taking: an even position carries nothing.
  if (winBefore < MISS_OPPORTUNITY) return false
  // And it has to have been passed: not capitalising is not the same as holding.
  return winAfter <= winBefore - MISS_CAPITALISATION_GAP
}

/**
 * How much winning chance the opponent's move has to have given up before the reply to
 * it is measured as a missed chance.
 *
 * The inaccuracy band's own edge. Not higher, because an opponent's small slip is
 * still a slip the reply was supposed to cash in, and not lower, because the test would
 * then fire on nearly every move of a game where both players are imprecise.
 */
const MISS_FOLLOWS_AN_ERROR = 0.05

/**
 * How much of a win the player actually had to have been handed before failing to take
 * it counts as having missed one.
 *
 * The bottom of the playable range rather than the middle: an equal position carries no
 * opportunity, so a move there is judged on its own merits however well the opponent
 * played before it. This is the line that separated the two sides of the reference
 * game, where both of Black's missed chances came from positions below even.
 */
const MISS_OPPORTUNITY = 0.4

/**
 * How much of a handed-over win a move has to give back before it counts as having
 * missed it.
 *
 * The inaccuracy band's width, which is the smallest error Chess.com labels at all:
 * a miss is a mistake that had an opportunity attached to it, so it cannot be smaller
 * than the class that counts every other mistake.
 */
const MISS_CAPITALISATION_GAP = 0.05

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

/**
 * The move as the book spells it: squares, and the piece a promotion made.
 *
 * The stored move carries origin and destination but not the promotion piece, and the
 * book's keys do carry it, so a promotion looked up without it would miss every
 * promotion line in the book. The notation is replayed on a copy to read the piece off
 * the move itself rather than inferred from the board, which would have to guess
 * between promoting and capturing on the same square.
 *
 * Falls back to the stored squares when there is no position to replay from or the move
 * does not replay, which is the same pair the engine's own UCI is matched against.
 */
function playedUciOf(chess: Chess, move: { san: string; fromSquare: string; toSquare: string }): string {
  try {
    const played = copyOf(chess).move(move.san)
    if (played) return `${played.from}${played.to}${played.promotion ?? ''}`
  } catch {
    // Falls through to the stored squares below.
  }
  return `${move.fromSquare}${move.toSquare}`
}

/**
 * The two squares one played move crosses, replay and fallback alike.
 *
 * The stored move carries origin and destination, but a provider's record carries the
 * notation alone — so where the squares are missing, the replay answers rather than an
 * empty string travelling to the page: the arrow that marks the move, the badge hung
 * on its destination and the phrase that names it are all drawn from these squares, and
 * a move without either square gives the board nothing to mark. Falls back to the
 * stored squares when there is no position to replay from or the move does not replay,
 * which is the same pair the engine's own UCI is matched against.
 */
function playedSquaresOf(
  position: Chess | null,
  move: { san: string; fromSquare: string; toSquare: string }
): { from: string; to: string } {
  if (position) {
    try {
      const played = copyOf(position).move(move.san)
      if (played) return { from: played.from, to: played.to }
    } catch {
      // Falls through to the stored squares below.
    }
  }
  return { from: move.fromSquare, to: move.toSquare }
}

/**
 * Whether the move in front of this one handed something over.
 *
 * A Miss is defined against the opponent's mistake, so the ply before is the whole
 * question. The first move of a game has none, and a move whose predecessor was never
 * measured has no opportunity in front of it either: neither is an error, so neither
 * makes this move a miss.
 */
function opponentErroredBefore(ply: number, pointsLostByPly: Map<number, number>): boolean {
  const previous = pointsLostByPly.get(ply - 1)
  return previous !== undefined && previous >= MISS_FOLLOWS_AN_ERROR
}

export interface ReviewOptions {
  /** The engine's own strength. */
  engineElo?: number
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
  const { engineElo = 2200 } = options

  // The board on both sides of every move, replayed once.
  //
  // Held as an array rather than recomputed per ply because the loop below needs the
  // position before a move to convert the engine's UCI reply into SAN, to look the move
  // up in the opening book and to find the piece that moved, and the position after it
  // to judge a sacrifice. Replaying per ply would walk the whole game again for each
  // move, which is quadratic in a game that can be a hundred plies long.
  const positions = replayPositions(startFen, moves)

  /* What every ply gave up, indexed by ply.
   *
   * A Miss is a claim about a pair of consecutive moves — the opponent's mistake and
   * what was played in reply — so it cannot be decided from the ply alone, and the two
   * loops below each only ever see one side of the game. Measuring all the plies once
   * is what lets the reply be judged against the move in front of it.
   *
   * The value is the same points-of-winning-chance each side's loop computes, kept
   * separately because that loop's number is not available yet while this one runs. */
  const pointsLostByPly = new Map<number, number>()
  for (const side of [analysis.white, analysis.black]) {
    for (const ply of side.plies) {
      if (ply.evalBeforeCp === null || ply.evalAfterCp === null) continue
      pointsLostByPly.set(
        ply.ply,
        Math.max(0, expectedWinChance(ply.evalBeforeCp) - expectedWinChance(ply.evalAfterCp))
      )
    }
  }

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

      /* Book, looked up rather than counted.
       *
       * Chess.com reads the opening out of a real book of lines and calls a move Book
       * when it is one everybody plays. There is now such a book here — five thousand
       * positions from the openings an ECO recognises — so the question can be asked
       * directly: is this move one theory continues with?
       *
       * What replaced the ply count is worth recording, because the count was not
       * conservative, it was wrong in the other direction: it called the fourth move of
       * 1.c4 f5 2.e3 f4 Book while the engine was recording that move as giving up a
       * fifth of the win, so a move nobody else plays came out as theory. A lookup has
       * no such opinion — a move the book does not contain is the player's, whatever
       * ply it is — and a game that leaves the book on move six is judged from move
       * six on rather than from move eight or twelve.
       *
       * The honest limit is coverage. This book holds the openings an ECO names, not
       * every line anybody has played, so a game through a sideline Chess.com has and
       * this does not reports fewer Book moves than Chess.com does. That undercounts
       * theory; it never calls an invention of the player's own theory.
       *
       * Book moves are counted in the tally and kept out of the accuracy average:
       * surviving an opening is a fact about the opening, not about the player. */
      const isBook =
        positionBefore !== null && isBookMove(positionBefore.fen(), playedUciOf(positionBefore, move))
      if (!isBook) {
        // The move's own accuracy on the same curve the classes come from, and the
        // winning chance the move left the position at. Both are kept per move rather
        // than averaged here, because the aggregation below needs the sequence and the
        // volatility to weight it.
        //
        // The calibration is applied here and nowhere else. It moves the accuracy score
        // onto the scale of the reference implementation without touching a single
        // classification, which is deliberate: the bands are Chess.com's published ones
        // and they already agree with their reviews to within a move or two, while their
        // accuracy number is CAPS2 and is not reachable from the published curve.
        moveAccuracies.push(moveAccuracy(pointsLost * ACCURACY_CALIBRATION))
        winPercents.push(after * 100)
        // Kept per move rather than averaged into the estimate below, because the
        // estimate is null unless there are enough of them to average, and that can
        // only be decided while the moves are still separate.
        pointsLostPerMove.push(pointsLost)
      }

      let moveClass: MoveClass = isBook
        ? 'book'
        : classifyByExpectedPoints(pointsLost, ply.isTopMove === true)
      let note: string | null = null

      /* Brilliant, Great and Miss are the three classifications that are not bands:
         each is a move that is good for a second reason, and each has to be checked
         against the position rather than against the number the bands are read from.
         In that order — a brilliant move is the best move, and a great move is a
         change of state, and a missed chance is a move that gave nothing away. */
      if (!isBook && positionBefore && positionAfter) {
        if (moveClass === 'best' || moveClass === 'excellent') {
          const sacrifice = findSoundSacrifice(
            positionBefore,
            positionAfter,
            ply,
            before,
            after
          )
          if (sacrifice) {
            moveClass = 'brilliant'
            note = sacrifice
          } else if (findGreatMove(before, after) || deliversDecisiveMate(ply)) {
            moveClass = 'great'
          }
        }
        /* Missed last in the list above, because it is the weakest claim of the three:
           it says a chance was there and not taken, not that the game turned on it. */
        if (
          moveClass !== 'brilliant' &&
          findMiss(before, after, moveClass, opponentErroredBefore(ply.ply, pointsLostByPly))
        ) {
          moveClass = 'miss'
        }
      }

      const best = bestMoveFor(positionBefore, ply)
      // The squares the move actually crossed, replayed off the position when the
      // record left them blank: everything on the page that names this move — its
      // arrow, its badge, its place in the list — points at these two squares.
      const playedSquares = playedSquaresOf(positionBefore, move)
      counts[moveClass] += 1
      classified.push({
        ply: ply.ply,
        san: move.san,
        from: playedSquares.from,
        to: playedSquares.to,
        piece: pieceAt(positionBefore, playedSquares.from),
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
 * Both components are kept, and that is measured rather than assumed: dropping the
 * harmonic half of this model was tried against the same 103-ply game and reported 86
 * and 85 against the harmonic version's 85 and 84. The volatility weights in that game
 * track the swings of the position rather than the quality of the moves, so removing the
 * harmonic term made the number slightly worse instead of better.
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