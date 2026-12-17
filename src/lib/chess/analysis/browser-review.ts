import { Chess } from 'chess.js'

import type { PlayableGame } from '@/lib/history/game-loader'
import { analysePositionsBrowser } from '../browser-engine'
import { buildReview } from '../anti-cheat/review'
import { analyseGameWith, type EngineResult } from '../anti-cheat/replay-core'
import type { GameForAnalysis, SideMeasurement, StoredMove } from '../anti-cheat/types'
import type { RoomSnapshot } from '../types'
import type { GameAnalysis } from './types'
import {
  buildWireAnalysis,
  type ReviewOutcome,
  type WireSeat,
} from './review-mapping'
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
 * Imported games take the same path. The page has already fetched the game from the
 * history endpoint, which is the authority on what this reader may see; the browser
 * only replays that record, so a review costs no server engine time.
 *
 * The caller falls back to the server route when the browser's engine cannot run. That
 * is not a degraded path with a different answer: the engine build and the depth are
 * the same, and `buildWireAnalysis` is the function the server uses too.
 */

export function gameFromSnapshot(snapshot: RoomSnapshot): GameForAnalysis {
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
 * The seconds a PGN's TimeControl tag declares, read as the site's own minutes when
 * short.
 *
 * Kept in step with the history endpoint's copy: the browser review has to measure
 * think time from the same clock the server would, or a game reviewed here and there
 * would disagree about how long its moves took.
 */
function timeControlMsOf(control: string | null): number {
  if (!control) return 0
  const [base, increment] = control.split('+').map((part) => Number(part.trim()))
  if (!Number.isFinite(base) || base <= 0) return 0
  // A base above ninety can only be seconds: the site stores minutes, every PGN stores
  // seconds, and no playable clock is longer than an hour and a half in minutes.
  const baseSeconds = base > 90 ? base : base * 60
  return baseSeconds * 1000
}

function historyGameForAnalysis(
  game: PlayableGame,
  gameKey: string,
): GameForAnalysis {
  const playedAt = game.header.date ? new Date(game.header.date) : new Date()
  return {
    roomId: gameKey,
    startFen: game.startFen,
    // The squares are left empty rather than guessed: the analyser replays the SAN
    // list itself, and a replayed move knows its own squares better than a parse the
    // loader never made.
    moves: game.moves.map((move, index) => ({
      ply: index + 1,
      san: move.san,
      fromSquare: '',
      toSquare: '',
      // A provider's PGN carries no per-move stamp, so every move borrows the game's
      // own date; the analyser reads the clocks first and this socket is only a
      // fallback.
      createdAt: playedAt,
      whiteTimeMs: move.whiteTimeMs ?? 0,
      blackTimeMs: move.blackTimeMs ?? 0,
    })),
    whiteKey: null,
    blackKey: null,
    whiteName: game.header.white,
    blackName: game.header.black,
    opponentIsBot: false,
    timeControlMs: timeControlMsOf(game.header.timeControl),
    incrementMs: 0,
  }
}

function seatsFromHistory(game: PlayableGame): {
  white: WireSeat
  black: WireSeat
} {
  return {
    white: {
      name: game.header.white,
      playerId: null,
      // An imported game has no site profile behind its seat, so the history endpoint
      // has no rating to attach either; the header's Elo is the provider's, not ours.
      rating: null,
      isBot: false,
      botRating: null,
    },
    black: {
      name: game.header.black,
      playerId: null,
      rating: null,
      isBot: false,
      botRating: null,
    },
  }
}

function outcomeOfHistory(game: PlayableGame): ReviewOutcome {
  // A provider's PGN is all there is: its result header decides the outcome, and the
  // draw case is the one whose reason matters. The history endpoint says the same.
  const result = game.header.result ?? ''
  if (result === '1-0') return { status: 'checkmate', winner: 'white' }
  if (result === '0-1') return { status: 'checkmate', winner: 'black' }
  return { status: 'draw', winner: null }
}

/**
 * Runs the browser engine over one game and shapes the answer like the server's.
 *
 * Shared by the room snapshot and the imported record so the two paths cannot drift:
 * both measure every ply, build the same review and hand it to the same wire mapper.
 */
export interface BrowserReviewMeasurement {
  analysis: GameAnalysis
  /** The measured half-sides, which the anti-cheat claim is built from. */
  white: SideMeasurement
  black: SideMeasurement
}

/**
 * Waits until the tab is visible again.
 *
 * A review is background work: while the reader is on another tab the engine
 * should not keep a phone warm. Resolves at once when the tab is already visible.
 */
function whenVisible(): Promise<void> {
  if (typeof document === 'undefined' || document.visibilityState === 'visible') {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return
      document.removeEventListener('visibilitychange', onVisibility)
      resolve()
    }
    document.addEventListener('visibilitychange', onVisibility)
  })
}

