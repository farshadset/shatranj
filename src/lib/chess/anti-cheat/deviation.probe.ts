/**
 * Checks the one signal that real games showed actually works.
 *
 * The within-player departure is now the only enabled signal that measures anything, so
 * its arithmetic gets tested directly rather than through the synthetic corpus, which
 * could not exercise it: there the honest moves were drawn from the engine's own
 * ranking, so there was never a normal game for an abnormal one to stand out from.
 *
 * Cases below use real measured magnitudes from the honest corpus, where per-game mean
 * centipawn loss ranged from about two to seventy-eight.
 */
import {
  DEFAULT_THRESHOLDS,
  MIN_QUALITY_SAMPLES,
  MIN_QUALITY_SPREAD,
  playerQualitySpread,
  qualityDeviation
} from './scoring'
import { foldQuality } from './store'
import type { PlayerQualityHistory } from './scoring'
import type { SideMeasurement } from './types'

let failures = 0

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`PASS  ${label}`)
    return
  }
  failures += 1
  console.log(`FAIL  ${label}${detail ? `: ${detail}` : ''}`)
}

/** A side whose only measurement that matters here is its mean quality. */
function sideWithMean(meanCpLoss: number | null): SideMeasurement {
  return {
    color: 'white',
    plies: [],
    thinkCv: null,
    forcedMoveMs: null,
    branchingMoveMs: null,
    complexityRatio: null,
    timeComplexityCorr: null,
    complexitySpread: null,
    topMoveRate: null,
    meanCpLoss,
    p25Elo: null,
    p50Elo: null,
    p75Elo: null
  }
}

function historyOf(
  mean: number | null,
  m2: number | null,
  samples: number,
  trusted = true
): PlayerQualityHistory {
  return { qualityMean: mean, qualityM2: m2, qualitySamples: samples, qualityTrusted: trusted }
}

console.log('=== folding games into a running spread ===\n')

/**
 * A history at least as long as the live floor.
 *
 * Built by repeating a fixed cycle, so its mean and spread are known in advance and the
 * arithmetic can be checked against exact figures. Length follows the floor rather than
 * being fixed, because a shorter history makes every case return null and the arithmetic
 * goes untested while the probe still reports a result.
 */
function seededHistory(): ReturnType<typeof foldQuality> {
  const cycle = [18, 22, 14, 26, 20]
  const length = Math.max(MIN_QUALITY_SAMPLES, cycle.length) + 1
  let acc: ReturnType<typeof foldQuality> = { mean: null, m2: null, samples: 0 }
  for (let i = 0; i < length; i += 1) {
    acc = foldQuality(acc, cycle[i % cycle.length])
  }
  return acc
}

const folded = seededHistory()
check(
  'every game is counted',
  folded.samples === Math.max(MIN_QUALITY_SAMPLES, 5) + 1,
  `got ${folded.samples}, expected ${Math.max(MIN_QUALITY_SAMPLES, 5) + 1}`
)
const cycle = [18, 22, 14, 26, 20]
const length = Math.max(MIN_QUALITY_SAMPLES, cycle.length) + 1
const values = Array.from({ length }, (_, i) => cycle[i % cycle.length])
const expectedMean = values.reduce((a, b) => a + b, 0) / values.length
const expectedVariance =
  values.reduce((sum, v) => sum + (v - expectedMean) ** 2, 0) / (values.length - 1)

check(
  'the running mean is the true mean',
  Math.abs((folded.mean ?? 0) - expectedMean) < 1e-9,
  `expected ${expectedMean.toFixed(6)}, got ${(folded.mean ?? 0).toFixed(6)}`
)

const spread = playerQualitySpread(historyOf(folded.mean, folded.m2, folded.samples))
check(
  'the spread is the sample standard deviation',
  spread !== null && Math.abs(spread - Math.sqrt(expectedVariance)) < 1e-9,
  `expected ${Math.sqrt(expectedVariance).toFixed(6)}, got ${spread === null ? 'null' : spread.toFixed(6)}`
)

const single = foldQuality({ mean: null, m2: null, samples: 0 }, 20)
check(
  'a single game yields no spread, because one sample has none',
  single.m2 === 0 && playerQualitySpread(historyOf(single.mean, single.m2, 1)) === null
)

