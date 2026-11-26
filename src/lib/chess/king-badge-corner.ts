/**
 * Which corner of its square a king's badge hangs off, named by compass.
 *
 * Mid-board the badge sits on the top-right corner, off the king's shoulder: half of
 * it is over the two neighbouring squares rather than over the man, and it is on
 * nobody's piece.
 *
 * Against an edge the badge flips only the axis that is against the rim, so it keeps
 * as much of its usual top-right position as the board allows: the top rank turns it
 * down to the bottom-right, the rightmost file turns it across to the top-left, and
 * the corner where both rims meet turns it to the bottom-left. The corner beyond the
 * rim would be outside the board, which clips, so a badge centred there would be
 * half a badge.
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
