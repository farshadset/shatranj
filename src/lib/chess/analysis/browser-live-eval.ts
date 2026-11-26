import { Chess } from 'chess.js'

import { analysePositionsBrowser } from '../browser-engine'
import type { EngineResult } from '../anti-cheat/replay-core'
import type { StoredMove } from '../anti-cheat/types'
import type { RoomSnapshot } from '../types'
import {
  buildLiveBotEval,
  type LiveBotEval,
  type LiveEvalProvider,
} from './live-eval-core'
import {
  readCachedBrowserAnswer,
  writeCachedBrowserAnswer,
} from './browser-answer-cache'

/**
 * A bot game's live evaluation, run on the reader's own machine.
 *
 * Only bot games come here. A human opponent's browser is not a place to run an engine
 * during a live game: the analysis is one DevTools window away from the player it is
 * grading. The room checks the opponent before calling this, and falls back to the
 * server route when the browser cannot run the engine.
 *
 * The game is the room's own snapshot, which is safe for a bot game: the star award is
 * still decided by the server from the stored game, and this number is only what the
 * reader is shown while playing.
 */

function gameFromSnapshot(
  snapshot: RoomSnapshot
): { roomId: string; startFen: string; moves: StoredMove[] } {
  return {
    roomId: snapshot.roomId,
    // Every room this project creates starts from the standard position; the snapshot
    // does not carry a start FEN, and a bot game is never created from another one.
    startFen: new Chess().fen(),
    moves: snapshot.moves.map((move, index) => ({
      ply: index + 1,
      san: move.san,
      fromSquare: move.from,
      toSquare: move.to,
      createdAt: new Date(move.createdAt),
      whiteTimeMs: move.whiteTimeMs,
      blackTimeMs: move.blackTimeMs,
    })),
  }
}

const provider: LiveEvalProvider = {
  read: async (fens, depth, width) => {
    const answers = new Map<string, EngineResult>()
    for (const fen of fens) {
      const answer = readCachedBrowserAnswer(fen, depth, width)
      if (answer) answers.set(fen, answer)
    }
    return answers
  },
  search: async (fens, depth, width) => {
    const searched = await analysePositionsBrowser(fens, depth, width)
    searched.forEach((answer, index) => {
      if (answer) writeCachedBrowserAnswer(fens[index], depth, answer)
    })
    return searched
  },
}

/**
 * Judges one move of a bot game in the browser.
 *
 * Throws when the browser's engine cannot be reached, which is the signal the room
 * uses to ask the server instead. The errors are the same `ChessApiError`s the server
 * route throws, so a caller that only wants to know whether an answer arrived can catch
 * all of them the same way.
 */
export function getLiveBotEvalBrowser(
  snapshot: RoomSnapshot,
  ply?: number
): Promise<LiveBotEval> {
  return buildLiveBotEval(gameFromSnapshot(snapshot), ply, provider)
}
