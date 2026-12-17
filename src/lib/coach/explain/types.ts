import type { CoachId } from '../personas'

/**
 * The tactical idea behind a move, as the position itself proves it.
 *
 * Every kind here is decided by rules over the board, never guessed from an
 * evaluation: a fork is a fork because the moved piece attacks two enemy pieces,
 * a pin because a ray through the pinned piece ends on something worth more. The
 * coach's sentences are only allowed to name what one of these found.
 */
export type ConceptKind =
  | 'mate'
  | 'smothered-mate'
  | 'back-rank'
  | 'mate-threat'
  | 'opponent-mate-threat'
  | 'double-check'
  | 'discovered-check'
  | 'fork'
  | 'pin'
  | 'skewer'
  | 'x-ray'
  | 'battery'
  | 'opponent-battery'
  | 'discovered-attack'
  | 'remove-defender'
  | 'sacrifice'
  | 'hanging'
  | 'exposed'
  | 'promotion'
  | 'en-passant'
  | 'castle'
  | 'passed-pawn'
  | 'isolated-pawn'
  | 'doubled-pawns'
  | 'backward-pawn'
  | 'hanging-pawns'
  | 'iqp'
  | 'fianchetto'
  | 'pawn-chain'
  | 'pawn-majority'
  | 'outpost'
  | 'open-file'
  | 'semi-open-file'
  | 'stonewall'

export interface Concept {
  kind: ConceptKind
  /** The piece that carries the idea, in Persian. */
  piece: string
  /** The square the carrier stands on after the move. */
  from: string
  /** The square the idea is anchored on: the target, the pinned piece, the king. */
  square: string
  /** The pieces the idea touches, in Persian with their squares, strongest first. */
  targets: string[]
}

export interface ExplainOptions {
  /** A stable id for the game, so the same review always reads the same. */
  gameKey: string
  coachId?: CoachId
  /** The review's class for this move, when the caller has one. */
  moveClass?: string | null
  /** The mover's preferred move in SAN, when it differed from the one played. */
  bestMoveSan?: string | null
  /** The named opening, when the game is still inside one. */
  opening?: string | null
  /** The seat the reader played, so the coach can tell their moves from the opponent's. */
  readerColor?: 'white' | 'black' | null
  /** The name of the player whose move it was. */
  mover?: string
  /** The ply being explained, which only feeds the variation seed. */
  ply?: number
  /** The review's engine evaluation before the move, White's frame. */
  evalBeforeCp?: number
  /** The review's engine evaluation after the move, White's frame. */
  evalAfterCp?: number
  /** Winning chances the mover gave up, 0 to 1. */
  expectedPointsLost?: number
  /** The review's sacrifice note on a brilliant move. */
  note?: string | null
}

export interface CoachExplanation {
  /** Every idea found, strongest first. */
  concepts: Concept[]
  /** The sentences, in order. */
  lines: string[]
  /**
   * Only the sentences that name a concept, in the same order as `lines`.
   *
   * The analysis page already has its own opener from `coachLine`; appending the
   * whole explanation would say "this move is good" twice. The reasons are the part
   * that adds something.
   */
  reasons: string[]
  /** The sentences joined, ready for the bubble. */
  text: string
  /**
   * The warning that has to close the reading when the position after the move
   * leaves the reader facing mate or a severe engine drop. It is kept separate so
   * the analysis page can put it after the concept lines rather than before them.
   */
  danger: string | null
}