/**
 * Yields to the page before the next batch of positions.
 *
 * The engine runs in a worker, but assembling the review and its render still
 * compete with the page on the main thread; an idle slot (with a short timeout so
 * a busy page cannot starve the review) keeps the visible tab responsive.
 */
function whenIdle(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  const idleWindow = window as Window & {
    requestIdleCallback?: (
      callback: () => void,
      options?: { timeout: number }
    ) => number
  }
  if (typeof idleWindow.requestIdleCallback === 'function') {
    return new Promise((resolve) => {
      idleWindow.requestIdleCallback!(() => resolve(), { timeout: 500 })
    })
  }
  return new Promise((resolve) => {
    window.setTimeout(resolve, 16)
  })
}

async function reviewInBrowser(input: {
  game: GameForAnalysis
  gameKey: string
  outcome: ReviewOutcome
  seats: { white: WireSeat; black: WireSeat }
  engineDepth: number
}): Promise<BrowserReviewMeasurement> {
  const { game, gameKey, outcome, seats, engineDepth } = input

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
        await whenVisible()
        await whenIdle()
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

  return {
    analysis: buildWireAnalysis(
      gameKey,
      outcome,
      analysis,
      review,
      game.moves.length,
      seats
    ),
    white: analysis.white,
    black: analysis.black,
  }
}

/**
 * Builds the review of a finished game from the room snapshot.
 */
export async function buildBrowserReview(
  snapshot: RoomSnapshot,
  engineDepth: number
): Promise<GameAnalysis> {
  return (await buildBrowserReviewWithMeasurement(snapshot, engineDepth)).analysis
}

/**
 * The room review plus the measured sides.
 *
 * The analysis page uses this so the anti-cheat claim it sends is built from the
 * same engine pass the reader is already paying for, rather than searching twice.
 */
export async function buildBrowserReviewWithMeasurement(
  snapshot: RoomSnapshot,
  engineDepth: number
): Promise<BrowserReviewMeasurement> {
  return reviewInBrowser({
    game: gameFromSnapshot(snapshot),
    gameKey: snapshot.roomId,
    outcome: snapshot,
    seats: seatsFromSnapshot(snapshot),
    engineDepth,
  })
}

/**
 * Builds the review of an imported game in the reader's browser.
 *
 * The game is the one the history endpoint returned for this reader, so the browser
 * reviews a record the server has already authorised; only the engine work moves.
 * Rejects on the same terms as `buildBrowserReview`, so the page can fall back to the
 * server route.
 */
export async function buildBrowserHistoryReview(
  game: PlayableGame,
  gameKey: string,
  engineDepth: number
): Promise<GameAnalysis> {
  return (
    await reviewInBrowser({
      game: historyGameForAnalysis(game, gameKey),
      gameKey,
      outcome: outcomeOfHistory(game),
      seats: seatsFromHistory(game),
      engineDepth,
    })
  ).analysis
}
