import { Chess } from 'chess.js'
import OPENING_BOOK_SOURCE from './opening-book-data'

/**
 * The opening book the review labels theory with.
 *
 * Chess.com's Game Review calls a move Book when it is one everybody plays, and it can
 * say that because it has a book of openings behind it. Without one there is a way to
 * approximate it and a way not to: counting plies, which labels the fourth move of
 * 1.c4 f5 2.e3 f4 as Book while the engine is recording it as giving up a fifth of the
 * win, or looking the move up in a real book of lines.
 *
 * This is the lookup. The cost is honest and stated where it is used: the book holds
 * the openings an ECO recognises, not every line anybody has ever played, so a game
 * that walks out of theory on move six is judged from move six on, exactly as it would
 * be judged from move twelve. A smaller book means fewer Book moves than Chess.com
 * reports, and it never means a move of the player's own invention is called theory.
 *
 * The table is parsed on first use rather than at import: the review runs on a worker
 * where nothing asks about openings in most games, and a game that never leaves book
 * order should not pay for five thousand positions.
 */
let book: Map<string, Set<string>> | null = null

function loadBook(): Map<string, Set<string>> {
  if (book) return book
  const parsed = new Map<string, Set<string>>()
  for (const line of OPENING_BOOK_SOURCE.split('\n')) {
    if (!line) continue
    const separator = line.indexOf('|')
    if (separator < 0) continue
    parsed.set(line.slice(0, separator), new Set(line.slice(separator + 1).split(',')))
  }
  book = parsed
  return book
}

/**
 * The position itself: board, side to move, castling rights and en passant.
 *
 * The last two FEN fields are the clocks, which differ between the same position
 * reached by different move orders and would make every lookup miss.
 */
function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ')
}

/**
 * Whether this move continues a line the book knows.
 *
 * Asked per move rather than for the whole game because the review classifies ply by
 * ply, and because a game can leave the book and come back to a position it never
 * reached through theory — transpositions are the norm, not an edge case.
 *
 * The move is matched as UCI, which is unambiguous in a way SAN is not: two knights can
 * both reach the square the notation names, and only the squares say which one moved.
 */
export function isBookMove(fenBefore: string, uci: string): boolean {
  return loadBook().get(positionKey(fenBefore))?.has(uci) ?? false
}

/** How many positions the book knows, reported by the probe rather than guessed at. */
export function bookSize(): number {
  return loadBook().size
}

/**
 * The move a book position continues with, when the book has only one.
 *
 * Used by the probe to check the table against a known line rather than to classify
 * anything: a book that has lost a line is a book that is silently smaller than it
 * claims to be, and nothing else in the review would notice.
 */
export function bookReply(fenBefore: string): string | null {
  const moves = loadBook().get(positionKey(fenBefore))
  if (!moves || moves.size !== 1) return null
  const [uci] = [...moves]
  try {
    const chess = new Chess(fenBefore)
    return chess
      .move({
        from: uci.slice(0, 2) as never,
        to: uci.slice(2, 4) as never,
        promotion: uci.length > 4 ? (uci[4] as never) : undefined,
      })
      .san
  } catch {
    return null
  }
}