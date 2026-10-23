import { Chess, type Square } from 'chess.js'
import type { PlayerColor } from '@/lib/chess/types'

/**
 * Moving the pieces on a board that is being read rather than played.
 *
 * A review is looked at by walking positions, and a reader who can only look cannot
 * answer the question a position raises. Chess.com documents the same thing for its own
 * board: "You can simply move pieces on the board as if playing a game to get to any
 * position you want. You can see the computer evaluation on the left will update for
 * each move." Lichess calls the same thing practice, and lets only the side to move be
 * dragged — which is the rule this page takes too.
 *
 * Free means outside the recorded game, not outside the rules of chess: the reader may
 * walk any line they like, but it is a game being played — white first, then black, and
 * so on — and only the side to move may be picked up. A move is legal when the side to
 * move owns the piece and would not have left its own king in check. The board is
 * therefore the rules of the game applied to positions the game never reached.
 */

/**
 * A move the reader has just made on the board, as the page records it.
 */
export interface FreeMove {
  san: string
  from: Square
  to: Square
  /** Which side moved it, which is always the side that was to move. */
  color: PlayerColor
  /**
   * The order the move was made in, set at click time by the page.
   *
   * Answers from the engine return in no particular order, and a line replayed in the
   * order its judgements arrived would come apart the first time a second answer
   * disgracefully beat the first one back.
   */
  seq?: number
  /**
   * The position after the move, in White's frame of reference.
   *
   * Null until the engine has answered about it. A point with no number cannot be drawn
   * on the chart, and drawing it as zero would put a position nobody measured on the
   * same axis as the ones that were.
   */
  evaluationCp: number | null
  /** How the move was judged, on the same bands the review uses. Null until judged. */
  moveClass: string | null
  /** How much winning chance it gave up, 0 to 1. Null until judged. */
  expectedPointsLost: number | null
}

/** The pieces a pawn may become. A promotion move in chess.js has to be told which. */
const PROMOTIONS = ['q', 'r', 'b', 'n'] as const

/** Whether chess.js answers that this move is legal for the side the probe's turn names. */
function legalOnProbe(probeFen: string, from: Square, to: Square, promotion?: 'q' | 'r' | 'b' | 'n') {
  try {
    new Chess(probeFen).move(promotion ? { from, to, promotion } : { from, to })
    return true
  } catch {
    return false
  }
}

/**
 * Where the piece standing on `from` can legally go, when it belongs to the side to
 * move.
 *
 * Asking chess.js is the only way to be sure a move is legal. The piece's colour is
 * checked first, because a piece that is not the side to move's has no legal move in a
 * game that is being played: white and black take turns here, and taking a piece out of
 * turn is not a line the game could ever have contained.
 *
 * Every destination is tried on its own copy. chess.js has no "would this be legal"
 * question, and a board mutated while the squares are tried is a board that answers
 * about a position nobody is looking at.
 *
 * A move onto the last rank is a promotion and chess.js refuses one with no piece under
 * it, so those squares are tried once per piece the pawn may become. The square belongs
 * in the list once, however many pieces it is legal for — the choice of piece is a
 * separate question, answered when the move is made and settled at the queen then.
 */
export function freeMoveTargets(fen: string, from: Square): Square[] {
  let piece: ReturnType<Chess['get']>
  try {
    piece = new Chess(fen).get(from)
  } catch {
    return []
  }
  if (!piece) return []

  /* The turn order is the one freedom the reader is not given: the position's side to
     move plays, and nobody else. This check is what makes a free game a game. */
  const turn = fen.split(' ')[1] === 'b' ? 'b' : 'w'
  if (piece.color !== turn) return []

  const targets: Square[] = []
  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const
  const ranks = ['1', '2', '3', '4', '5', '6', '7', '8'] as const
  for (const file of files) {
    for (const rank of ranks) {
      const to = `${file}${rank}` as Square
      if (to === from) continue
      const promoted = legalOnProbe(fen, from, to)
      const isPromotionSquare = rank === '8' || rank === '1'
      if (promoted || (!promoted && isPromotionSquare && PROMOTIONS.some((promotion) => legalOnProbe(fen, from, to, promotion)))) {
        targets.push(to)
      }
    }
  }
  return targets
}

/**
 * The position after a move the reader has made, or null when the move is not one.
 *
 * The move is asked of the position as it stands, turn included: only the side to move
 * can move, so a legal move here is one a game could have made at this point. The turn
 * chess.js hands back is the other side's, which is how a free game keeps alternating.
 */
export function applyFreeMove(
  fen: string,
  from: Square,
  to: Square,
  promotion?: 'q' | 'r' | 'b' | 'n'
): { fen: string; san: string; color: PlayerColor } | null {
  let original: Chess
  let piece: ReturnType<Chess['get']>
  try {
    original = new Chess(fen)
    piece = original.get(from)
  } catch {
    return null
  }
  if (!piece) return null
  if (piece.color !== (original.turn() === 'b' ? 'b' : 'w')) return null

  /* A promotion with no piece under it is not a move chess.js can resolve, so an
     unnamed one is tried through the pawn's four choices — the queen first, which is
     the one the page makes by default and the one a reader who has not chosen means. */
  const promotionPieces =
    promotion !== undefined ? ([promotion] as const) : (PROMOTIONS as readonly ('q' | 'r' | 'b' | 'n')[])
  for (const pieceName of promotionPieces) {
    try {
      const move = original.move({ from, to, promotion: pieceName })
      return {
        fen: original.fen(),
        san: move.san,
        color: piece.color === 'w' ? 'white' : 'black',
      }
    } catch {
      // Not a legal move for this piece; the next choice, or none, answers.
    }
  }
  return null
}

/**
 * The piece a SAN ending names, for the promotion a replay has to be told about.
 *
 * chess.js will not replay a bare "e8" — a promotion with no piece on it is not a move
 * it can resolve — so the letter at the end of the notation is read back out.
 */
export function promotionOf(san: string): 'q' | 'r' | 'b' | 'n' | undefined {
  // Notation writes the piece in capitals; chess.js wants it in lower case, and a
  // promotion read as nothing replays as a move to a square with no piece on it.
  const match = san.match(/=([QRBN])/i)
  return match ? (match[1].toLowerCase() as 'q' | 'r' | 'b' | 'n') : undefined
}

/** A pawn reaching the last rank has to be told what it becomes. */
export function promotionFor(fen: string, from: Square, to: Square): 'q' | 'r' | 'b' | 'n' | undefined {
  try {
    const chess = new Chess(fen)
    const piece = chess.get(from)
    if (!piece || piece.type !== 'p') return undefined
    if (!['1', '8'].includes(to[1])) return undefined
    return 'q'
  } catch {
    return undefined
  }
}