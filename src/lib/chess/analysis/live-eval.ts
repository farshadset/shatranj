import { Chess } from 'chess.js'

import { ChessApiError } from '../api-error'
import { writeCachedAnswer, type EngineAnswer } from './engine-answer-store'
import { readCachedAnswers } from './engine-answer-store'
import { ANSWER_VERSION } from './engine-answer-store'
import { analysePositions, ENGINE_VARIANT_NAME } from '../anti-cheat/engine'
import { classifyByExpectedPoints, expectedWinChance, type MoveClass } from '../anti-cheat/review'
import { reconstructPositions, terminalEvaluationOf } from '../anti-cheat/replay'
import { readGameForAnalysis } from '../anti-cheat/store'
import { evaluationInWhiteFrame } from './engine-opinion'
import { DEFAULT_REVIEW_DEPTH } from '../review-depth'
import { getLiveRoom } from '../live-room-overlay'
import type { StoredMove } from '../anti-cheat/types'
import type { PlayerColor } from '../types'

/**
 * The depth and width used for a bot game's live evaluation.
 *
 * The depth is the one the star award asks for, so the answers written here are the
 * answers that award reads back when the game ends. The width is what a review needs
 * to rank a move, not the ten lines the analysis page shows: four is the smallest
 * answer that can say whether the played move was the engine's first choice.
 */
const LIVE_DEPTH = DEFAULT_REVIEW_DEPTH
const LIVE_WIDTH = 4

const IDENTITY = {
  engineDepth: LIVE_DEPTH,
  engineVariant: ENGINE_VARIANT_NAME,
  answerVersion: ANSWER_VERSION,
}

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

export interface LiveBotEval {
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

/** The engine's answer stored in the shape the cache keeps and the review reads. */
function storedAnswer(
  fen: string,
  answer: { uci: string; cp: number; topMoves: Array<{ uci: string; cp: number }> }
): EngineAnswer {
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
 * Reads the answers already known, then searches only the positions that are missing.
 *
 * A live call normally has one new position: the one the board just reached. The
 * position before it was the position after the previous move, and therefore an
 * answer the previous call already wrote down. That is what makes the whole feature
 * cost one search per move rather than a second review at the end.
 */
async function ensureAnswers(fens: string[]): Promise<Map<string, EngineAnswer>> {
  const unique = [...new Set(fens)]
  const answers = await readCachedAnswers(unique, IDENTITY)
  const missing = unique.filter((fen) => {
    const answer = answers.get(fen)
    return !answer || answer.topMoves.length < LIVE_WIDTH
  })

  if (missing.length === 0) return answers

  let searched: Awaited<ReturnType<typeof analysePositions>>
  try {
    searched = await analysePositions(missing, LIVE_DEPTH, LIVE_WIDTH)
  } catch (error: unknown) {
    throw new ChessApiError(
      503,
      'LIVE_REVIEW_UNAVAILABLE',
      error instanceof Error
        ? `موتور تحلیل پاسخ نداد: ${error.message}`
        : 'موتور تحلیل پاسخ نداد.',
    )
  }

  await Promise.all(
    missing.map(async (fen, index) => {
      const answer = searched[index]
      if (!answer) return
      const stored = storedAnswer(fen, answer)
      answers.set(fen, stored)
      await writeCachedAnswer(fen, stored, IDENTITY)
    }),
  )

  return answers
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
 *
 * `ply` is the move the caller saw land. It is not always the newest one: the bot
 * moves 700ms after the player, and the room's review request can arrive after
 * that reply. Grading "whatever is latest" would silently grade the bot's move
 * and never answer for the player's, so the caller names the ply it asked about
 * and the server refuses one the game does not have yet.
 */
export async function getLiveBotEval(
  roomId: string,
  ply?: number,
): Promise<LiveBotEval> {
  const game = liveGameForBotEval(roomId) ?? (await readGameForAnalysis(roomId))
  if (!game || game.moves.length === 0) {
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

  const answers = await ensureAnswers(terminalCp === null ? [beforeFen, afterFen] : [beforeFen])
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
    roomId,
    ply: index + 1,
    totalPlies: game.moves.length,
    evaluationCp: evaluationInWhiteFrame(afterCp, afterTurn),
    evalBeforeCp: evaluationInWhiteFrame(before.cp, beforeTurn),
    bestMoveSan: before.san,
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
