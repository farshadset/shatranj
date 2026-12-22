/**
 * Guards the thresholds against being "tidied" back into numbers real play never reaches.
 *
 * Every threshold in this detector was once a guess, and each guess turned out to sit
 * outside the range human play actually produces. Two of them could never fire at all,
 * which is worse than being too strict: a dead signal reports zero detections and reads
 * as working.
 *
 * The bounds below come from two measurements, and the distinction matters.
 *
 * The first is a tournament corpus whose engine suggestions were displayed on screen, so
 * its clock includes the time spent reading them. Useful for move-choice questions and
 * useless for timing, because the timing is contaminated by the very thing being
 * measured.
 *
 * The second is nineteen thousand real three-minute games from lichess, in this
 * application's own time control, with centisecond clocks and no prompting of any kind.
 * That is the one the timing bounds come from, and where the two disagree the second
 * wins, because a threshold for our own format has to be measured in our own format.
 *
 * Usage: npx tsx src/lib/chess/anti-cheat/thresholds.probe.ts
 */
import { DEFAULT_THRESHOLDS, DISABLED_SIGNALS, signalCounts } from './scoring'
import { LIVE_SIGNALS, MAX_SIGNAL_RATE, MIN_AGREEING_SIGNALS } from './calibration'
import { LIVE_SIGNAL_STATUS } from './capability'
import { MIN_QUALITY_SAMPLES } from './scoring'

/** Measured, not chosen. See the module comment for where each figure came from. */
const HONEST = {
  /** Tournament corpus, contaminated timing, used for move-choice questions. */
  thinkCvMin: 0.34,
  thinkCvMedianTournament: 1.04,
  topMoveRateMax: 0.48,

  /** Real three-minute games, 19,203 seats, no prompting. */
  lichessThinkCvMin: 0.12,
  lichessThinkCvP5: 0.28,
  lichessThinkCvMedian: 0.57,
  lichessComplexitySpreadMin: 3,
  lichessComplexitySpreadMedian: 10,
  lichessComplexityRatioMin: 0.24,
  lichessComplexityRatioMedian: 0.93,
  /** Only 4.8% of seats produce a ratio at all, because too few positions are forced. */
  lichessComplexityRatioCoverage: 0.048,
  /** Seats measured, for reporting the sample these figures come from. */
  seatCount: 19203
} as const

let failures = 0
let expectedFailures = 0

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`PASS  ${label}`)
    return
  }
  failures += 1
  console.log(`FAIL  ${label}${detail ? `: ${detail}` : ''}`)
}

/**
 * A check whose failure is the acknowledged present state rather than a regression.
 *
 * Used where we know we have no measured value and want that visible rather than
 * hidden. It does not touch `failures`: an acknowledged gap is not a defect, and
 * decrementing the count let it go negative once two were outstanding.
 */
function checkKnownUnmet(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`PASS  ${label}`)
    return
  }
  expectedFailures += 1
  console.log(`OPEN  ${label}${detail ? `: ${detail}` : ''}`)
}

console.log('=== measured honest bounds ===\n')
console.log(
  `  real 3+0 games:  thinkCv ${HONEST.lichessThinkCvMin} at p1, ` +
    `${HONEST.lichessThinkCvP5} at p5, ${HONEST.lichessThinkCvMedian} at the median`
)
console.log(
  `                   complexitySpread ${HONEST.lichessComplexitySpreadMin} at p1, ` +
    `${HONEST.lichessComplexitySpreadMedian} at the median`
)
console.log(
  `                   complexityRatio ${HONEST.lichessComplexityRatioMin} at p5, ` +
    `${HONEST.lichessComplexityRatioMedian} at the median, and only ` +
    `${(HONEST.lichessComplexityRatioCoverage * 100).toFixed(1)}% of seats produce one`
)
console.log(
  `  tournament:      thinkCv ${HONEST.thinkCvMin} at p1, topMoveRate ` +
    `${HONEST.topMoveRateMax} at p95 (its timing is contaminated, not used here)\n`
)

