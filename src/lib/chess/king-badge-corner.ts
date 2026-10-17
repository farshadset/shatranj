/**
 * Which corner of its square a king's badge hangs off, named by compass.
 *
 * Mid-board the badge sits on the top-right corner, off the king's shoulder: half of
 * it is over the two neighbouring squares rather than over the man, and it is on
 * nobody's piece.
 *
 * Against an edge it turns to face into the board. A king on the top rank or on the
 * rightmost file already has the rim at his back, and the corner beyond him is
 * outside the board — which clips, so a badge centred there would be half a badge.
 * So the mark moves to whichever corner still has board around it.
 *
 * Kept out of the board component so the decision can be tested on its own: the
 * component is a renderer over hundreds of lines of squares, and this is four lines
 * of geometry that answer differently for four different squares.
 */

export type BadgeCorner = 'tr' | 'tl' | 'br' | 'bl'

/**
 * @param onTopRank Whether the square is on the board's top rank, which clips upward.
 * @param onRightFile Whether the square is on the file drawn rightmost, which clips sideways.
 */
export function badgeCornerFor(onTopRank: boolean, onRightFile: boolean): BadgeCorner {
  if (onTopRank) return onRightFile ? 'bl' : 'br'
  return onRightFile ? 'tl' : 'tr'
}