check(
  'an unreadable game is skipped rather than counted as perfect play',
  foldQuality(folded, null).samples === folded.samples,
  'a game the analyser could not read is missing information, not perfect play'
)
check(
  'a non-finite reading is skipped too',
  foldQuality(folded, Number.NaN).samples === folded.samples
)

console.log('\n=== judging a game against that history ===\n')

// An average game means a game at this history's own average, so the expectation is
// zero by construction rather than by a round number that happens to be near it.
const normal = qualityDeviation(
  sideWithMean(folded.mean),
  historyOf(folded.mean, folded.m2, folded.samples)
)
check(
  'a game at the player own average is not a departure',
  normal !== null && Math.abs(normal) < 1e-9,
  `got ${normal}`
)

// Two standard deviations below the player's own average, so the case sits clearly past
// the mark rather than near it.
//
// A fixed number of centipawns will not do. Four centipawns happens to be just under one
// standard deviation for this particular history, so a test phrased that way is testing
// arithmetic rather than behaviour and breaks the moment the floor or the cycle changes.
// Expressed in standard deviations it keeps meaning what it says.
const ownSpread =
  playerQualitySpread(historyOf(folded.mean, folded.m2, folded.samples)) ?? 1
const better = qualityDeviation(
  sideWithMean((folded.mean ?? 0) - 2 * ownSpread),
  historyOf(folded.mean, folded.m2, folded.samples)
)
// Two standard deviations gives a departure of exactly two, so the comparison allows for
// floating-point rounding rather than demanding strictly more than the number it just
// constructed.
check(
  'a game two standard deviations better than the player own average is a positive departure',
  better !== null && better >= 2 - 1e-9,
  `got ${better}`
)
check(
  'and it crosses the live threshold',
  better !== null && better >= DEFAULT_THRESHOLDS.minQualityDeviation,
  `got ${better}, threshold ${DEFAULT_THRESHOLDS.minQualityDeviation}`
)

// The other side of the line, which is the case the false-positive budget is spent on.
const justUnder = qualityDeviation(
  sideWithMean(
    (folded.mean ?? 0) - (DEFAULT_THRESHOLDS.minQualityDeviation - 0.1) * ownSpread
  ),
  historyOf(folded.mean, folded.m2, folded.samples)
)
check(
  'a game just short of the threshold does not draw the mark',
  justUnder !== null && justUnder < DEFAULT_THRESHOLDS.minQualityDeviation,
  `got ${justUnder}`
)

const worse = qualityDeviation(sideWithMean((folded.mean ?? 0) + 20), historyOf(folded.mean, folded.m2, folded.samples))
check(
  'a worse game is a negative departure and must not fire',
  worse !== null && worse < -1 && worse < DEFAULT_THRESHOLDS.minQualityDeviation
)

console.log('\n=== refusing to judge when the comparison is not honest ===\n')

check(
  'no history at all means no judgement',
  qualityDeviation(sideWithMean(5), historyOf(null, null, 0, false)) === null
)

check(
  'an untrusted history means no judgement',
  qualityDeviation(sideWithMean(5), historyOf(20, 80, 5, false)) === null
)

check(
  'too few games to have a spread means no judgement',
  qualityDeviation(
    sideWithMean(5),
    historyOf(folded.mean, folded.m2, MIN_QUALITY_SAMPLES - 1)
  ) === null,
  `asked for a judgement with ${MIN_QUALITY_SAMPLES - 1} games against a floor of ${MIN_QUALITY_SAMPLES}`
)

check(
  'an identical history means no scale to judge against',
  // Zero spread would otherwise divide by zero and report an infinite departure.
  qualityDeviation(sideWithMean(5), historyOf(20, 0, 9)) === null
)

check(
  'a game with no measured quality means no judgement',
  qualityDeviation(sideWithMean(null), historyOf(folded.mean, folded.m2, folded.samples)) === null
)

check(
  'the spread floor is what stops the zero-spread case',
  MIN_QUALITY_SPREAD > 0
)

console.log(
  failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`
)
process.exit(failures === 0 ? 0 : 1)
