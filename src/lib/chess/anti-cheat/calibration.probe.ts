import {
  assessCalibration,
  warningsPermitted,
  MIN_ANALYSED_GAMES,
  MIN_AGREEING_SIGNALS,
  MAX_SIGNAL_RATE
} from './calibration'
import { scoreSignals, verdictFor, type SignalSet } from './scoring'
import { DEFAULT_SETTINGS } from './store'

/**
 * Checks that the calibration gate cannot be talked into arming early.
 *
 * The gate exists to stop a warning reaching an innocent player. Every case here is
 * a way that could plausibly go wrong, so each asserts the gate closes rather than
 * opens.
 */

let failures = 0
function check(name: string, actual: unknown, expected: unknown) {
  const ok = actual === expected
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: got ${String(actual)}, want ${String(expected)}`)
}

/** A well-calibrated site: lots of analysed games, signals that stay quiet. */
function healthy(overrides: Partial<Parameters<typeof assessCalibration>[0]> = {}) {
  return assessCalibration({
    measuredGames: 500,
    measuredSeats: 1000,
    signalCounts: {
      bimodalPlay: 2,
      steadyThinking: 3,
      playedAboveLevel: 1,
      timeIgnoresComplexity: 4,
      engineLikeAccuracy: 5,
      newAccount: 0,
    },
    armed: true,
    ...overrides,
  })
}

function main() {
  console.log('=== a healthy site passes ===\n')
  const ok = healthy()
  console.log(`measuredGames=${ok.measuredGames} seats=${ok.measuredSeats} rate=${ok.highestSignalRate}`)
  console.log('blockers:', ok.blockers.length === 0 ? 'none' : ok.blockers)
  check('ready', ok.ready, true)
  check('highest signal rate', ok.highestSignalRate, 0.005)
  check('no blockers', ok.blockers.length, 0)

  console.log('\n=== every reason to stay closed ===\n')

  // This is the current state of the deployment: 17 decided games.
  const today = healthy({ measuredGames: 17, measuredSeats: 34 })
  check('too few games is not ready', today.ready, false)
  check('the shortfall is reported', today.gamesNeeded, MIN_ANALYSED_GAMES - 17)
  check('thirty games is the bar', MIN_ANALYSED_GAMES, 30)
  check('it says why', today.blockers.some((b) => b.includes('needed before')), true)

  // Disarmed, however much data exists. This is the shipped default.
  const disarmed = healthy({ armed: false })
  check('disarmed is not ready', disarmed.ready, false)
  check('disarmed says so', disarmed.blockers.some((b) => b.includes('Arming is off')), true)

  // The dangerous one: enough games, armed, but a signal that fires on honest play.
  // This is what a mis-set threshold looks like in practice.
  const noisy = healthy({
    signalCounts: {
      bimodalPlay: 0,
      steadyThinking: 0,
      playedAboveLevel: 0,
      timeIgnoresComplexity: 0,
      // 8% of measured seats raise this. Threshold is 7%.
      engineLikeAccuracy: 80,
      newAccount: 0,
    },
  })
  console.log(`  worst signal rate: ${((noisy.highestSignalRate ?? 0) * 100).toFixed(2)}%`)
  check('a noisy signal blocks readiness', noisy.ready, false)
  check('it names the rate', noisy.blockers.some((b) => b.includes('measured seats')), true)

  // No measurements at all: a firing rate cannot be assumed to be zero.
  const unmeasured = healthy({ signalCounts: null })
  check('unmeasured is not ready', unmeasured.ready, false)
  check('unknown rate is stated', unmeasured.blockers.some((b) => b.includes('No signal')), true)

  // Games but no per-signal data. Safe answer, not a pass.
  const partial = assessCalibration({
    measuredGames: 500,
    measuredSeats: 1000,
    signalCounts: null,
    armed: true,
  })
  check('games without signal data do not pass', partial.ready, false)

  // One seat firing in 1000 is 0.1% per seat. Dividing by 500 games would report
  // 0.2%, and a count of 50 would report 10% instead of the true 5%.
  const perSeat = healthy({
    signalCounts: {
      bimodalPlay: 0,
      steadyThinking: 0,
      playedAboveLevel: 50,
      timeIgnoresComplexity: 0,
      engineLikeAccuracy: 0,
      newAccount: 0,
    },
  })
  check('the rate denominator is seats', perSeat.highestSignalRate, 0.05)
  check('five percent of seats passes', perSeat.ready, true)

  // A game-derived count must never pass off two-seat rates.
  const inconsistent = healthy({ measuredGames: 1000, measuredSeats: 1000 })
  check('inconsistent seat count blocks the gate', inconsistent.ready, false)

  console.log('\n=== arming intent does not override the data ===\n')

  const { permitted, reason } = warningsPermitted(DEFAULT_SETTINGS, ok)
  console.log(`  permitted=${permitted} reason=${reason}`)
  check('a healthy report is still refused while disarmed', permitted, false)

  const armedNoisy = warningsPermitted({ ...DEFAULT_SETTINGS, armed: true }, noisy)
  console.log(`  permitted=${armedNoisy.permitted} reason=${armedNoisy.reason}`)
  check('armed but uncalibrated is refused', armedNoisy.permitted, false)
  check('it says which blocker applies', armedNoisy.reason.includes('not calibrated'), true)

  const armedHealthy = warningsPermitted({ ...DEFAULT_SETTINGS, armed: true }, ok)
  check('armed and calibrated is permitted', armedHealthy.permitted, true)

  console.log('\n=== the thresholds themselves ===\n')
  check('the bar is 7% of measured seats', MAX_SIGNAL_RATE, 0.07)
  check('two independent signals are required', MIN_AGREEING_SIGNALS, 2)

  const emptySignals: SignalSet = {
    bimodalPlay: false,
    steadyThinking: false,
    timeIgnoresComplexity: false,
    engineLikeAccuracy: false,
    playedAboveLevel: true,
    newAccount: false,
    qualityDeviation: 1.5,
  }
  const unvalidatedSecond: SignalSet = { ...emptySignals, timeIgnoresComplexity: true }
  check(
    'one signal alone is watch, never flagged',
    verdictFor([{ score: 0.6, signals: emptySignals }]),
    'watch'
  )
  check(
    'an unvalidated second signal adds no score',
    scoreSignals(unvalidatedSecond),
    0.6
  )
  check(
    'an unvalidated second signal cannot flag',
    verdictFor([{ score: 0.85, signals: unvalidatedSecond }]),
    'watch'
  )

  console.log('')
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

main()