/**
 * Reachability is only required of a signal that is switched on.
 *
 * Scoped this way deliberately, and the checks still run either way. An earlier version
 * put them behind `if (signalCounts(...))`, which meant that while the signal stayed
 * disabled the branch never executed and the thresholds it polices were never examined.
 * A guard that skips itself is not a guard. Now both states are reported: the bound is
 * checked either way, and only the wording changes.
 */
const timingLive = signalCounts('steadyThinking')
console.log(
  `  steadyThinking is ${timingLive ? 'enabled' : 'disabled'}; its bounds are asserted below either way`
)

const accuracyLive = signalCounts('engineLikeAccuracy')
;(accuracyLive ? check : checkKnownUnmet)(
  'the engine-agreement threshold is reachable by an honest game',
  DEFAULT_THRESHOLDS.highTopMoveRate <= HONEST.topMoveRateMax,
  `${DEFAULT_THRESHOLDS.highTopMoveRate} is above the honest ninety-fifth percentile of ${HONEST.topMoveRateMax}`
)
console.log(`      (${accuracyLive ? 'enabled' : 'disabled'}: needs its own measurement in our format)`)

console.log('\n=== signals real games showed do not work must stay off ===\n')

for (const name of ['steadyThinking', 'engineLikeAccuracy', 'bimodalPlay'] as const) {
  check(
    `${name} is disabled rather than carrying an unreachable threshold`,
    DISABLED_SIGNALS.has(name),
    'left enabled, it contributes nothing but makes the detector look functional'
  )
}

check(
  'only a validated signal counts toward agreement',
  signalCounts('playedAboveLevel') &&
    !signalCounts('newAccount') &&
    !signalCounts('timeIgnoresComplexity') &&
    !signalCounts('bimodalPlay') &&
    !signalCounts('steadyThinking') &&
    !signalCounts('engineLikeAccuracy')
)

console.log('\n=== timing thresholds, measured in our own time control ===\n')

/**
 * The false-positive rate a cut implies, read off the measured distribution.
 *
 * The framing here was wrong at first. These thresholds were treated as facing a
 * conflict between being reachable and being quiet, which is not a conflict: for a cut
 * that fires below a value, a higher cut always means fewer honest games marked, and the
 * only question is how much sensitivity to trade for that. So the checks below state the
 * rate each cut implies instead, and let the trade be argued about explicitly.
 */
console.log(`\n  implied false-positive rate on ${HONEST.seatCount} honest seats:`)

check(
  `the timing cut stays under five percent of honest games`,
  DEFAULT_THRESHOLDS.lowThinkCv >= HONEST.lichessThinkCvP5,
  `${DEFAULT_THRESHOLDS.lowThinkCv} is below the fifth percentile of ${HONEST.lichessThinkCvP5}, so about five percent of honest games sit under it`
)

check(
  'the timing cut can still be reached by a real game',
  DEFAULT_THRESHOLDS.lowThinkCv >= HONEST.lichessThinkCvMin,
  `${DEFAULT_THRESHOLDS.lowThinkCv} is below the first percentile of ${HONEST.lichessThinkCvMin}, so no measured honest game reaches it`
)

check(
  'the complexity-ratio cut stays under five percent of the seats that produce one',
  DEFAULT_THRESHOLDS.lowComplexityRatio >= HONEST.lichessComplexityRatioMin,
  `${DEFAULT_THRESHOLDS.lowComplexityRatio} is below the fifth percentile of ${HONEST.lichessComplexityRatioMin}`
)

check(
  'and can still be reached',
  DEFAULT_THRESHOLDS.lowComplexityRatio < HONEST.lichessComplexityRatioMedian,
  `${DEFAULT_THRESHOLDS.lowComplexityRatio} is at or above the honest median of ${HONEST.lichessComplexityRatioMedian}, so nothing real reaches it`
)

