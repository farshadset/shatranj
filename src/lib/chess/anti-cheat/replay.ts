import { Chess } from 'chess.js'

import { analysePositions, EngineBusyError, engineVariantName } from './engine'
import {
  ANSWER_VERSION,
  readCachedAnswers,
  writeCachedAnswers,
} from '../analysis/engine-answer-store'
import type { EngineAnswer } from '../analysis/engine-answer-store'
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
 * The stored form of the engine's answer for one position.
 *
 * The review itself only reads the move and its score back, but the cache is shared
 * with the pages that show SAN, so an answer written here has to be a whole one: the
 * SAN comes from the position rather than being left blank.
 */
function storedAnswer(
  fen: string,
  move: { uci: string; cp: number; topMoves: Array<{ uci: string; cp: number }> }
): EngineAnswer {
  const sanOf = (uci: string): string => {
    try {
      const moved = new Chess(fen).move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci.slice(4, 5) : undefined,
      })
      return moved?.san ?? ''
    } catch {
      return ''
    }
  }
  return {
    san: sanOf(move.uci),
    uci: move.uci,
    cp: move.cp,
    topMoves: move.topMoves.map((entry) => ({
      san: sanOf(entry.uci),
      uci: entry.uci,
      cp: entry.cp,
    })),
  }
}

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
        engineVariant: engineVariantName(),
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
      // Searched in chunks, and each finished chunk is written to the answer cache
      // before the next one starts: a pass that dies on the day's budget (or a
      // restart) resumes after the last written chunk next time instead of paying
      // for the whole game again. Sixteen positions a chunk keeps the writes down
      // to a handful per game while losing at most one chunk to a failure.
      const CHUNK = 16
      const answers: Array<EngineResult | null> = []
      try {
        for (let start = 0; start < fens.length; start += CHUNK) {
          const chunk = fens.slice(start, start + CHUNK)
          const results = await analysePositions(chunk, engineDepth, multipvWidth, {
            priority: options.priority ?? 'low',
            budgetSeconds: options.engineBudgetSeconds,
          })
          answers.push(...results)
          await writeCachedAnswers(
            chunk.flatMap((fen, index) => {
              const move = results[index]
              return move ? [{ fen, answer: storedAnswer(fen, move) }] : []
            }),
            {
              engineDepth,
              engineVariant: engineVariantName(),
              answerVersion: ANSWER_VERSION,
            }
          )
        }
        return answers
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
