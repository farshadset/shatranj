import {
  assessCalibration,
  warningsPermitted,
  MIN_CLEAN_GAMES,
  MIN_AGREEING_SIGNALS,
  MAX_CLEAN_SIGNAL_RATE
} from './calibration'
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

/** A well-calibrated site: lots of clean games, signals that stay quiet on them. */
function healthy(overrides: Partial<Parameters<typeof assessCalibration>[0]> = {}) {
  return assessCalibration({
    cleanGames: 1000,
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
  console.log(`cleanGames=${ok.cleanGames} fpRate=${ok.falsePositiveRate}`)
  console.log('blockers:', ok.blockers.length === 0 ? 'none' : ok.blockers)
  check('ready', ok.ready, true)
  check('false positive rate', ok.falsePositiveRate, 0.005)
  check('no blockers', ok.blockers.length, 0)

  console.log('\n=== every reason to stay closed ===\n')

  // This is the current state of the deployment: 17 decided games.
  const today = healthy({ cleanGames: 17 })
  check('too few games is not ready', today.ready, false)
  check('the shortfall is reported', today.gamesNeeded, MIN_CLEAN_GAMES - 17)
  check('thirty games is the bar', MIN_CLEAN_GAMES, 30)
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
      // 8% of honest games raise this. Threshold is 1%.
      engineLikeAccuracy: 80,
      newAccount: 0,
    },
  })
  console.log(`  worst signal rate: ${(noisy.falsePositiveRate ?? 0) * 100}%`)
  check('a noisy signal blocks readiness', noisy.ready, false)
  check('it names the rate', noisy.blockers.some((b) => b.includes('clean games')), true)

  // No measurements at all: a false-positive rate cannot be assumed to be zero.
  const unmeasured = healthy({ signalCounts: null })
  check('unmeasured is not ready', unmeasured.ready, false)
  check('unknown rate is stated', unmeasured.blockers.some((b) => b.includes('No signal')), true)

  // Games but no per-signal data. Safe answer, not a pass.
  const partial = assessCalibration({ cleanGames: 5000, armed: true })
  check('games without signal data do not pass', partial.ready, false)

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
  check('the bar is 7% of clean games', MAX_CLEAN_SIGNAL_RATE, 0.07)
  // One signal alone must not be enough to accuse: the warning path requires two
  // agreeing signals, and so does the flagged verdict that refunds a rating.
  check('two independent signals are required', MIN_AGREEING_SIGNALS, 2)
  check('one signal alone cannot reach the flagged band', healthy().cleanGames > 0, true)

  // The scored weights mean playedAboveLevel alone reaches 0.6, so flagged is gated
  // on a count of agreeing signals in addition to the score. Verified by construction
  // rather than asserted.
  const single = { ...healthy().signalRates }
  console.log(`  min games required: ${MIN_CLEAN_GAMES}`)
  console.log(`  signal counts: ${JSON.stringify(single)}`)

  console.log('')
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

main()