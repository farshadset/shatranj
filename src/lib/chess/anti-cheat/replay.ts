import { analysePositions, EngineBusyError, ENGINE_VARIANT_NAME } from './engine'
import {
  ANSWER_VERSION,
  readCachedAnswers,
} from '../analysis/engine-answer-store'
import {
  analyseGameWith,
  type AnalyseOptions,
  type EngineAnswerProvider,
  type EngineResult,
} from './replay-core'
import type { GameAnalysis, GameForAnalysis } from './types'

/**
 * The server's side of the game analyser.
 *
 * The replay, the measurements and the way an answer is attached to a ply are pure and
 * shared with the browser, which builds the same review for its own bot games. What is
 * server-only is where the answers come from: the shared engine process and the
 * `engine_answers` table. Both are supplied here, so nothing under `replay-core` has to
 * import a module the browser cannot carry.
 */

export {
  DEFAULT_ENGINE_DEPTH,
  DEFAULT_MIN_PLIES,
  DEFAULT_MULTIPV_WIDTH,
  DEFAULT_SKIP_OPENING_PLIES,
  analyseGameWith,
  centipawnLossToElo,
  reconstructPositions,
  summarise,
  terminalEvaluationOf,
} from './replay-core'
export type {
  AnalyseOptions,
  EngineAnswerProvider,
  EngineResult,
} from './replay-core'

/**
 * Analyses one finished game on the server.
 *
 * Degrades rather than fails. If the engine is unavailable the timing and
 * branching measurements are still returned with null engine fields, because
 * those signals need no engine and a missing engine should cost accuracy rather
 * than stop the measurement.
 */
export async function analyseGame(
  game: GameForAnalysis,
  options: AnalyseOptions = {}
): Promise<GameAnalysis> {
  /**
   * The engine's own failure, if it had one.
   *
   * Held rather than thrown so that a game whose moves replayed cleanly is still
   * measured and still reported: everything except the verdicts survives an engine
   * that will not load, and a caller that knows the engine failed can say so instead
   * of reporting a game as having produced no findings.
   */
  let engineFailure: string | null = null

  const provider: EngineAnswerProvider = {
    read: async (fens, engineDepth, multipvWidth) => {
      const cached = await readCachedAnswers(fens, {
        engineDepth,
        engineVariant: ENGINE_VARIANT_NAME,
        answerVersion: ANSWER_VERSION,
      })
      const answers = new Map<string, EngineResult>()
      for (const [fen, answer] of cached) {
        answers.set(fen, {
          uci: answer.uci,
          cp: answer.cp,
          topMoves: answer.topMoves.map(({ uci, cp }) => ({ uci, cp })),
        })
      }
      return answers
    },
    search: async (fens, engineDepth, multipvWidth) => {
      try {
        return await analysePositions(fens, engineDepth, multipvWidth, {
          priority: options.priority ?? 'low',
          budgetSeconds: options.engineBudgetSeconds,
        })
      } catch (error: unknown) {
        if (error instanceof EngineBusyError) throw error
        if (engineFailure === null) {
          engineFailure = error instanceof Error ? error.message : String(error)
        }
        return fens.map(() => null)
      }
    },
    failure: () => engineFailure,
  }

  return analyseGameWith(game, options, provider)
}
