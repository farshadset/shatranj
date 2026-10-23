import type { PlayerReview } from '@/lib/chess/anti-cheat/review'

/**
 * The shape the analysis page fetches.
 *
 * Declared here rather than in the route so the client and the server import the
 * same one, and kept free of anything that does not survive `JSON.stringify`: a
 * review that crossed the wire as a live object would be a review the page could
 * accidentally try to call.
 */

/** One player's summary, plus what the page needs beside the board. */
export interface AnalysisPlayer extends Omit<PlayerReview, 'moves'> {
  /** Null when this seat has no stored rating, which is every guest game. */
  rating: number | null
  /** True when this seat was played by the bot rather than a person. */
  isBot: boolean
  /**
   * The strength the bot played at, on the bot seat only.
   *
   * Null on a human seat, and on a bot game stored before the strength was written.
   * It is carried because the page draws the same portrait the room drew: without it
   * the analysis page falls back to the drawn robot while the room beside it shows the
   * rung's own face, and one bot is then two pictures.
   */
  botRating: number | null
  /**
   * The seat's id, which is what the generated portrait is coloured from.
   *
   * Null only where the room never recorded one. It is carried because the analysis
   * page draws the same portrait the room drew, and a portrait coloured from the name
   * instead would give the same player a different colour on the two pages.
   */
  playerId: string | null
}

export interface AnalysisResult {
  /** 1, 0 or 0.5 from White's side. Null while the game is still running. */
  score: number | null
  label: string
}

export interface AnalysisMove {
  ply: number
  san: string
  from: string
  to: string
  piece: string
  color: 'white' | 'black'
  class: string
  /** Points of winning chance given up, 0 to 1. */
  expectedPointsLost: number
  /** Centipawns worse than the engine's choice. */
  cpLoss: number
  isBestMove: boolean
  /** The move the engine would have played, when it was not the one played. */
  bestMoveSan: string | null
  /** The squares that suggested move covers, for the arrow drawn on the board. */
  bestMoveFrom: string | null
  bestMoveTo: string | null
  /** Set on a brilliant move, describing the sacrifice that made it one. */
  note: string | null
  /** Engine evaluation before the move, centipawns from White's side. */
  evalBeforeCp: number
  /** Engine evaluation after the move, same convention. */
  evalAfterCp: number
  /** Milliseconds spent choosing this move. */
  thinkMs: number
}

export interface GameAnalysis {
  roomId: string
  /** 'checkmate' | 'draw' | 'timeout' | 'active', or 'aborted' for a cancelled opening. */
  status: string
  white: AnalysisPlayer
  black: AnalysisPlayer
  result: AnalysisResult
  /**
   * Whether the engine produced usable verdicts.
   *
   * False means the page still shows the board and the moves, and says the review
   * is unavailable, rather than presenting an unscored game as perfect play.
   */
  available: boolean
  /** Why there is no review, for the message shown in its place. */
  unavailableReason: string | null
  /** Plies the engine judged, as opposed to the plies that were played. */
  reviewedPlies: number
  totalPlies: number
  whiteMoves: AnalysisMove[]
  blackMoves: AnalysisMove[]
  /** Evaluation after every judged move, from White's side. */
  arc: Array<{ ply: number; cp: number }>
}