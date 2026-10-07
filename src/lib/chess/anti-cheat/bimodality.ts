import type { SideMeasurement } from './types'
import { ENGINE_ELO } from './engine'

// Re-exported so callers have one place to import the engine's strength from.
export { ENGINE_ELO }

/**
 * Detecting engine assistance from a single game, with no history and no profile.
 *
 * The question this answers is deliberately narrow: within one game, did this
 * player's moves fall into two groups, a cluster played at one level and another
 * cluster played far above it? That pattern is what copying moves out of an engine
 * looks like in the numbers, and it is visible without knowing anything about the
 * player beforehand.
 *
 * Why bimodality rather than an average. Measuring how well someone played and
 * comparing it to a single number cannot work, because the moves taken from an
 * engine are counted in that average. A player consulting an engine on a quarter
 * of their moves has their average lifted, and the lift reads as evidence they
 * are simply strong. Splitting the distribution instead leaves the assisted moves
 * visible as their own group even when they are a minority, which is how cheaters
 * actually behave.
 *
 * A strong honest player does not produce two groups. Their moves spread
 * continuously from good to bad, and splitting them anywhere leaves no empty space
 * between the halves.
 */

/** One group of moves in a split. */
interface Cluster {
  values: number[]
  min: number
  max: number
}

/** The best two-group split of a set of ratings, if there is a clear one. */
export interface SplitResult {
  /** The split was good enough to be meaningful. */
  separated: boolean
  /** Gap in Elo between the top of the lower group and the bottom of the upper. */
  gap: number
  /** Median of the lower group, which is the player's own level in this game. */
  lowerMedian: number
  /** Median of the upper group. */
  upperMedian: number
  /** How many moves fell in each group. */
  lowerCount: number
  upperCount: number
}

/**
 * How many moves a group needs before its median means anything.
 *
 * Two rather than four, because of how the split is searched. The routine tries
 * every cut and keeps the widest gap, so both sides must clear this floor: with a
 * floor of four, a nine-ply game could only ever be cut four/five, and a player
 * consulting the engine on two of their nine moves had no reachable split at all.
 * Their two engine moves could not form a group, so the test could never fire on
 * exactly the case it exists for.
 *
 * Two is low enough for a short game and still excludes the single-move artefacts
 * that a one-move "group" would produce.
 */
const MIN_CLUSTER = 2

/** Plies needed before a split is attempted at all. */
const MIN_PLIES_FOR_SPLIT = 6

/**
 * A gap this wide, in Elo, is what counts as two populations rather than one spread.
 *
 * Set wide on purpose. Per-move ratings for one player in one game are noisy by
 * construction, and a tight gap is far more likely to be an accident of the sample
 * than a hidden second population. A false split here would inflate the suspicion
 * of an honest player, which is the failure this design is built to avoid.
 */
export const MIN_SPLIT_GAP = 400

