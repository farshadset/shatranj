/**
 * Guards the thresholds against being "tidied" back into numbers real play never reaches.
 *
 * Every threshold in this detector was once a guess, and each guess turned out to sit
 * outside the range human play actually produces. Checked against a thousand real
 * player-games: a think-time variation threshold of 0.25 sits below the entire honest
 * distribution, whose first percentile is 0.34, and an engine-best-move threshold of
 * 0.95 sits above everybody, honest and cheating alike, because real players already
 * take the engine's first choice about a third of the time.
 *
 * Neither looked wrong. Both were safe, which is worse, because a safe threshold that
 * never fires is a system that reports zero detections and reads as working.
 *
 * These checks pin the measured honest distributions, so changing a threshold into
 * anything no player can reach fails here instead of in production months later.
 */
import { DEFAULT_THRESHOLDS, DISABLED_SIGNALS, signalCounts } from './scoring'
import { MAX_CLEAN_SIGNAL_RATE } from './calibration'

/**
 * Observed on real games, not on the synthetic corpus.
 *
 * These are the numbers a threshold has to stay inside to have any chance of meaning
 * something. Anything above the honest upper bound is unreachable by definition, and
 * anything below the honest lower bound flags ordinary play.
 */
const HONEST = {
  /** thinkCv: 1st percentile across honest player-games. */
  thinkCvMin: 0.34,
  /** thinkCv: median across honest player-games. */
  thinkCvMedian: 1.04,
  /** topMoveRate: 95th percentile across honest player-games. */
  topMoveRateMax: 0.48
} as const

let failures = 0

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`PASS  ${label}`)
    return
  }
  failures += 1
  console.log(`FAIL  ${label}${detail ? `: ${detail}` : ''}`)
}

console.log('=== measured honest bounds, for reference ===\n')
console.log(`  honest thinkCv runs from ${HONEST.thinkCvMin} at the first percentile to ${HONEST.thinkCvMedian} at the median`)
console.log(`  honest topMoveRate reaches ${HONEST.topMoveRateMax} at the ninety-fifth percentile`)
console.log('  any threshold outside those bounds either never fires or flags ordinary play\n')

/**
 * Only a signal that is switched on is required to have a reachable threshold.
 *
 * Scoped this way on purpose: if one of these is ever re-enabled, its check comes back
 * to life and fails until somebody measures a real value for it on this application's
 * own games. A disabled signal's threshold is documentation of what we do not know, and
 * holding it to the standard of a working one would only invite someone to make it look
 * plausible.
 */
if (signalCounts('steadyThinking')) {
  check(
    'the timing threshold is reachable by an honest game',
    DEFAULT_THRESHOLDS.lowThinkCv > HONEST.thinkCvMin,
    `${DEFAULT_THRESHOLDS.lowThinkCv} is below the honest first percentile of ${HONEST.thinkCvMin}, so it can never fire`
  )
  check(
    'the timing threshold is not below every honest game',
    DEFAULT_THRESHOLDS.lowThinkCv < HONEST.thinkCvMedian,
    `${DEFAULT_THRESHOLDS.lowThinkCv} is at or above the honest median, so it would flag ordinary play`
  )
} else {
  console.log('SKIP  timing threshold reachability: the signal is disabled, so it has no threshold to reach')
}

if (signalCounts('engineLikeAccuracy')) {
  check(
    'the engine-agreement threshold is reachable by an honest game',
    DEFAULT_THRESHOLDS.highTopMoveRate <= HONEST.topMoveRateMax,
    `${DEFAULT_THRESHOLDS.highTopMoveRate} is above the honest ninety-fifth percentile of ${HONEST.topMoveRateMax}`
  )
} else {
  console.log('SKIP  engine-agreement reachability: the signal is disabled, so it has no threshold to reach')
}

console.log('\n=== signals that real games showed do not work must stay off ===\n')

for (const name of ['steadyThinking', 'engineLikeAccuracy', 'bimodalPlay'] as const) {
  check(
    `${name} is disabled rather than carrying an unreachable threshold`,
    DISABLED_SIGNALS.has(name),
    'left enabled, it contributes nothing but makes the detector look functional'
  )
}

check(
  'a disabled signal does not count toward agreement',
  // Two enabled signals agreeing must still be two, and three dead ones must not help.
  signalCounts('playedAboveLevel') &&
    signalCounts('newAccount') &&
    !signalCounts('bimodalPlay') &&
    !signalCounts('steadyThinking') &&
    !signalCounts('engineLikeAccuracy')
)

console.log('\n=== the live deviation signal must respect its budget ===\n')

check(
  'the deviation threshold is a positive number of standard deviations',
  DEFAULT_THRESHOLDS.minQualityDeviation > 0
)

// One standard deviation was measured raising the signal on 4.3% of honest games.
check(
  'the deviation threshold is within the false-positive budget',
  DEFAULT_THRESHOLDS.minQualityDeviation >= 1,
  'below one standard deviation flags more honest games than the 7% budget allows'
)

check(
  'the budget is not looser than what the corpus needed',
  MAX_CLEAN_SIGNAL_RATE <= 0.07
)

console.log(
  failures === 0
    ? '\nALL CHECKS PASSED'
    : `\n${failures} CHECK(S) FAILED`
)
process.exit(failures === 0 ? 0 : 1)
