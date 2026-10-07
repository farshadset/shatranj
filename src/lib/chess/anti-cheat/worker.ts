import type { GameAnalysis } from './types'
import { analyseGame } from './replay'
import {
  decide,
  detectSignals,
  scoreSignals,
  MIN_QUALITY_SAMPLES,
  type PlayerQualityHistory
} from './scoring'
import type { Decision, PlayerHistory } from './scoring'
import { readCalibrationReport, warningsPermitted } from './calibration'
import type { AntiCheatSettings } from './store'
import {
  claimQueuedAnalyses,
  completeQueuedAnalysis,
  enqueueAnalysis,
  failQueuedAnalysis,
  insideCooldown,
  readCleanGameCounts,
  readCleanSignalCounts,
  readGameForAnalysis,
  readHistory,
  EMPTY_QUALITY,
  readSettings,
  updatePlayerProfile,
  writeAnalysis
} from './store'

/**
 * The background analyser.
 *
 * This is where a finished game becomes a decision about a player. Nothing here
 * runs in a request: finish_game has already committed the result and told the
 * winner, and this drains a queue afterwards. Under the pm2 deployment the Node
 * process is long-lived, so the worker is an in-process timer that keeps the
 * engine warm and picks up whatever has queued, including a backlog left by a
 * restart.
 */

/** Whether a warning was actually issued, for the caller's log line. */
export interface AnalysisOutcome {
  roomId: string
  analysed: boolean
  warned: string[]
  reason?: string
}

let draining = false
let timer: ReturnType<typeof setInterval> | null = null

/**
 * Starts the worker once per process.
 *
 * Guarded by a module-level flag and by `globalThis` so that Next.js's module
 * reloading in development cannot start a second timer on top of the first,
 * which would have two workers claiming the same queue rows.
 */
export function ensureAnalysisWorker(): void {
  const globals = globalThis as unknown as { antiCheatWorkerStarted?: boolean }
  if (globals.antiCheatWorkerStarted) return
  globals.antiCheatWorkerStarted = true

  // A long interval rather than a tight loop: analysis is a background cost paid
  // on the same machine as live games, and a burst of finished games should not
  // be allowed to starve the request path.
  timer = setInterval(() => {
    void drainAnalysisQueue()
  }, 15_000)

  // Never hold the process open for this timer alone. pm2 should be able to shut
  // down promptly rather than waiting out an interval.
  if (typeof timer.unref === 'function') timer.unref()
}

/** Exposed so tests and a manual drain can run the queue on demand. */
export function stopAnalysisWorker(): void {
  if (timer) clearInterval(timer)
  timer = null
  const globals = globalThis as unknown as { antiCheatWorkerStarted?: boolean }
  globals.antiCheatWorkerStarted = false
}

/**
 * Queues a finished game.
 *
 * Best effort by design: a failure here must never propagate into the code that
 * records a result, because a game that has already been won must not be rolled
 * back because the anti-cheat queue was unavailable.
 */
export async function queueAnalysis(roomId: string): Promise<void> {
  try {
    await enqueueAnalysis(roomId)
    ensureAnalysisWorker()
  } catch (error) {
    console.warn('[anti-cheat] could not queue analysis for', roomId, error)
  }
}

/** Processes whatever is waiting. Safe to call concurrently; the work is once. */
export async function drainAnalysisQueue(limit = 4): Promise<AnalysisOutcome[]> {
  if (draining) return []
  draining = true
  try {
    const roomIds = await claimQueuedAnalyses(limit)
    const outcomes: AnalysisOutcome[] = []
    for (const roomId of roomIds) {
      outcomes.push(await analyseRoom(roomId))
    }
    return outcomes
  } finally {
    draining = false
  }
}

/**
 * Analyses one game and folds the result into both players' histories.
 *
 * Both sides are recorded even when neither looks suspicious. The clean games are
 * what a future calibration is built from, so storing only the flagged ones would
 * destroy the reference the thresholds need.
 */
export async function analyseRoom(roomId: string): Promise<AnalysisOutcome> {
  try {
    const settings = await readSettings()
    const game = await readGameForAnalysis(roomId)
    if (!game) {
      await completeQueuedAnalysis(roomId)
      return { roomId, analysed: false, warned: [], reason: 'Game had no moves to analyse.' }
    }

    const analysis: GameAnalysis = await analyseGame(game, {
      engineDepth: settings.engineDepth,
      skipOpeningPlies: settings.skipOpeningPlies,
      minPlies: settings.minPlies
    })

    const sides = await Promise.all([
      resolveSide('white', game.whiteKey, analysis, settings.minBaselineSamples, settings),
      resolveSide('black', game.blackKey, analysis, settings.minBaselineSamples, settings)
    ])

    await writeAnalysis({
      roomId,
      whiteKey: game.whiteKey,
      blackKey: game.blackKey,
      analysis,
      whiteSignals: sides[0].signals,
      blackSignals: sides[1].signals,
      whiteScore: sides[0].score,
      blackScore: sides[1].score,
      verdict: verdictFor([sides[0], sides[1]]),
      tailGaps: { white: sides[0].tailGap, black: sides[1].tailGap }
    })

    // The gate is consulted here rather than trusting `armed` alone. An operator can
    // arm the detector at any time, including while the database still holds too
    // little clean play to justify it, and warnings must not go out on the strength
    // of that intent alone.
    const calibration = await readCalibrationReport(
      await readCleanGameCounts(),
      await readCleanSignalCounts()
    )
    const permission = warningsPermitted(settings, calibration)

    const warned: string[] = []
    if (analysis.usable && permission.permitted) {
      for (const side of sides) {
        if (!side.playerKey || !side.history) continue
        if (side.decision?.action !== 'warn') continue
        if (insideCooldown(side.history, settings.warningCooldownDays)) continue
        await issueWarning(side.playerKey, roomId)
        warned.push(side.playerKey)
      }
    }

    if (settings.armed && !permission.permitted) {
      console.warn('[anti-cheat] warnings suppressed:', permission.reason)
    }

    await completeQueuedAnalysis(roomId)
    return { roomId, analysed: analysis.usable, warned }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    try {
      await failQueuedAnalysis(roomId, message)
    } catch {
      // Failing to record the failure loses the retry counter but not the row,
      // which the attempt limit was only there to eventually retire.
    }
    console.warn('[anti-cheat] analysis failed for', roomId, message)
    return { roomId, analysed: false, warned: [], reason: message }
  }
}

