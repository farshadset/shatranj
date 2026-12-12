import type { Chess } from 'chess.js'
import type { PlayerColor, RoomSnapshot } from './types'

export type MoveOutcome = {
  status: RoomSnapshot['status']
  winner: PlayerColor | null
  drawReason: string | null
}

/**
 * The move cap of one game, in half-moves.
 *
 * Chess's own draw rules do not stop a game: the fifty-move counter restarts on
 * every pawn move and capture, and under the rules a game can theoretically run
 * for thousands of moves. Four hundred half-moves (200 moves) is still far past
 * an ordinary game (about 80) and past anything the server reviews in one pass,
 * and it keeps one game from growing the table without bound. Lichess ends games
 * at 300 moves; this is deliberately lower, because every extra ply is also
 * engine time. A player is not removed: the game is simply declared a draw.
 */
export const MAX_GAME_PLIES = 400

/**
 * Whether a position that has just been reached ends the game, and how.
 *
 * This lives outside the room service because both sides of the optimistic update
 * need the answer: the server must agree with what the browser shows during the
 * round trip it has not finished yet. Two implementations would drift the first
 * time one was amended, and the visible symptom would be a board that finished the
 * game and then quietly resumed it when the real snapshot arrived.
 *
 * `ply` is the number of half-moves played once this position is reached. Without
 * it the cap cannot apply, because the Chess instance only holds the position, so
 * every caller that can end a game passes the count it already has.
 */
export function resolveOutcome(chess: Chess, ply?: number): MoveOutcome {
  if (chess.isCheckmate()) {
    const winner: PlayerColor = chess.turn() === 'w' ? 'black' : 'white'
    return { status: 'checkmate', winner, drawReason: null }
  }
  if (chess.isStalemate()) {
    return { status: 'draw', winner: null, drawReason: 'Stalemate' }
  }
  if (chess.isInsufficientMaterial()) {
    return { status: 'draw', winner: null, drawReason: 'Insufficient material' }
  }
  if (chess.isThreefoldRepetition()) {
    return { status: 'draw', winner: null, drawReason: 'Threefold repetition' }
  }
  if (chess.isDraw()) {
    return { status: 'draw', winner: null, drawReason: 'Fifty-move rule' }
  }
  // Only a game that would otherwise continue is ended by the cap: a mate on the
  // last allowed move is still a mate, and the reasons above are more precise.
  if (typeof ply === 'number' && Number.isFinite(ply) && ply >= MAX_GAME_PLIES) {
    return { status: 'draw', winner: null, drawReason: 'Move limit' }
  }
  return { status: 'active', winner: null, drawReason: null }
}
