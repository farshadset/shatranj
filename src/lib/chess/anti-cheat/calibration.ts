import { readSettings, DEFAULT_SETTINGS } from './store'
import type { AntiCheatSettings } from './store'

/**
 * Deciding whether the detector is trustworthy yet.
 *
 * The thresholds in anti_cheat_settings are numbers someone chose. Without a check
 * that the chosen numbers mean anything, arming the detector is an act of faith,
 * and the failure mode is a warning sent to an innocent player who cannot undo it.
 *
 * This is the gate that has to pass first. It answers a narrower question than
 * "is this configuration good": it answers "is there enough measured, clean play in
 * the database to compare a suspicious game against at all". A false-positive rate
 * cannot be estimated without known-clean games, so no threshold can be defended
 * until those exist.
 *
 * The gate deliberately reports what is missing rather than just failing, so an
 * operator can see what to wait for rather than guessing at it.
 */

/**
 * Games needed before any threshold means anything.
 *
 * Thirty rather than the two hundred this started at, because the site plays
 * about 118 games a month. At two hundred the gate would have taken years, and a
 * detector nobody can switch on is a detector nobody is running.
 *
 * Thirty is enough to see whether a signal misbehaves, and the false-positive
 * check below is what keeps that from being a licence to accuse: the threshold is
 * applied against the measured rate rather than against a chosen number.
 */
export const MIN_CLEAN_GAMES = 30

/**
 * How often the strongest single signal may fire on known-clean games.
 *
 * This is the whole safety property: a signal that fires on honest play has no
 * discriminating power, and arming on top of it produces exactly the false
 * accusations the design exists to avoid.
 *
 * Seven percent rather than one because the sample is thirty games, where a single
 * false positive is already 3.3%. At thirty games the honest number is very likely
 * to be zero, and demanding a true zero would be demanding luck rather than
 * measurement.
 *
 * The figure is not only a sample-size concession. It is also the budget the live
 * deviation signal was tuned to: measured on five hundred and ninety-nine real
 * entirely honest player-games, a one-standard-deviation departure fires on four point
 * three percent of them. Sitting under the budget rather than at it means a threshold
 * re-tuned by a later observer can tighten without immediately failing the gate, and a
 * threshold that drifts upward fails loudly instead of quietly accusing people.
 */
export const MAX_CLEAN_SIGNAL_RATE = 0.07

/**
 * How many live signals must fire before anything is said to a player.
 *
 * Two, and it now means two *enabled* signals. Three of the six signals are switched
 * off because real games showed they do not separate anything, and counting a disabled
 * one would let a dead detector manufacture the agreement this rule exists to demand.
 *
 * The rule only bites when something is armed. In its current state the live signals
 * are the within-player deviation, the account's age relative to this site, and the
 * weaker complexity reading, so the realistic path to two is a player whose recent play
 * departs from their own history *and* whose account is young. That is a narrow
 * combination on purpose.
 */
export const MIN_AGREEING_SIGNALS = 2

/**
 * Signals that are enabled and can contribute to a decision.
 *
 * Kept as an explicit list rather than derived from the signal object, because that
 * object still carries the three disabled measurements for the record and their presence
 * in a shape is not the same as their being available to act on. Having one name for the
 * live surface means the tests and the status output can state how narrow it is, which
 * is otherwise invisible from the code: six signals are computed, three are switched
 * off, and two of the remaining three produce nothing.
 */
export const LIVE_SIGNALS = ['playedAboveLevel', 'timeIgnoresComplexity', 'newAccount'] as const

export interface CalibrationReport {
  /** Whether the gate passes and warnings may be issued. */
  ready: boolean
  /** Measured games available to calibrate against. */
  cleanGames: number
  /** Games still needed. */
  gamesNeeded: number
  /** How often the strongest signal fired on known-clean games. */
  falsePositiveRate: number | null
  /** Per-signal rate on clean games, for seeing which one is unreliable. */
  signalRates: Record<string, number> | null
  /** Every reason the gate is closed, so none of them can be missed. */
  blockers: string[]
  /** What to do next, in plain terms. */
  nextStep: string
}