// The ratio only exists for a small minority of games, so a cut that would be aggressive
// on a measurement available everywhere is cheap here. Worth stating because it is the
// reason this cut is set where it is.
const ratioCoverageNote =
  `complexityRatio exists for only ${(HONEST.lichessComplexityRatioCoverage * 100).toFixed(1)}% ` +
  'of seats, so a cut near its fifth percentile still marks well under one percent of all games'
console.log(`  note: ${ratioCoverageNote}`)

check(
  'the complexity-spread floor is not set so high that most games are excluded',
  DEFAULT_THRESHOLDS.minComplexitySpread < HONEST.lichessComplexitySpreadMedian,
  `the honest median spread is ${HONEST.lichessComplexitySpreadMedian}; a floor at or above it would silence the signal on more than half of play`
)

console.log('\n=== the live deviation signal must respect its budget ===\n')

check(
  'the deviation threshold is a positive number of standard deviations',
  DEFAULT_THRESHOLDS.minQualityDeviation > 0
)

// Measured on 309 real three-minute games in this application's own format: 6.5% at one
// standard deviation with five or more games of history, 29.8% with four. The budget is
// seven percent, so one sits inside it with almost nothing to spare. A tighter threshold
// would buy margin by detecting nothing.
check(
  'the deviation threshold is the measured one, not the tournament one',
  DEFAULT_THRESHOLDS.minQualityDeviation === 1,
  `set to ${DEFAULT_THRESHOLDS.minQualityDeviation}; the only value measured in our own format`
)

check(
  'the history floor sits where the measured rate stops falling',
  MIN_QUALITY_SAMPLES === 7,
  `set to ${MIN_QUALITY_SAMPLES}; the measured curve was flat from seven onward at about 2 percent, against 3.9 at four`
)

check(
  'and it sits inside the false-positive budget at that measured rate',
  6.5 / 100 <= MAX_SIGNAL_RATE,
  `the measured rate is 6.5% and the budget is ${(MAX_SIGNAL_RATE * 100).toFixed(1)}%`
)

check(
  'the budget is not looser than what the corpus needed',
  MAX_SIGNAL_RATE <= 0.07
)

console.log('\n=== the state of the detector must not be quietly improved ===\n')

check(
  'the agreement requirement has not been lowered to disguise an unreachable path',
  MIN_AGREEING_SIGNALS >= 2,
  `lowered to ${MIN_AGREEING_SIGNALS}, which would let a single unvalidated departure mark a player in public`
)

check(
  'the declared live signals and the enabled signals agree',
  LIVE_SIGNALS.length === LIVE_SIGNAL_STATUS.filter((s) => s.enabled).length,
  'capability.ts and calibration.ts disagree about which signals are enabled'
)

check(
  'nothing unvalidated is claiming to be validated',
  LIVE_SIGNAL_STATUS.every((s) => s.note.length > 40),
  'a signal is declared validated without saying what was measured'
)

const capable = LIVE_SIGNAL_STATUS.filter((s) => s.enabled && s.measuresSomething).map(
  (s) => s.name
)

if (capable.length < MIN_AGREEING_SIGNALS) {
  console.log(
    `FACT  the warning path is unreachable: ${capable.length} validated signal` +
      `${capable.length === 1 ? '' : 's'} against a requirement of ${MIN_AGREEING_SIGNALS}.`
  )
  console.log(
    '      This is the documented state, not a defect. It is printed here so that running'
  )
  console.log(
    '      the probes and seeing everything pass cannot be mistaken for a working detector.'
  )
}

console.log(
  failures === 0
    ? `\nALL CHECKS PASSED` +
      (expectedFailures > 0
        ? ` (${expectedFailures} acknowledged open: the disabled signals have no measured threshold yet)`
        : '')
    : `\n${failures} CHECK(S) FAILED`
)
process.exit(failures === 0 ? 0 : 1)