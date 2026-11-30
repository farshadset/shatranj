import { Chess } from 'chess.js'

import { ChessApiError } from '../api-error'
import {
  classifyByExpectedPoints,
  expectedWinChance,
  type MoveClass,
} from '../anti-cheat/classes'
import {
  reconstructPositions,
  terminalEvaluationOf,
  type EngineResult,
} from '../anti-cheat/replay-core'
import type { GameForAnalysis } from '../anti-cheat/types'
import type { PlayerColor } from '../types'
import { evaluationInWhiteFrame } from './engine-opinion'
import { DEFAULT_REVIEW_DEPTH } from '../review-depth'

/**
 * The live evaluation of a game, with the engine kept behind an interface.
 *
 * The server asks the shared engine and writes the answers to `engine_answers`; the
 * browser asks its own worker and keeps them in local storage. The arithmetic — which
 * position was before the move, what the move cost, which class it falls in — is the
 * same in both places, so it lives here and neither runtime has to reimplement it.
 *
 * Bot games draw this number on the eval bar as they are played. Human games run it
 * only to fill the browser's answer cache: the result is never put in the room's
 * state, so nothing on the board can show it, and the review that opens from the
 * analysis page is built from the same answers. That does not make the cache secret
 * from the player — it is their own browser — which is why the server's anti-cheat
 * pass still reads the stored game and judges it independently.
 */

/**
 * The depth and width used for a live evaluation.
 *
 * The depth is the review's default, so the answers written here are the answers the
 * post-game review reads back when it opens at that depth. The width is what a review
 * needs to rank a move, not the ten lines the analysis page shows: four is the
 * smallest answer that can say whether the played move was the engine's first choice.
 */
export const LIVE_EVAL_DEPTH = DEFAULT_REVIEW_DEPTH
export const LIVE_EVAL_WIDTH = 4

/** Where a live evaluation's answers come from. */
export interface LiveEvalProvider {
  read(fens: string[], depth: number, width: number): Promise<Map<string, EngineResult>>
  /**
   * Searches the missing positions and persists what it found.
   *
   * Persisting is the provider's job because the two runtimes keep their answers in
   * different places; the caller has already paid for the search either way, and a
   * search that is not written down is a search the next move pays for again.
   */
  search(fens: string[], depth: number, width: number): Promise<Array<EngineResult | null>>
}

export interface LiveEval {
  roomId: string
  /** The 1-based ply this answer is about. */
  ply: number
  totalPlies: number
  /**
   * The position after the move, from White's side.
   *
   * This is what the eval bar is drawn with: the same frame as the analysis page's
   * bar, so the two pages cannot give the same position two directions.
   */
  evaluationCp: number
  /** The position before the move, from White's side. */
  evalBeforeCp: number
  bestMoveSan: string
  bestMoveUci: string
  played: {
    san: string
    color: PlayerColor
    class: MoveClass
    expectedPointsLost: number
    cpLoss: number
    isBestMove: boolean
  }
}

/** The best move in the notation the page reads moves in. */
function sanOf(fen: string, uci: string): string {
  try {
    return new Chess(fen).move(uci)?.san ?? uci
  } catch {
    return uci
  }
}

/**
 * Reads the answers already known, then searches only the positions that are missing.
 *
 * A live call normally has one new position: the one the board just reached. The
 * position before it was the position after the previous move, and therefore an
 * answer the previous call already wrote down. That is what makes the whole feature
 * cost one search per move rather than a second review at the end.
 */
async function ensureAnswers(
  fens: string[],
  provider: LiveEvalProvider,
  depth: number = LIVE_EVAL_DEPTH
): Promise<Map<string, EngineResult>> {
  const unique = [...new Set(fens)]
  const answers = await provider.read(unique, depth, LIVE_EVAL_WIDTH)
  const missing = unique.filter((fen) => {
    const answer = answers.get(fen)
    return !answer || answer.topMoves.length < LIVE_EVAL_WIDTH
  })

  if (missing.length === 0) return answers

  let searched: Array<EngineResult | null>
  try {
    searched = await provider.search(missing, depth, LIVE_EVAL_WIDTH)
  } catch (error: unknown) {
    throw new ChessApiError(
      503,
      'LIVE_REVIEW_UNAVAILABLE',
      error instanceof Error
        ? `موتور تحلیل پاسخ نداد: ${error.message}`
        : 'موتور تحلیل پاسخ نداد.',
    )
  }

  missing.forEach((fen, index) => {
    const answer = searched[index]
    if (answer) answers.set(fen, answer)
  })

  return answers
}

