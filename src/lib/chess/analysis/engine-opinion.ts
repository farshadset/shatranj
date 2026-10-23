/**
 * The engine's opinion about one position, in one shape.
 *
 * Everything the page shows about what the engine thinks comes from here, so that the
 * arrow, the evaluation bar and the line beside the key cannot disagree about the same
 * position. They are three readings of one answer, and the answer is asked for once.
 *
 * The frame is the part that has to be stated rather than assumed. Stockfish reports a
 * score from the point of view of the side to move, and this page is a right-to-left
 * page whose bar is drawn from White's side of the board. So an answer carries the
 * engine's own number *and* the number in White's frame, and the second is derived
 * once, here, rather than at each of the three places that read it.
 */

/** The engine's answer for a position, and the position's own evaluation. */
export interface EngineOpinion {
  /** The move the engine would play, in the notation the page reads moves in. */
  best: {
    san: string
    uci: string
    /**
     * The engine's own score for the position, from the side to move's point of view.
     *
     * Kept because it is the number the engine gave: the White-frame value below is the
     * same number with a sign, and a reader comparing two positions is comparing the
     * engine's own numbers.
     */
    cp: number
  }
  /**
   * The engine's other answers for the same position, best first.
   *
   * The engine is asked for several lines at once, so these come out of the same search
   * that produced the best move: there is nothing extra to ask for and nothing extra to
   * pay for.
   */
  alternatives: Array<{ san: string; cp: number }>
  /** Whose turn it is in the position that was asked about. */
  sideToMove: 'w' | 'b'
  /**
   * The evaluation of that position from White's side, whichever side is to move.
   *
   * This is the number the bar is drawn with, and it is the number that makes the bar
   * mean the same thing on both sides of the board: a position where Black is a pawn up
   * is a negative number here, so White's half of the bar shrinks.
   */
  evaluationCp: number
}

/**
 * The engine's score of a position, in White's frame.
 *
 * The engine scores from the side to move's point of view, so the sign is the only
 * thing that changes: a position where the side to move is better by a pawn is a pawn
 * for White if White is to move and a pawn against White if Black is.
 */
export function evaluationInWhiteFrame(cp: number, sideToMove: 'w' | 'b'): number {
  return sideToMove === 'w' ? cp : -cp
}

/**
 * The evaluation of the position *after* the engine's best move, in White's frame.
 *
 * The same number as the position's own evaluation, and that is the point: the best
 * move is worth nothing in itself, it is worth what the position was worth before it.
 * So a bar that follows the engine's line does not jump when a move is played on it —
 * it moves only when the position is worth something different, which is what a bar
 * drawn against the played game would do, and the reason a bar could show the
 * advantage falling while the reader was watching the better move being made.
 */
export function evaluationAfterBestMove(opinion: EngineOpinion): number {
  return opinion.evaluationCp
}
