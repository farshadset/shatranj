import {
  nextWarningGapDays,
  insideCooldown,
  daysUntilNextWarning,
  WARNING_GAP_DAYS
} from './store'
import type { StoredHistory } from './store'

/**
 * Checks the widening gap between warnings.
 *
 * The case that matters is a player who keeps being warned: the gap has to widen,
 * or the banner becomes something they scroll past and stops reading.
 */

const DAY_MS = 86_400_000

function historyAt(warningsIssued: number, daysAgoWarned: number): StoredHistory {
  return {
    baselineElo: 1200,
    baselineSamples: 10,
    flaggedPlays: 5,
    reportsReceived: 0,
    warningsIssued,
    quality: { mean: null, m2: null, samples: 0 },
    lastWarnedAt: new Date(Date.now() - daysAgoWarned * DAY_MS),
    suspicionMarks: 0,
    suspicionMarkedUntil: null,
  }
}

let failures = 0
function check(name: string, actual: unknown, expected: unknown) {
  const ok = actual === expected
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: got ${String(actual)}, want ${String(expected)}`)
}
function assert(name: string, condition: boolean) {
  if (!condition) failures += 1
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}`)
}

function main() {
  console.log('=== the ladder ===\n')
  check('first warning waits 3 days', nextWarningGapDays(0), 3)
  check('second waits 7 days', nextWarningGapDays(1), 7)
  check('third waits 14 days', nextWarningGapDays(2), 14)
  check('fourth waits 30 days', nextWarningGapDays(3), 30)
  check('fifth waits 90 days', nextWarningGapDays(4), 90)
  // Off the end: stays at the longest gap rather than wrapping back to 3 days.
  check('sixth also waits 90 days', nextWarningGapDays(5), 90)
  check('tenth also waits 90 days', nextWarningGapDays(10), 90)
  console.log(`  ladder: ${WARNING_GAP_DAYS.join(' → ')} days`)

  console.log('\n=== the gap actually widens ===\n')
  const gaps = [0, 1, 2, 3, 4].map(nextWarningGapDays)
  const widening = gaps.every((gap, index) => index === 0 || gap > gaps[index - 1])
  assert('each step is longer than the last', widening)
  assert('never narrows again after the ladder ends',
    nextWarningGapDays(50) === nextWarningGapDays(4))

  console.log('\n=== a warning is suppressed only inside its own gap ===\n')

  // A player holding 1 issued warning is inside the 7-day gap.
  check('1 day into the 7-day gap, inside', insideCooldown(historyAt(1, 1), 30), true)
  check('6 days into the 7-day gap, inside', insideCooldown(historyAt(1, 6), 30), true)
  check('7 days into the 7-day gap, outside', insideCooldown(historyAt(1, 7), 30), false)

  // Holding 2 issued: the 14-day gap. Three days in would have been outside the
  // previous gap, which is the widening doing its job.
  check('3 days into the 14-day gap, inside', insideCooldown(historyAt(2, 3), 30), true)
  check('13 days into the 14-day gap, inside', insideCooldown(historyAt(2, 13), 30), true)
  check('14 days into the 14-day gap, outside', insideCooldown(historyAt(2, 14), 30), false)

  // Holding 3 issued: the 30-day gap.
  check('7 days into the 30-day gap, inside', insideCooldown(historyAt(3, 7), 30), true)
  check('30 days into the 30-day gap, outside', insideCooldown(historyAt(3, 30), 30), false)

  // Holding 4 issued: the 90-day gap.
  check('30 days into the 90-day gap, inside', insideCooldown(historyAt(4, 30), 30), true)
  check('90 days into the 90-day gap, outside', insideCooldown(historyAt(4, 90), 30), false)

  // Fifth and beyond: 90 days.
  check('89 days after the fifth, still inside', insideCooldown(historyAt(5, 89), 30), true)
  check('90 days after the fifth, outside', insideCooldown(historyAt(5, 90), 30), false)

  console.log('\n=== never warned ===\n')
  const never: StoredHistory = { ...historyAt(0, 0), lastWarnedAt: null }
  check('a player never warned is not on cooldown', insideCooldown(never, 30), false)
  check('their next warning is immediate', daysUntilNextWarning(never), 0)

  console.log('\n=== countdown for an admin view ===\n')
  // Holding 1 issued means the next gap is 7 days.
  check('1 day into a 7-day gap leaves 6', daysUntilNextWarning(historyAt(1, 1)), 6)
  check('6 days into a 7-day gap leaves 1', daysUntilNextWarning(historyAt(1, 6)), 1)
  check('7 days into a 7-day gap leaves 0', daysUntilNextWarning(historyAt(1, 7)), 0)
  // Holding 2 issued means the next gap is 14.
  check('1 day into a 14-day gap leaves 13', daysUntilNextWarning(historyAt(2, 1)), 13)
  // Never negative, even when the gap has long passed.
  check('past the gap never goes negative', daysUntilNextWarning(historyAt(1, 99)), 0)

  console.log('\n=== the configured cooldown cannot override the ladder ===\n')
  // The settings row still carries warning_cooldown_days. If it could widen or
  // narrow the gap, the ladder would stop being the thing that governs.
  check('a configured 0 does not suppress warnings', insideCooldown(historyAt(1, 0), 0), true)
  // With 1 issued the ladder says 7 days, so 5 days in is inside and 8 is outside.
  // Neither depends on the configured number.
  check('a configured 9999 does not shorten the 7-day gap',
    insideCooldown(historyAt(1, 5), 9999), true)
  check('a configured 9999 does not lengthen the 7-day gap',
    insideCooldown(historyAt(1, 8), 9999), false)
  check('a configured 9999 does not lengthen the 14-day gap',
    insideCooldown(historyAt(2, 10), 9999), true)

  console.log('')
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

main()