function median(values: number[]): number {
  const sorted = values.slice().sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

/**
 * Finds the split that separates the values most sharply.
 *
 * Every possible cut is tried and the widest gap wins. The gap is measured from the
 * highest value in the lower group to the lowest in the upper group, so it is zero
 * whenever the two groups touch, which is what a single continuous population looks
 * like at every cut.
 */
export function bestSplit(values: number[]): SplitResult {
  const empty: SplitResult = {
    separated: false,
    gap: 0,
    lowerMedian: 0,
    upperMedian: 0,
    lowerCount: 0,
    upperCount: 0,
  }
  if (values.length < MIN_PLIES_FOR_SPLIT) return empty

  const sorted = values.slice().sort((a, b) => a - b)
  let best: SplitResult = empty

  // Every cut between MIN_CLUSTER and the mirror is considered, and the one that best
  // matches the hypothesis is kept rather than the one with the widest gap.
  //
  // Widening the gap alone was wrong, and wrong in a way that hid the case this test
  // exists for. The gap is maximised by isolating the single worst move, so on a
  // selective cheater's game the winning cut was always the one that split off their
  // lone blunder and left six engine-level moves on top. That cut has a real gap and
  // then fails, correctly, the requirement that the higher group be the minority. The
  // genuine two-population split, seven own moves and two engine moves, scored a
  // smaller gap and lost. Measured over the corpus that meant zero of six cheaters
  // detected, while honest players were flagged instead.
  //
  // The scoring below is the shape the hypothesis actually has: a wide gap, and a
  // higher group small enough to be the moves that were not the player's own. Cuts
  // that satisfy both are preferred outright; among those the wider gap wins. A cut
  // that does not satisfy the shape is still recorded, so the reported gap describes
  // the best separation available even when no cut is a minority split.
  let bestMinoritySplit: SplitResult | null = null

  for (let cut = MIN_CLUSTER; cut <= sorted.length - MIN_CLUSTER; cut += 1) {
    const lower = sorted.slice(0, cut)
    const upper = sorted.slice(cut)
    const gap = upper[0] - lower[lower.length - 1]
    const candidate: SplitResult = {
      separated: gap >= MIN_SPLIT_GAP,
      gap,
      lowerMedian: median(lower),
      upperMedian: median(upper),
      lowerCount: lower.length,
      upperCount: upper.length,
    }

    // The higher group has to be the small one, and the low group the large one, since
    // a cheater's own moves are the many and the engine's are the few. Both the upper
    // and lower groups have to be at least MIN_CLUSTER, so a single blunder isolated
    // as its own group cannot qualify.
    const upperIsMinority = candidate.upperCount < sorted.length / 2
    const lowerIsMajority = candidate.lowerCount >= sorted.length / 2
    // Separated as well as minority-shaped.
    //
    // Without this the shape test passes trivially on a single population: cutting a
    // uniform block of identical values anywhere gives two groups of the right sizes
    // and a gap of zero, which then beats the genuinely separated alternative. On a
    // strong player's game of fifty-five good moves and five blunders that returned a
    // gap-zero split through the middle of the good moves and reported the player as
    // having no readable level at all.
    if (candidate.separated && upperIsMinority && lowerIsMajority) {
      if (!bestMinoritySplit || candidate.gap > bestMinoritySplit.gap) {
        bestMinoritySplit = candidate
      }
    }

    if (gap > best.gap) best = candidate
  }

  return bestMinoritySplit ?? best
}

/** One side's bimodality reading. */
export interface BimodalityResult {
  /** The moves split into two clearly separated groups. */
  bimodal: boolean
  /** Width of the empty space between the two groups, in Elo. */
  gap: number
  /** The player's own level, taken from the larger group. */
  ownLevel: number | null
  /** Typical level of the smaller, higher group. */
  upperLevel: number | null
  /** Share of moves in the higher group. */
  upperShare: number | null
}

/**
 * Reads one side's moves as either one population or two.
 *
 * The player's level is reported from the lower group rather than as a summary of
 * the whole game, which is the whole point: the lower group is the part of their
 * play that was genuinely theirs.
 */
export function analyseBimodality(
  side: SideMeasurement,
  engineElo: number
): BimodalityResult {
  const values = side.plies
    .map((ply) => ply.plyElo)
    .filter((value): value is number => value !== null)

  if (values.length < MIN_PLIES_FOR_SPLIT) {
    return {
      bimodal: false,
      gap: 0,
      ownLevel: side.p25Elo,
      upperLevel: null,
      upperShare: null,
    }
  }

  const split = bestSplit(values)
  if (!split.separated) {
    return {
      bimodal: false,
      gap: split.gap,
      ownLevel: side.p25Elo,
      upperLevel: null,
      upperShare: null,
    }
  }

  // Which of the two groups is the player's own play?
  //
  // It is the larger one, and this matters: the two groups are a set of high
  // values and a set of low values, and reading the level off whichever sits lower
  // would call a handful of blunders the player's real strength. A game where the
  // player is accurate throughout and blunders once looks identical in shape to one
  // where they blunder throughout and are accurate once.
  //
  // Cheaters consult the engine for a minority of moves, so their honest moves are
  // the larger group and the engine moves the smaller, higher one. Choosing by size
  // is therefore what tells the two cases apart, and it is why the check below also
  // requires the higher group to be the small one.
  const lowerIsLarger = split.lowerCount >= split.upperCount
  const ownLevel = lowerIsLarger ? split.lowerMedian : split.upperMedian
  const upperLevel = lowerIsLarger ? split.upperMedian : split.lowerMedian
  const upperCount = lowerIsLarger ? split.upperCount : split.lowerCount

  // The higher group has to look like the engine rather than merely be better than
  // the player's own, and it has to be the minority. Both conditions are needed: a
  // handful of excellent moves in an otherwise ordinary game is good form, and a
  // large group of engine-level moves is a different signal that the timing side
  // catches, not this one.
  const upperLooksLikeEngine = upperLevel >= engineElo * 0.9
  const upperIsMinority = upperCount < values.length / 2

  return {
    bimodal: upperLooksLikeEngine && upperIsMinority,
    gap: split.gap,
    ownLevel,
    upperLevel,
    upperShare: upperCount / values.length,
  }
}

/**
 * A plain description of the spread, for a reviewer looking at the detail.
 *
 * Not part of any decision. It exists so the stored analysis says what the
 * distribution looked like, so a threshold can later be argued about with evidence
 * rather than with opinion.
 */
export function describeSpread(values: number[]): {
  min: number
  p25: number
  median: number
  p75: number
  max: number
} | null {
  if (values.length === 0) return null
  const sorted = values.slice().sort((a, b) => a - b)
  const at = (fraction: number) =>
    sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1))]
  return {
    min: sorted[0],
    p25: at(0.25),
    median: median(sorted),
    p75: at(0.75),
    max: sorted[sorted.length - 1],
  }
}