/**
 * What kind of moment the move on the board is, read from the position itself.
 *
 * The review's per-move facts say how good a move was, not what kind of event it
 * was: a checkmate and a threefold repetition can both be the best move of the
 * game, and a coach that says "خوب نشست" over a mate has not read the position.
 * The answer is exact rather than guessed because it is replayed through the same
 * rules engine the game was played with: mate, stalemate, the third repetition,
 * dead material and the fifty-move count are all questions chess.js answers.
 *
 * Only the plies up to the selected move are replayed, so this is O(game) per
 * selection and needs no stored state.
 */

import { Chess } from 'chess.js'

export interface CoachSituation {
  /** This move delivered checkmate. */
  mateDelivered: boolean
  /** This move stalemated the opponent: the game is drawn. */
  stalemate: boolean
  /** The position after this move is its third occurrence: the game is drawn. */
  threefold: boolean
  /** The position after this move has occurred before, but only twice. */
  repetition: boolean
  /** No sequence of legal moves can mate any more. */
  insufficient: boolean
  /** Fifty moves have passed without a capture or a pawn move. */
  fiftyMove: boolean
  /** How many times the position after this move has occurred, including now. */
  positionCount: number
}

/** Nothing special about this move, and the shape the page uses when it has no replay. */
export const NO_SITUATION: CoachSituation = {
  mateDelivered: false,
  stalemate: false,
  threefold: false,
  repetition: false,
  insufficient: false,
  fiftyMove: false,
  positionCount: 1,
}

/** A position's identity for repetition: placement, side, castling and en passant. */
function positionKey(chess: Chess): string {
  // The half-move and full-move counters are left out on purpose: the same position
  // reached after a different number of moves is still the same position.
  return chess.fen().split(' ').slice(0, 4).join(' ')
}

/**
 * The situation after the move at `index`, or nothing when the moves cannot be replayed.
 *
 * A move that chess.js refuses stops the replay and returns the neutral answer rather
 * than throwing: an imported game with one unreadable ply should still show its review,
 * just without the coach claiming a repetition it could not count.
 */
/**
 * Takes anything that carries a SAN per ply, so the analysis page can pass its
 * reviewed moves and the room its stored ones without converting first.
 */
export function situationAt(
  moves: ReadonlyArray<{ san: string }>,
  index: number,
): CoachSituation {
  if (index < 0 || index >= moves.length) return NO_SITUATION

  const chess = new Chess()
  const seen = new Map<string, number>()
  seen.set(positionKey(chess), 1)

  for (let ply = 0; ply <= index; ply += 1) {
    try {
      chess.move(moves[ply].san)
    } catch {
      return NO_SITUATION
    }
    const key = positionKey(chess)
    seen.set(key, (seen.get(key) ?? 0) + 1)
  }

  const positionCount = seen.get(positionKey(chess)) ?? 1
  const threefold = chess.isThreefoldRepetition()
  return {
    mateDelivered: chess.isCheckmate(),
    stalemate: chess.isStalemate(),
    threefold,
    repetition: !threefold && positionCount >= 2,
    insufficient: chess.isInsufficientMaterial(),
    fiftyMove: chess.isDrawByFiftyMoves(),
    positionCount,
  }
}
