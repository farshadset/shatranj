import type { Chess } from 'chess.js'
import type { PlayerColor, RoomSnapshot } from './types'

export type MoveOutcome = {
  status: RoomSnapshot['status']
  winner: PlayerColor | null
  drawReason: string | null
}

/**
 * Whether a position that has just been reached ends the game, and how.
 *
 * This lives outside the room service because both sides of the optimistic update
 * need the answer: the server must agree with what the browser shows during the
 * round trip it has not finished yet. Two implementations would drift the first
 * time one was amended, and the visible symptom would be a board that finished the
 * game and then quietly resumed it when the real snapshot arrived.
 */
export function resolveOutcome(chess: Chess): MoveOutcome {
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
  return { status: 'active', winner: null, drawReason: null }
}
