/**
 * Material captured, read off the current position.
 *
 * The player bars need to show what each side has taken and by how much it is
 * ahead. The move history cannot answer that: `MoveHistoryEntry.piece` is the
 * piece that moved, not the piece that was taken, so a capture leaves no trace
 * there. Counting the board does answer it, because both sides start a game with
 * a fixed complement — eight pawns, two knights, two bishops, two rooks, one
 * queen — so whatever is missing from a side has been captured, and by definition
 * by the other side.
 *
 * That also covers en passant, where the pawn taken is not on the square the
 * capturing piece landed on: it is still simply a pawn that is no longer on the
 * board.
 *
 * Promotion is the one case the complement cannot see, since a promoted queen
 * leaves more queens on the board than the side began with. Counts are clamped at
 * zero so a promoted piece never subtracts from the opponent's total.
 *
 * This module is pure and side-effect free so the arithmetic can be tested
 * without a board or a database.
 */

/** Material value of each piece, in the usual pawn-equals-one scoring. */
export const PIECE_VALUES = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  // A king cannot be captured, so it never contributes a capture.
  k: 0,
} as const

export type PieceType = keyof typeof PIECE_VALUES

/** What each side owns at the start of a game, minus the king. */
const STARTING_COMPLEMENT: Record<PieceType, number> = {
  p: 8,
  n: 2,
  b: 2,
  r: 2,
  q: 1,
  k: 1,
}

/** Order the captured icons are drawn in, weakest first so the tail reads heaviest. */
const CAPTURE_ORDER: PieceType[] = ['p', 'n', 'b', 'r', 'q']

export interface CapturedPieces {
  /** One entry per piece type, in CAPTURE_ORDER, with the colour of the taken piece. */
  pieces: Array<{ type: PieceType; color: 'w' | 'b' }>
  /** Sum of PIECE_VALUES across `pieces`. */
  points: number
}

const EMPTY: CapturedPieces = { pieces: [], points: 0 }

/**
 * Counts what is on the board for one colour, keyed by piece type.
 *
 * Only the piece placement field of the FEN is read, which is always the first
 * field, so a FEN with no move counters still counts correctly.
 */
function countOnBoard(fen: string, color: 'w' | 'b'): Record<PieceType, number> {
  const counts: Record<PieceType, number> = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 }
  const placement = fen.trim().split(/\s+/)[0]
  if (!placement) return counts

  for (const symbol of placement) {
    const type = symbol.toLowerCase()
    if (type === 'k' || type === 'q' || type === 'r' || type === 'b' || type === 'n' || type === 'p') {
      const pieceColor = symbol === symbol.toUpperCase() ? 'w' : 'b'
      if (pieceColor === color) {
        counts[type as PieceType] += 1
      }
    }
  }
  return counts
}

/**
 * The pieces one side has captured, in the order they should be displayed.
 *
 * Pass the colour that did the capturing. A side that has taken nothing gets an
 * empty list and zero points, which is what the player bar needs to decide
 * whether to draw anything at all.
 */
export function capturedBy(fen: string, capturer: 'white' | 'black'): CapturedPieces {
  if (!fen) return EMPTY
  // The pieces a side captured are the ones missing from its opponent.
  const victim = capturer === 'white' ? 'b' : 'w'
  const remaining = countOnBoard(fen, victim)

  const pieces: CapturedPieces['pieces'] = []
  let points = 0
  for (const type of CAPTURE_ORDER) {
    const taken = Math.max(0, STARTING_COMPLEMENT[type] - remaining[type])
    for (let i = 0; i < taken; i += 1) {
      pieces.push({ type, color: victim })
    }
    points += taken * PIECE_VALUES[type]
  }
  return { pieces, points }
}