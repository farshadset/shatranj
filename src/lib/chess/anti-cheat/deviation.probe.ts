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

const folded = [18, 22, 14, 26, 20].reduce<ReturnType<typeof foldQuality>>(
  (acc, value) => foldQuality(acc, value),
  { mean: null, m2: null, samples: 0 }
)
check('every game is counted', folded.samples === 5, `got ${folded.samples}`)
check(
  'the running mean is the true mean',
  Math.abs((folded.mean ?? 0) - 20) < 1e-9,
  `expected 20, got ${folded.mean}`
)

// Sample variance of [18, 22, 14, 26, 20] is 20, so M2 = 4 * 20 = 80.
const spread = playerQualitySpread(historyOf(folded.mean, folded.m2, folded.samples))
check(
  'the spread is the sample standard deviation',
  spread !== null && Math.abs(spread - Math.sqrt(20)) < 1e-9,
  `expected ${Math.sqrt(20)}, got ${spread}`
)

const single = foldQuality({ mean: null, m2: null, samples: 0 }, 20)
check(
  'a single game yields no spread, because one sample has none',
  single.m2 === 0 && playerQualitySpread(historyOf(single.mean, single.m2, 1)) === null
)

check(
  'an unreadable game is skipped rather than counted as perfect play',
  foldQuality(folded, null).samples === 5
)
check(
  'a non-finite reading is skipped too',
  foldQuality(folded, Number.NaN).samples === 5
)

console.log('\n=== judging a game against that history ===\n')

// Spread here is about 4.47, so one standard deviation is roughly 4.5 centipawns better.
const normal = qualityDeviation(sideWithMean(20), historyOf(folded.mean, folded.m2, 5))
check(
  'an average game is not a departure',
  normal !== null && Math.abs(normal) < 0.01,
  `got ${normal}`
)

const better = qualityDeviation(sideWithMean(12), historyOf(folded.mean, folded.m2, 5))
check(
  'a markedly better game is a positive departure',
  better !== null && better > 1,
  `got ${better}`
)
check(
  'and it crosses the live threshold',
  better !== null && better >= DEFAULT_THRESHOLDS.minQualityDeviation
)

const worse = qualityDeviation(sideWithMean(40), historyOf(folded.mean, folded.m2, 5))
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
    historyOf(20, 0, MIN_QUALITY_SAMPLES - 1)
  ) === null
)

check(
  'an identical history means no scale to judge against',
  // Zero spread would otherwise divide by zero and report an infinite departure.
  qualityDeviation(sideWithMean(5), historyOf(20, 0, 9)) === null
)

check(
  'a game with no measured quality means no judgement',
  qualityDeviation(sideWithMean(null), historyOf(folded.mean, folded.m2, 5)) === null
)

check(
  'the spread floor is what stops the zero-spread case',
  MIN_QUALITY_SPREAD > 0
)

console.log(
  failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`
)
process.exit(failures === 0 ? 0 : 1)