/**
 * Assesses readiness from counts already read from the database.
 *
 * Kept free of I/O so the policy can be tested directly, and so the caller decides
 * how to fetch. The trade-off is that the caller must pass consistent figures; a
 * count of clean games with no per-signal rates is enough to fail the gate, so a
 * partial read still produces a safe answer rather than an unsafe pass.
 */
export function assessCalibration(input: {
  cleanGames: number
  /** Per-signal counts across those clean games. */
  signalCounts?: Record<string, number> | null
  armed: boolean
}): CalibrationReport {
  const { cleanGames, signalCounts, armed } = input
  const blockers: string[] = []

  if (!armed) {
    blockers.push(
      'Arming is off. Every finished game is measured and stored, but nobody is warned.'
    )
  }

  if (cleanGames < MIN_CLEAN_GAMES) {
    blockers.push(
      `Only ${cleanGames} analysed games exist; ${MIN_CLEAN_GAMES} are needed before any threshold can be judged.`
    )
  }

  let falsePositiveRate: number | null = null
  const signalRates: Record<string, number> | null =
    signalCounts && cleanGames > 0
      ? Object.fromEntries(
          Object.entries(signalCounts).map(([name, count]) => [
            name,
            Math.round((count / cleanGames) * 10_000) / 10_000
          ])
        )
      : null

  if (!signalCounts) {
    blockers.push(
      'No signal frequencies have been measured on known-clean games, so the false-positive rate is unknown.'
    )
  } else if (cleanGames > 0) {
    // The worst offender decides. One unreliable signal is enough to make the whole
    // score untrustworthy, because the score is a sum over the signals and a
    // signal that fires on honest play inflates everyone equally.
    const rates = Object.values(signalRates ?? {})
    falsePositiveRate = rates.length > 0 ? Math.max(...rates) : null
    if (falsePositiveRate !== null && falsePositiveRate > MAX_CLEAN_SIGNAL_RATE) {
      blockers.push(
        `At least one signal fires on ${(falsePositiveRate * 100).toFixed(2)}% of clean games, above the ${(
          MAX_CLEAN_SIGNAL_RATE * 100
        ).toFixed(0)}% limit. It cannot be used to accuse anyone yet.`
      )
    }
  }

  const gamesNeeded = Math.max(0, MIN_CLEAN_GAMES - cleanGames)
  const ready = blockers.length === 0

  return {
    ready,
    cleanGames,
    gamesNeeded,
    falsePositiveRate,
    signalRates,
    blockers,
    nextStep: ready
      ? 'Calibrated. Warnings may be issued; keep watching the clean-game rate as play changes.'
      : 'Keep the detector disarmed and let it measure. No warning is issued until this passes.',
  }
}

/**
 * Whether an armed configuration should actually issue warnings.
 *
 * Separate from `armed` on purpose. `armed` says an operator intended warnings on;
 * this says the data supports it. When the two disagree, this wins, because the
 * whole cost of the feature lands on the players who are told about it.
 */
export function warningsPermitted(
  settings: AntiCheatSettings,
  report: CalibrationReport
): { permitted: boolean; reason: string } {
  if (!settings.armed) {
    return { permitted: false, reason: 'Warnings are switched off.' }
  }
  if (!report.ready) {
    return {
      permitted: false,
      reason: `Armed but not calibrated: ${report.blockers[0]}`,
    }
  }
  return { permitted: true, reason: 'Armed and calibrated.' }
}

/** Reads the settings row and produces the report for the current database. */
export async function readCalibrationReport(
  cleanGames: number,
  signalCounts?: Record<string, number> | null
): Promise<CalibrationReport> {
  const settings = await readSettings()
  return assessCalibration({ cleanGames, signalCounts, armed: settings.armed })
}

export { DEFAULT_SETTINGS }