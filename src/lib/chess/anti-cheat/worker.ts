import type { GameAnalysis } from './types'
import { analyseGame } from './replay'
import {
  decide,
  detectSignals,
  scoreSignals,
  MIN_QUALITY_SAMPLES,
  type PlayerQualityHistory,
  type SignalSet
} from './scoring'
import type { SideMeasurement } from './types'
import type { Decision, PlayerHistory } from './scoring'
import { readCalibrationReport, warningsPermitted } from './calibration'
import type { AntiCheatSettings } from './store'
import {
  claimQueuedAnalyses,
  completeQueuedAnalysis,
  enqueueAnalysis,
  failQueuedAnalysis,
  insideCooldown,
  noteSuspicion,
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

/**
 * Starts the worker once per process.
 *
 * Guarded by a module-level flag and by `globalThis` so that Next.js's module
 * reloading in development cannot start a second timer on top of the first,
 * which would have two workers claiming the same queue rows.
 */
export function ensureAnalysisWorker(): void {
  // Kept as a no-op on purpose, and this is the second time this has been found.
  //
  // An interval that drains the queue every fifteen seconds is correct on a long-lived
  // server and does nothing on a serverless one, where the instance is frozen as soon as
  // the response is returned and the timer never fires again. Games were queued and never
  // analysed; every analysis on record had been produced by running the harness by hand.
  //
  // Draining is now driven by the cron endpoint at /api/chess/analyse, which has a
  // five-minute budget and so actually gets to finish a game. This function stays so the
  // call in recordMove keeps working and nothing in the codebase still believes a timer
  // is doing this work.
  const globals = globalThis as unknown as { antiCheatWorkerStarted?: boolean }
  globals.antiCheatWorkerStarted = true
}

/** Exposed so tests and a manual drain can run the queue on demand. */
/** Exposed so tests and a manual drain can run the queue on demand. */
export function stopAnalysisWorker(): void {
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
/**
 * Analyses one game.
 *
 * `engineDepth` is for the owner's laptop audit, which may search deeper than
 * the server's screening depth; the queue passes nothing and gets the site's
 * setting. Everything else - history, verdicts, warnings - is the same path.
 */
export async function analyseRoom(
  roomId: string,
  options: { engineDepth?: number } = {},
): Promise<AnalysisOutcome> {
  try {
    const settings = await readSettings()
    const game = await readGameForAnalysis(roomId)
    if (!game) {
      await completeQueuedAnalysis(roomId)
      return { roomId, analysed: false, warned: [], reason: 'Game had no moves to analyse.' }
    }
    // Rows queued before bot games were excluded still get drained, but without the
    // engine pass: there is no opponent to judge and the work would be wasted.
    if (game.opponentIsBot) {
      await completeQueuedAnalysis(roomId)
      return { roomId, analysed: false, warned: [], reason: 'Bot game; not judged.' }
    }

    const analysis: GameAnalysis = await analyseGame(game, {
      engineDepth: options.engineDepth ?? settings.engineDepth,
      skipOpeningPlies: settings.skipOpeningPlies,
      minPlies: settings.minPlies
    })

    const sides = await Promise.all([
      resolveSide('white', game.whiteKey, analysis, settings.minBaselineSamples, settings),
      resolveSide('black', game.blackKey, analysis, settings.minBaselineSamples, settings)
    ])

    const verdict = verdictFor([sides[0], sides[1]])

    await writeAnalysis({
      roomId,
      whiteKey: game.whiteKey,
      blackKey: game.blackKey,
      analysis,
      whiteSignals: sides[0].signals,
      blackSignals: sides[1].signals,
      whiteScore: sides[0].score,
      blackScore: sides[1].score,
      verdict,
      deviations: { white: sides[0].deviation, black: sides[1].deviation }
    })

    // A flagged game gives the rating back. The honest opponent keeps the points
    // they lost to a possible engine, and the flagged side's gain is undone too;
    // `void_game_rating` refuses a second void, so a report that already refunded
    // this room is not paid twice.
    if (verdict === 'flagged') {
      try {
        const { refundGameRating } = await import('./containment')
        await refundGameRating(roomId, 'flagged:analysis')
      } catch (error) {
        console.warn('[anti-cheat] could not refund the flagged game', roomId, error)
      }
    }

    // Each seat's game is folded into that player's own history before anything else.
    //
    // This is what the whole deviation signal stands on and it used to be missing: the
    // function was imported and never called, so no player's baseline was ever built,
    // every seat stayed unjudged, and the mark could never appear. Every test passed
    // because each of them supplied its own history rather than reading the stored one.
    //
    // Deliberately outside the armed gate. Disarming stops warnings; it must not stop
    // measurement, or the detector could never accumulate the evidence that would justify
    // arming it.
    for (const side of sides) {
      if (!side.playerKey || !analysis.usable) continue
      try {
        await updatePlayerProfile({
          playerKey: side.playerKey,
          side: side.side,
          signals: side.signalSet,
          tailGap: side.deviation,
          reported: false
        })
      } catch (error) {
        // One player's profile failing must not lose the whole analysis, which is the
        // record the calibration gate later reads.
        console.warn('[anti-cheat] profile update failed', side.playerKey, error)
      }

      // The review mark is display-only and escalates on repetition: an hour the
      // first time, a month once it is a pattern. It is renewed only for evidence
      // the mark itself is meant for (a flagged score or a three-sigma departure),
      // not for every game that happens to sit at one sigma.
      if (side.score < FLAGGED_AT && (side.deviation ?? 0) < 3) continue
      try {
        await noteSuspicion(side.playerKey)
      } catch (error) {
        console.warn('[anti-cheat] could not record the review mark', side.playerKey, error)
      }
    }

    // A browser may have claimed a measurement for this game. Now that the
    // server has its own, the claim is marked against it. This never bans anyone:
    // the rows are what an administrator reads before deciding.
    try {
      const { compareClientAnalyses } = await import('./fair-play')
      await compareClientAnalyses(roomId, {
        verdict,
        moveCount: game.moves.length,
        white: { meanCpLoss: analysis.white.meanCpLoss, deviation: sides[0].deviation },
        black: { meanCpLoss: analysis.black.meanCpLoss, deviation: sides[1].deviation }
      })
    } catch (error) {
      console.warn('[anti-cheat] could not check the browser claim for', roomId, error)
    }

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
  /** The typed signal set, so the write path can read one field by name. */
  signalSet: SignalSet
  /** The measured side, which carries the move quality the profile accumulates. */
  side: SideMeasurement
  score: number
  /**
   * Departure from the player's own move-quality history, in their standard deviations.
   *
   * Null when there was too little history to judge. That null has to survive all the way
   * to storage: a player on their first few games is unjudged rather than clear, and
   * writing zero instead would invent a mark against them.
   */
  deviation: number | null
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
      signalSet: signals,
      side,
      score: scoreSignals(signals),
      deviation: null,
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

  return {
    color,
    playerKey,
    signals: signals as unknown as Record<string, boolean>,
    signalSet: signals,
    side,
    score,
    deviation: signals.qualityDeviation,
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