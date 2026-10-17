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

/** Just enough of a move to know whether it promoted. */
export interface PromotionSource {
  san: string
}

/**
 * How many pawns each side has promoted, keyed by what they promoted to.
 *
 * A pawn that reaches the far side does not vanish from the count, it becomes a queen.
 * Counting the board alone cannot see the difference between a pawn that was taken and a
 * pawn that walked all the way across and was crowned, and it does not see it in the
 * worst possible direction: the side that promoted is charged for the pawn it took with
 * them, so a player who has captured nothing is shown a score for material nobody took.
 *
 * So the arithmetic is corrected by the one thing that does distinguish them — the move
 * history, where a promotion is the only move written `=Q` and friends. Counting a pawn
 * as captured when it was promoted is worse than showing nothing, because it invents a
 * capture that did not happen on the opponent's record.
 */
function promotionsByColour(
  moves: PromotionSource[] | undefined,
): Record<'w' | 'b', Record<PieceType, number>> {
  const empty = (): Record<PieceType, number> => ({ p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 })
  const out: Record<'w' | 'b', Record<PieceType, number>> = { w: empty(), b: empty() }
  if (!moves) return out

  moves.forEach((move, index) => {
    const promoted = PROMOTION_MARKER.exec(move.san ?? '')
    if (!promoted) return
    const type = promoted[1].toLowerCase() as PieceType
    if (type === 'k') return
    // SAN alternates, white on the first move.
    out[index % 2 === 0 ? 'w' : 'b'][type] += 1
  })
  return out
}

/** Matches the `=Q` of a promotion in SAN, and nothing else that uses an equals sign. */
const PROMOTION_MARKER = /=([NBRQ])(?!=)/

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
 *
 * `moves` is what keeps promotions out of the tally. Without it the answer is wrong
 * for any game that has seen one, and wrong in the direction that invents captures;
 * with it, the board is read for where the pieces are and the history is read for
 * which pawns merely changed their minds about their career.
 */
export function capturedBy(
  fen: string,
  capturer: 'white' | 'black',
  moves?: PromotionSource[],
): CapturedPieces {
  if (!fen) return EMPTY
  // The pieces a side captured are the ones missing from its opponent.
  const victim = capturer === 'white' ? 'b' : 'w'
  const remaining = countOnBoard(fen, victim)
  const promoted = promotionsByColour(moves)[victim]

  // Every promotion this side made took a pawn off the pawn count, whatever it became.
  const crowns = CAPTURE_ORDER.reduce((sum, type) => sum + promoted[type], 0)

  const pieces: CapturedPieces['pieces'] = []
  let points = 0
  for (const type of CAPTURE_ORDER) {
    // `promoted[type]` is added back for the piece it became: a promoted queen that was
    // then taken has to count as a capture, and without adding it back the side would be
    // credited for the original queen instead.
    const taken = Math.max(0, STARTING_COMPLEMENT[type] + promoted[type] - remaining[type])
    // Clamped as well: the history and the position can disagree, and a negative count
    // would silently subtract points rather than draw nothing.
    const fromPawns = Math.max(0, type === 'p' ? taken - crowns : taken)
    for (let i = 0; i < fromPawns; i += 1) {
      pieces.push({ type, color: victim })
    }
    points += fromPawns * PIECE_VALUES[type]
  }
  return { pieces, points }
}

/**
 * What each side has taken, so the two can be compared.
 *
 * The player bars want the difference, not two totals. A side's own number is not
 * interesting on its own — what a reader wants to know at a glance is who is ahead and
 * by how much, and printing each side's raw total puts two numbers side by side that
 * then have to be subtracted by hand, which is arithmetic a board should not be asking
 * for. Worse, it reads as two scores when it is one contest.
 *
 * Returned as a pair rather than a lead because which side is ahead is the caller's to
 * make: the same position is a lead for white on one bar and a deficit on the other.
 */
export function materialByColour(
  fen: string,
  moves?: PromotionSource[],
): { white: number; black: number } {
  return {
    white: capturedBy(fen, 'white', moves).points,
    black: capturedBy(fen, 'black', moves).points,
  }
}