interface ResolvedSide {
  color: 'white' | 'black'
  playerKey: string | null
  signals: Record<string, boolean>
  score: number
  tailGap: number | null
  history: Awaited<ReturnType<typeof readHistory>> | null
  decision: Decision | null
}

/** Reads a player's history, measures their side, and decides what to do. */
async function resolveSide(
  color: 'white' | 'black',
  playerKey: string | null,
  analysis: GameAnalysis,
  minBaselineSamples: number,
  settings: AntiCheatSettings
): Promise<ResolvedSide> {
  const side = analysis[color]
  if (!playerKey) {
    const signals = detectSignals(side, null, undefined, {
      quality: {
        qualityMean: EMPTY_QUALITY.mean,
        qualityM2: EMPTY_QUALITY.m2,
        qualitySamples: EMPTY_QUALITY.samples,
        qualityTrusted: false
      }
    })
    return {
      color,
      playerKey: null,
      signals: signals as unknown as Record<string, boolean>,
      score: scoreSignals(signals),
      tailGap: null,
      history: null,
      decision: null
    }
  }

  const stored = await readHistory(playerKey)

  // The player's own move-quality history, which is what the deviation signal is
  // measured against. Trust is derived from the setting rather than stored, for the
  // same reason it is for the rating baseline: the bar can move, and a stored verdict
  // would not move with it.
  const quality: PlayerQualityHistory = {
    qualityMean: stored.quality.mean,
    qualityM2: stored.quality.m2,
    qualitySamples: stored.quality.samples,
    qualityTrusted:
      stored.quality.mean !== null &&
      stored.quality.samples >= Math.max(MIN_QUALITY_SAMPLES, minBaselineSamples)
  }

  const signals = detectSignals(side, null, undefined, { quality })
  const score = scoreSignals(signals)

  // Trust is derived here rather than stored, because the threshold that defines
  // it is a setting and can change after the fact.
  const playerHistory: PlayerHistory = {
    baselineElo: stored.baselineElo,
    baselineSamples: stored.baselineSamples,
    flaggedPlays: stored.flaggedPlays,
    reportsReceived: stored.reportsReceived,
    baselineTrusted: stored.baselineSamples >= minBaselineSamples && stored.baselineElo !== null
  }

  const decision = decide({
    history: playerHistory,
    signals,
    minAgreeingSignals: settings.minAgreeingSignals,
    minGamesFlagged: settings.minGamesFlagged
  })

  // The departure from the player's own average, in their own units of variation.
  // Stored so a reviewer can see the size of it rather than only whether it crossed.
  const tailGap = signals.qualityDeviation

  return {
    color,
    playerKey,
    signals: signals as unknown as Record<string, boolean>,
    score,
    tailGap,
    history: stored,
    decision
  }
}

/**
 * A game is worth a human's attention only above these scores.
 *
 * These are on the 0-1 scale and deliberately sit high. A single strong signal
 * cannot reach the flagged band on its own: the largest single weight is 0.3, so
 * reaching 0.6 already required at least two, and reaching 0.6 is where a game
 * first becomes reviewable rather than merely recorded.
 *
 * `watch` is not an accusation. It is the queue for a human to look, and it does
 * not notify anybody.
 */
const FLAGGED_AT = 0.6
const WATCH_AT = 0.35

function verdictFor(sides: [ResolvedSide, ResolvedSide]): 'clean' | 'watch' | 'flagged' {
  const max = Math.max(...sides.map((side) => side.score))
  if (max >= FLAGGED_AT) return 'flagged'
  if (max >= WATCH_AT) return 'watch'
  return 'clean'
}

/**
 * Writes the warning.
 *
 * Notifications are keyed by profile id, and a guest has no profile row, so a
 * guest can only be recorded rather than told. That asymmetry is unavoidable
 * without inventing a profile for every anonymous client, and it is the safe
 * direction: fewer people warned, none warned falsely.
 */
async function issueWarning(playerKey: string, roomId: string): Promise<void> {
  // Imported here rather than at the top so that a store failure is attributed to
  // the worker rather than preventing it from loading at all.
  const { noteWarning } = await import('./store')
  const { notifyPlayer } = await import('./notify')
  await noteWarning(playerKey)
  await notifyPlayer(playerKey, roomId)
}