/**
 * Judges one move of a game.
 *
 * The game is whatever the caller replayed. The server reads it from the live overlay
 * or the database, which is the authority; the browser reads it from its own snapshot,
 * which is safe because the review page reads the room again from the server before
 * building, and the server's anti-cheat pass judges the stored game regardless of what
 * this browser cached.
 *
 * `ply` is the move the caller saw land. It is not always the newest one: the bot
 * moves 700ms after the player, and the room's review request can arrive after
 * that reply. Grading "whatever is latest" would silently grade the bot's move
 * and never answer for the player's, so the caller names the ply it asked about
 * and the server refuses one the game does not have yet.
 */
export async function buildLiveEval(
  game: Pick<GameForAnalysis, 'roomId' | 'startFen' | 'moves'>,
  ply: number | undefined,
  provider: LiveEvalProvider,
  depth: number = LIVE_EVAL_DEPTH
): Promise<LiveEval> {
  if (game.moves.length === 0) {
    throw new ChessApiError(404, 'ROOM_NOT_ANALYSABLE', 'این بازی حرکتی برای ارزیابی ندارد.')
  }

  const replay = reconstructPositions(game.startFen, game.moves)
  if (!replay) {
    throw new ChessApiError(409, 'GAME_NOT_REPLAYABLE', 'حرکت‌های این بازی قابل بازپخش نیستند.')
  }

  if (ply !== undefined) {
    if (!Number.isInteger(ply) || ply < 1) {
      throw new ChessApiError(400, 'BAD_PLY', 'شماره حرکت نامعتبر است.')
    }
    if (ply > game.moves.length) {
      // The client saw the move optimistically, before the write that records it.
      // Answering for the previous move would be exactly the wrong move's verdict.
      throw new ChessApiError(409, 'PLY_NOT_RECORDED', 'این حرکت هنوز ثبت نشده است.')
    }
  }

  const index = ply === undefined ? game.moves.length - 1 : ply - 1
  const beforeFen = replay.positions[index].fenBefore
  // The position after a move is the next move's "before", and for the last move it is
  // the final position the replay already carries.
  const afterFen =
    index === game.moves.length - 1
      ? replay.finalFen
      : replay.positions[index + 1].fenBefore
  const terminalCp = terminalEvaluationOf(afterFen)

  const answers = await ensureAnswers(
    terminalCp === null ? [beforeFen, afterFen] : [beforeFen],
    provider,
    depth
  )
  const before = answers.get(beforeFen)
  if (!before) {
    throw new ChessApiError(503, 'LIVE_REVIEW_UNAVAILABLE', 'ارزیابی این حرکت ممکن نشد.')
  }

  const afterCp = terminalCp ?? answers.get(afterFen)?.cp
  if (afterCp === null || afterCp === undefined) {
    throw new ChessApiError(503, 'LIVE_REVIEW_UNAVAILABLE', 'ارزیابی این حرکت ممکن نشد.')
  }

  const beforeTurn = new Chess(beforeFen).turn()
  const afterTurn = new Chess(afterFen).turn()
  const played = game.moves[index]
  const playedUci = `${played.fromSquare}${played.toSquare}`.toLowerCase()

  const matchesPlayed = (uci: string) => uci.toLowerCase().slice(0, 4) === playedUci
  const playedIndex = before.topMoves.findIndex((entry) => matchesPlayed(entry.uci))
  const best = before.topMoves[0] ?? { uci: before.uci, cp: before.cp }
  const playedCp = playedIndex >= 0 ? before.topMoves[playedIndex].cp : best.cp
  const cpLoss = Math.max(0, Math.round(best.cp - playedCp))
  const isBestMove = matchesPlayed(before.uci)

  // The evaluation after the move is from the opponent's side, so it is negated to
  // ask how much winning chance the mover kept. The sign is the whole comparison:
  // without it a move that gave away a rook reads as a gain.
  const pointsLost = Math.max(
    0,
    expectedWinChance(best.cp) - expectedWinChance(-afterCp),
  )

  return {
    roomId: game.roomId,
    ply: index + 1,
    totalPlies: game.moves.length,
    evaluationCp: evaluationInWhiteFrame(afterCp, afterTurn),
    evalBeforeCp: evaluationInWhiteFrame(before.cp, beforeTurn),
    bestMoveSan: sanOf(beforeFen, before.uci),
    bestMoveUci: before.uci,
    played: {
      san: played.san,
      color: index % 2 === 0 ? 'white' : 'black',
      class: classifyByExpectedPoints(pointsLost, isBestMove),
      expectedPointsLost: pointsLost,
      cpLoss,
      isBestMove,
    },
  }
}
