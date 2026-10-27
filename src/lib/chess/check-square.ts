/**
 * Where the check is.
 *
 * The board needs one square — the king's — and it needs to be told which one
 * rather than work it out, because the board is a pure renderer that is handed a
 * position and a list of squares to mark. Deciding *when* to mark it belongs to
 * the room, which knows how long the position has been on screen.
 */

import { Chess, Square } from 'chess.js'

/**
 * A king that has been mated, and where it stands.
 *
 * Separate from `KingState` because the board only needs these two and a caller
 * holding a plain square plus a colour should not have to invent a `checkmate`
 * flag to satisfy the type.
 */
export interface MatedKing {
  /** The square that king is standing on. */
  square: Square
  /** The colour of the king, which is the colour of the piece on `square`. */
  color: 'w' | 'b'
}

/** What the side to move's king is facing. */
export interface KingState extends MatedKing {
  /** Whether it is checkmate rather than merely check. */
  checkmate: boolean
}

/**
 * The side to move's king, when it is under attack.
 *
 * Only the side to move can be in check: a position where the other side's king
 * is attacked would mean the previous move left its own king en prise, which the
 * room would have refused. So this looks at one king and not two, and takes no
 * colour to avoid a caller marking the wrong one.
 *
 * Null when nobody is in check — which includes every position where the side to
 * move is simply fine, so the caller does not have to ask a second question.
 */
export function kingState(fen: string): KingState | null {
  if (!fen) return null

  let chess: Chess
  try {
    chess = new Chess(fen)
  } catch {
    // A FEN the engine cannot read is not a position anyone is playing from, and
    // throwing here would take the board down over a highlight.
    return null
  }

  if (!chess.inCheck()) return null

  const color = chess.turn()
  const [rankIndex, fileIndex] = findKing(chess, color)
  if (rankIndex < 0) return null

  return {
    square: `${String.fromCharCode(97 + fileIndex)}${8 - rankIndex}` as Square,
    color,
    checkmate: chess.isCheckmate(),
  }
}

/**
 * The square the checked king stands on, or null when nobody is in check.
 *
 * The thin wrapper over `kingState` that most callers want, kept because reading
 * a bare `?.square ?? null` at three call sites is three chances to forget the
 * `?? null` and hand the board an undefined square.
 */
export function kingInCheckSquare(fen: string): Square | null {
  return kingState(fen)?.square ?? null
}

/**
 * The other king's square, when the side to move has been mated.
 *
 * The board badges both kings at the end of a game — the mated one in red and the
 * winner in green — and the winner is whichever side it is *not*: on a mate the
 * side to move has lost, so its opponent's king is the one standing on the other
 * end of the board. Null in any other position, including a resignation or a draw,
 * where nobody was beaten and the second badge would claim a win that did not
 * happen.
 */
export function winningKingSquare(fen: string): Square | null {
  if (!fen) return null

  let chess: Chess
  try {
    chess = new Chess(fen)
  } catch {
    return null
  }

  if (!chess.isCheckmate()) return null

  const loser = chess.turn()
  const [rankIndex, fileIndex] = findKing(chess, loser === 'w' ? 'b' : 'w')
  if (rankIndex < 0) return null

  return `${String.fromCharCode(97 + fileIndex)}${8 - rankIndex}` as Square
}

/**
 * One king's square, by the colour of the piece.
 *
 * Unlike `kingState`, this does not care whether the king is under attack. It is for
 * the results that are decided off the board, where no position says who lost: a flag
 * fall marks the king whose clock reached zero, and the other king beside it, and the
 * caller needs to name which is which.
 */
export function kingSquareForColor(
  fen: string,
  color: 'w' | 'b',
): Square | null {
  if (!fen) return null

  let chess: Chess
  try {
    chess = new Chess(fen)
  } catch {
    return null
  }

  const [rankIndex, fileIndex] = findKing(chess, color)
  if (rankIndex < 0) return null
  return `${String.fromCharCode(97 + fileIndex)}${8 - rankIndex}` as Square
}

/**
 * Both kings' squares, or null when the FEN holds neither.
 *
 * The board badges both of them on a draw, because a drawn game ends with two men
 * standing there and nobody beaten: the badge is about the game finishing, not
 * about either king losing. Which of them is white and which is black does not
 * matter to the caller — both get the same mark — so this hands back a list rather
 * than a pair.
 */
export function bothKingSquares(fen: string): Square[] {
  if (!fen) return []
  let chess: Chess
  try {
    chess = new Chess(fen)
  } catch {
    return []
  }
  return (['w', 'b'] as const)
    .map((color) => {
      const [rankIndex, fileIndex] = findKing(chess, color)
      return rankIndex < 0
        ? null
        : (`${String.fromCharCode(97 + fileIndex)}${8 - rankIndex}` as Square)
    })
    .filter((square): square is Square => square !== null)
}

/**
 * The king's position on the board, as `[rank, file]`.
 *
 * `chess.board()` is indexed `[rank][file]` from rank 8 down to rank 1 and from
 * file a across to file h. Both are returned rather than a square string because
 * converting here would mean knowing the rank direction in two places.
 */
function findKing(chess: Chess, color: 'w' | 'b'): [number, number] {
  const board = chess.board()
  for (let rank = 0; rank < board.length; rank += 1) {
    for (let file = 0; file < board[rank].length; file += 1) {
      const piece = board[rank][file]
      if (piece && piece.type === 'k' && piece.color === color) return [rank, file]
    }
  }
  return [-1, -1]
}