import { Chess } from 'chess.js'

import { analysePositionsBrowser } from '../browser-engine'
import { buildReview } from '../anti-cheat/review'
import { analyseGameWith, type EngineResult } from '../anti-cheat/replay-core'
import type { GameForAnalysis, StoredMove } from '../anti-cheat/types'
import type { RoomSnapshot } from '../types'
import type { GameAnalysis } from './types'
import { buildWireAnalysis, type WireSeat } from './review-mapping'
import {
  readCachedBrowserAnswer,
  writeCachedBrowserAnswer,
} from './browser-answer-cache'

/**
 * Builds a finished game's review in the reader's browser.
 *
 * This is the Self-Analysis half of the chess.com model: a game the reader played is
 * replayed and measured on their own machine, from the answers the live cache already
 * collected, so opening the review costs nothing on the server and nothing to wait
 * for. A human game's move list comes from the server's snapshot, which the page
 * fetched before calling this, so the client is not the authority on what was played;
 * the server's anti-cheat pass reads the stored game independently.
 *
 * The caller falls back to the server route when the browser's engine cannot run. That
 * is not a degraded path with a different answer: the engine build and the depth are
 * the same, and `buildWireAnalysis` is the function the server uses too.
 */

function gameFromSnapshot(snapshot: RoomSnapshot): GameForAnalysis {
  const moves: StoredMove[] = snapshot.moves.map((move, index) => ({
    ply: index + 1,
    san: move.san,
    fromSquare: move.from,
    toSquare: move.to,
    createdAt: new Date(move.createdAt),
    whiteTimeMs: move.whiteTimeMs,
    blackTimeMs: move.blackTimeMs,
  }))

  return {
    roomId: snapshot.roomId,
    // Every room this project creates starts from the standard position.
    startFen: new Chess().fen(),
    moves,
    whiteKey: null,
    blackKey: null,
    whiteName: snapshot.players.white?.name ?? null,
    blackName: snapshot.players.black?.name ?? null,
    opponentIsBot: Boolean(
      snapshot.players.white?.isBot || snapshot.players.black?.isBot,
    ),
    timeControlMs: snapshot.timeControlMs,
    incrementMs: snapshot.incrementMs,
  }
}

function seatsFromSnapshot(snapshot: RoomSnapshot): {
  white: WireSeat
  black: WireSeat
} {
  const white = snapshot.players.white
  const black = snapshot.players.black
  return {
    white: {
      name: white?.name ?? null,
      playerId: white?.id ?? null,
      // The snapshot carries no rating. The review's numbers are about the play, and
      // a missing rating is decoration, not a reason to wait for another request.
      rating: null,
      isBot: white?.isBot ?? false,
      botRating: white?.botRating ?? null,
    },
    black: {
      name: black?.name ?? null,
      playerId: black?.id ?? null,
      rating: null,
      isBot: black?.isBot ?? false,
      botRating: black?.botRating ?? null,
    },
  }
}

/**
 * Builds the review of a finished game from the room snapshot.
 *
 * Rejects when the browser's engine cannot answer, so the caller can fall back to the
 * server with one catch. A review with no engine is still a review of the timing, but
 * the page is better served by the server's answer in that case, because the server's
 * engine may be working even when this device's cannot.
 */
export async function buildBrowserReview(
  snapshot: RoomSnapshot,
  engineDepth: number
): Promise<GameAnalysis> {
  const game = gameFromSnapshot(snapshot)

  const analysis = await analyseGameWith(
    game,
    {
      // Every position is scored, including the opening, exactly as the server's
      // review does: the opening is part of the game and is labelled Book rather than
      // dropped.
      skipOpeningPlies: 0,
      minPlies: 1,
      engineDepth,
    },
    {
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
      failure: () => null,
    }
  )

  const review = buildReview(
    analysis,
    game.startFen,
    game.moves.map((move) => ({
      san: move.san,
      fromSquare: move.fromSquare,
      toSquare: move.toSquare,
    })),
    { white: game.whiteName, black: game.blackName }
  )

  if (!review.available) {
    // Rejecting rather than returning the timing-only review is what lets the page
    // ask the server, whose engine may be working when this device's is not. The
    // caller catches this and falls back; a resolved unavailable review would leave
    // the reader with no verdicts and no second attempt.
    throw new Error(
      analysis.skippedReason ?? 'the browser engine produced no verdicts',
    )
  }

  return buildWireAnalysis(
    snapshot.roomId,
    snapshot,
    analysis,
    review,
    game.moves.length,
    seatsFromSnapshot(snapshot)
  )
}
