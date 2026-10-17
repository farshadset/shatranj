/**
 * Finding the squares and the pieces a lesson writes down in chess notation.
 *
 * A sentence about an opening names things — «to d4», «Nc4», «b7-b5», «cxd5» — and those
 * are the only things on the board it can point at. Reading them is exact, which is the
 * point: an earlier version of this marked the Persian words for pieces as well, and
 * «کنج شاه» and «پادشاه حریف» turned the board violet over squares the sentence was never
 * talking about. Notation has no such ambiguity, because a piece in notation is a letter
 * and a square is a letter and a digit.
 *
 * Two marks come out of a sentence, and they are kept apart on purpose:
 *
 *  - `d4`, `b7-b5`, `cxd5` — a square. Named on its own, so nothing is known about what
 *    stands on it.
 *  - `qd4`, `Nc4`, `Nbd7`, `Bxc5` — a piece, written as a piece letter next to the square
 *    it stands on. The square is known and so is what is on it.
 */

import type { Square } from 'chess.js'

/** A piece written as a letter: the queenside rook in `Rd4`, the bishop in `Bxc5`. */
const PIECE_LETTER = /[QRBNKqrbnk]/

/**
 * A piece and the square it stands on: `qd4`, `Nc4`, `Nbd7`, `Bxc5`.
 *
 * The `x` is the capture sign between them, not between a piece and its own square.
 */
const PIECE_SQUARE_PATTERN = /[QRBNKqrbnk]x?[a-h][1-8]/g

/**
 * A square on its own: `d4`, and both ends of `e7-e5` and the square in `cxd5`.
 */
const SQUARE_PATTERN = /[a-h][1-8]/g

export interface NoteSegment {
  text: string
  /** `plain` for the sentence itself, the other two for what it names. */
  kind: 'plain' | 'square' | 'piece'
}

export interface MarkedNote {
  /** The sentence, cut at every name in it, for rendering. */
  segments: NoteSegment[]
  /** The squares the sentence named on their own. */
  squares: Square[]
  /** The squares of the pieces the sentence named. */
  pieceSquares: Square[]
}

function toSquare(text: string): Square {
  return text.toLowerCase() as Square
}

/**
 * Reads a sentence and reports what in it is on the board.
 *
 * The pieces are read first, so that the square inside `Nc4` is not also reported as a
 * bare square: one thing said once, in one colour. A piece that is written with two
 * letters — `Nbd7`, where the first says which knight — is taken whole.
 */
export function markNote(note: string): MarkedNote {
  const claimed = new Array<boolean>(note.length).fill(false)
  const ranges: Array<{ start: number; end: number; kind: 'square' | 'piece' }> = []
  const squares: Square[] = []
  const pieceSquares: Square[] = []

  const claim = (start: number, end: number, kind: 'square' | 'piece') => {
    for (let index = start; index < end; index += 1) {
      if (claimed[index]) return
    }
    for (let index = start; index < end; index += 1) claimed[index] = true
    ranges.push({ start, end, kind })
  }

  for (const match of note.matchAll(PIECE_SQUARE_PATTERN)) {
    let start = match.index
    // `Nbd7`: the letter in front is the knight, and it belongs to the same mention.
    if (start > 0 && PIECE_LETTER.test(note[start - 1])) start -= 1
    claim(start, match.index + match[0].length, 'piece')
    const square = toSquare(match[0].slice(-2))
    if (!pieceSquares.includes(square)) pieceSquares.push(square)
  }

  for (const match of note.matchAll(SQUARE_PATTERN)) {
    if (claimed[match.index]) continue
    claim(match.index, match.index + match[0].length, 'square')
    const square = toSquare(match[0])
    if (!squares.includes(square)) squares.push(square)
  }

  ranges.sort((a, b) => a.start - b.start)

  const segments: NoteSegment[] = []
  let cursor = 0
  for (const range of ranges) {
    if (range.start > cursor) {
      segments.push({ text: note.slice(cursor, range.start), kind: 'plain' })
    }
    segments.push({ text: note.slice(range.start, range.end), kind: range.kind })
    cursor = range.end
  }
  if (cursor < note.length) segments.push({ text: note.slice(cursor), kind: 'plain' })

  return { segments, squares, pieceSquares }
}