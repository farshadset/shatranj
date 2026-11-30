import { Chess } from 'chess.js'

import { analysePositionsBrowser } from '../browser-engine'
import type { EngineResult } from '../anti-cheat/replay-core'
import type { StoredMove } from '../anti-cheat/types'
import type { RoomSnapshot } from '../types'
import {
  buildLiveEval,
  LIVE_EVAL_DEPTH,
  type LiveEval,
  type LiveEvalProvider,
} from './live-eval-core'
import {
  readCachedBrowserAnswer,
  writeCachedBrowserAnswer,
} from './browser-answer-cache'

/**
 * A live evaluation, run on the reader's own machine.
 *
 * Bot games show the answer on the eval bar while they are played. Human games call
 * this only to fill the answer cache: the room never reads the returned number into
 * its state for them, so nothing on the board shows it. The cached answers are what
 * makes the post-game review construction instead of a second engine pass; the
 * server's anti-cheat pass still reads the stored game, so a player who opens the
 * cache during play is judged by what they actually played.
 *
 * The game is the room's own snapshot. For a human game that snapshot is the server's
 * hydrated state, and the review page reads it from the server again before building,
 * so the moves are not the client's invention.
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
 * Judges one move in the browser.
 *
 * Throws when the browser's engine cannot be reached. For a bot game that is the
 * signal the room uses to ask the server instead; a human game asks the server to
 * fill the review cache without showing the answer, and the next move tries the
 * browser again. The errors are the same `ChessApiError`s the server route throws, so
 * a caller that only wants to know whether an answer arrived can catch all of them
 * the same way.
 */
export function getLiveEvalBrowser(
  snapshot: RoomSnapshot,
  ply?: number,
  depth: number = LIVE_EVAL_DEPTH
): Promise<LiveEval> {
  return buildLiveEval(gameFromSnapshot(snapshot), ply, provider, depth)
}
