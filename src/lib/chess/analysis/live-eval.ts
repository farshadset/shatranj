import { Chess } from 'chess.js'

import { ChessApiError } from '../api-error'
import { writeCachedAnswer, type EngineAnswer } from './engine-answer-store'
import { readCachedAnswers } from './engine-answer-store'
import { ANSWER_VERSION } from './engine-answer-store'
import { analysePositions, ENGINE_VARIANT_NAME } from '../anti-cheat/engine'
import { readGameForAnalysis } from '../anti-cheat/store'
import { getLiveRoom } from '../live-room-overlay'
import type { EngineResult } from '../anti-cheat/replay-core'
import type { StoredMove } from '../anti-cheat/types'
import {
  buildLiveEval,
  type LiveEval,
  type LiveEvalProvider,
} from './live-eval-core'

/**
 * The server's side of a bot game's live evaluation.
 *
 * The judgement itself is shared with the browser, which runs it on the reader's own
 * worker for both bot and human games. This module is the server path: the route that
 * serves a bot game whose browser cannot run the engine. It refuses a human game,
 * whose live answers stay in the player's browser and whose review the server judges
 * from the stored game instead. What is server-only is where the game and the answers
 * come from: the live room overlay or the database, and the `engine_answers` table.
 */

export type { LiveEval } from './live-eval-core'

/**
 * The bot game as the overlay holds it, shaped like the analyser's game read.
 *
 * Only a live, active room qualifies: once the game has ended the overlay is
 * gone and the database row is complete, so the stored read is the truth again.
 */
function liveGameForBotEval(
  roomId: string,
): { roomId: string; startFen: string; moves: StoredMove[] } | null {
  const live = getLiveRoom(roomId)
  if (!live || live.row.status !== 'active' || live.moveEntries.length === 0) {
    return null
  }
  return {
    roomId: live.row.room_id,
    startFen: live.row.start_fen,
    moves: live.moveEntries.map((entry, index) => ({
      ply: index + 1,
      san: entry.san,
      fromSquare: entry.from,
      toSquare: entry.to,
      createdAt: new Date(entry.createdAt),
      whiteTimeMs: entry.whiteTimeMs,
      blackTimeMs: entry.blackTimeMs,
    })),
  }
}

/** The engine's answer stored in the shape the cache keeps and the review reads. */
function storedAnswer(fen: string, answer: EngineResult): EngineAnswer {
  const sanOf = (uci: string): string => {
    try {
      return new Chess(fen).move(uci)?.san ?? uci
    } catch {
      return uci
    }
  }
  return {
    san: sanOf(answer.uci),
    uci: answer.uci,
    cp: answer.cp,
    topMoves: answer.topMoves.map((entry) => ({
      san: sanOf(entry.uci),
      uci: entry.uci,
      cp: entry.cp,
    })),
  }
}

/**
 * Reads the answers the server already knows and searches the rest.
 *
 * The write happens here rather than in the shared builder because the browser has no
 * `engine_answers` table: its provider writes to local storage instead.
 */
const provider: LiveEvalProvider = {
  read: async (fens, depth) => {
    const cached = await readCachedAnswers(fens, {
      engineDepth: depth,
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
  search: async (fens, depth, width) => {
    const searched = await analysePositions(fens, depth, width)
    await Promise.all(
      fens.map(async (fen, index) => {
        const answer = searched[index]
        if (!answer) return
        await writeCachedAnswer(fen, storedAnswer(fen, answer), {
          engineDepth: depth,
          engineVariant: ENGINE_VARIANT_NAME,
          answerVersion: ANSWER_VERSION,
        })
      }),
    )
    return searched
  },
}

/**
 * Judges one move of a bot game, and stores the positions it asked about.
 *
 * The game is read from the live overlay when the room is held in this process's
 * memory, and from the database otherwise — the same rule the room's other
 * mid-game reads follow, and for the same reason: a checkpointed game's newest
 * moves may not have reached the database yet, and grading a list without them
 * would refuse the very ply the board just played.
 *
 * The snapshot in the browser is not consulted even now: it is the thing being
 * graded, and a client that could send its own move list could ask for the
 * verdict on a game it did not play.
 */
export async function getLiveBotEval(
  roomId: string,
  ply?: number,
): Promise<LiveEval> {
  const game = liveGameForBotEval(roomId) ?? (await readGameForAnalysis(roomId))
  if (!game) {
    throw new ChessApiError(404, 'ROOM_NOT_ANALYSABLE', 'این بازی حرکتی برای ارزیابی ندارد.')
  }

  return buildLiveEval(game, ply, provider)
}
