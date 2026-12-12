import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js'

import { PIECE_VALUE, pieceNameFa } from './names'
import type { Concept, ConceptKind } from './types'

/**
 * What the position proves about a move.
 *
 * Everything is read from the board after the move and compared with the board
 * before it, so a concept is reported only when the move actually created it: a
 * pin that was already there is not announced again, and a piece that was already
 * loose is not blamed on this move. The one exception is the moved piece itself,
 * which is reported as hanging even if it was hanging before, because the reader
 * is looking at this move.
 *
 * No search is involved. Fork and hanging are attacker lists, pins and skewers are
 * rays, and the mate threat is one legal-move enumeration in a position with the
 * turn flipped. That is milliseconds of chess.js, not engine seconds.
 */

const DIAGONAL: ReadonlyArray<readonly [number, number]> = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
]

const ORTHOGONAL: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
]

const SLIDES: Partial<Record<PieceSymbol, ReadonlyArray<readonly [number, number]>>> = {
  b: DIAGONAL,
  r: ORTHOGONAL,
  q: [...DIAGONAL, ...ORTHOGONAL],
}

/** Strongest first, so the first concept is the one worth a sentence. */
const PRIORITY: ConceptKind[] = [
  'mate',
  'promotion',
  'double-check',
  'discovered-check',
  'fork',
  'pin',
  'skewer',
  'hanging',
  'exposed',
  'back-rank',
  'mate-threat',
  'en-passant',
  'castle',
]

function fileIndex(square: Square): number {
  return square.charCodeAt(0) - 97
}

function rankIndex(square: Square): number {
  return Number(square[1]) - 1
}

function squareAt(file: number, rank: number): Square | null {
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null
  return `${String.fromCharCode(97 + file)}${rank + 1}` as Square
}

function offset(square: Square, file: number, rank: number): Square | null {
  return squareAt(fileIndex(square) + file, rankIndex(square) + rank)
}

function opposite(color: Color): Color {
  return color === 'w' ? 'b' : 'w'
}

interface RayHit {
  from: Square
  first: Square
  second: Square
  kind: 'pin' | 'skewer'
}

/** Every pin and skewer a side's sliding pieces have in one position. */
function rayHits(chess: Chess, color: Color): RayHit[] {
  const hits: RayHit[] = []
  for (const row of chess.board()) {
    for (const piece of row) {
      if (!piece || piece.color !== color) continue
      const directions = SLIDES[piece.type]
      if (!directions) continue
      for (const [fileStep, rankStep] of directions) {
        let cursor = offset(piece.square, fileStep, rankStep)
        let first: { square: Square; type: PieceSymbol } | null = null
        while (cursor) {
          const seen = chess.get(cursor)
          if (seen) {
            if (!first) {
              if (seen.color === color || seen.type === 'k') break
              first = { square: cursor, type: seen.type }
            } else {
              if (seen.color !== color) {
                const firstValue = PIECE_VALUE[first.type]
                const secondValue = PIECE_VALUE[seen.type]
                if (seen.type === 'k' || secondValue > firstValue) {
                  hits.push({ from: piece.square, first: first.square, second: cursor, kind: 'pin' })
                } else if (firstValue > secondValue) {
                  hits.push({
                    from: piece.square,
                    first: first.square,
                    second: cursor,
                    kind: 'skewer',
                  })
                }
              }
              break
            }
          }
          cursor = offset(cursor, fileStep, rankStep)
        }
      }
    }
  }
  return hits
}

function hitKey(hit: RayHit): string {
  return `${hit.from}|${hit.first}|${hit.second}|${hit.kind}`
}

/** Own non-king pieces that are attacked and have no defender at all. */
/**
 * Whether a piece is absolutely pinned: taking it off the board would expose its
 * own king. A pinned piece still shows up in `attackers`, but it cannot execute
 * the fork it looks like it has.
 */
function isPinned(chess: Chess, square: Square, color: Color): boolean {
  const king = chess.findPiece({ type: 'k', color })[0]
  if (!king) return false
  const probe = new Chess(chess.fen())
  probe.remove(square)
  return probe.isAttacked(king, opposite(color))
}

function looseSquares(chess: Chess, color: Color): Set<Square> {
  const loose = new Set<Square>()
  for (const row of chess.board()) {
    for (const piece of row) {
      if (!piece || piece.color !== color || piece.type === 'k') continue
      if (
        chess.isAttacked(piece.square, opposite(color)) &&
        chess.attackers(piece.square, color).length === 0
      ) {
        loose.add(piece.square)
      }
    }
  }
  return loose
}

/**
 * The fastest mate the mover could play if the opponent passed.
 *
 * The turn is flipped because it is the mover we are asking about, and the en
 * passant square is cleared because it belongs to the other side's move. This is
 * a threat, not a forced mate: the opponent still gets a move, and the sentence
 * that uses it says so.
 */
function findMateInOne(chess: Chess, color: Color): { san: string; to: Square } | null {
  const parts = chess.fen().split(' ')
  parts[1] = color
  parts[3] = '-'
  let probe: Chess
  try {
    probe = new Chess(parts.join(' '))
  } catch {
    return null
  }
  for (const candidate of probe.moves({ verbose: true })) {
    probe.move(candidate)
    const mate = probe.isCheckmate()
    probe.undo()
    if (mate) return { san: candidate.san, to: candidate.to }
  }
  return null
}

function detectConcepts(before: Chess, after: Chess, move: Move): Concept[] {
  const mover = move.color
  const enemy = opposite(mover)
  const concepts: Concept[] = []
  const kingSquare = after.findPiece({ type: 'k', color: enemy })[0] ?? null

  if (after.isCheckmate()) {
    concepts.push({
      kind: 'mate',
      piece: pieceNameFa(move.piece),
      from: move.to,
      square: kingSquare ?? move.to,
      targets: [],
    })
    return concepts
  }

  if (move.promotion) {
    concepts.push({
      kind: 'promotion',
      piece: pieceNameFa(move.promotion),
      from: move.to,
      square: move.to,
      targets: [],
    })
  }

  if (move.isEnPassant()) {
    concepts.push({
      kind: 'en-passant',
      piece: pieceNameFa(move.piece),
      from: move.to,
      square: move.to,
      targets: [],
    })
  }

  if (move.isKingsideCastle() || move.isQueensideCastle()) {
    concepts.push({
      kind: 'castle',
      piece: pieceNameFa(move.piece),
      from: move.to,
      square: move.to,
      targets: [move.isKingsideCastle() ? 'قلعه کوچک' : 'قلعه بزرگ'],
    })
  }

  if (after.isCheck() && kingSquare) {
    const attackers = after.attackers(kingSquare, mover)
    if (attackers.length >= 2) {
      concepts.push({
        kind: 'double-check',
        piece: pieceNameFa(move.piece),
        from: move.to,
        square: kingSquare,
        targets: [],
      })
    } else if (!attackers.includes(move.to)) {
      concepts.push({
        kind: 'discovered-check',
        piece: pieceNameFa(move.piece),
        from: move.to,
        square: kingSquare,
        targets: [],
      })
    }
  }

  const touched: Array<{ square: Square; type: PieceSymbol; value: number }> = []
  for (const row of after.board()) {
    for (const piece of row) {
      if (!piece || piece.color !== enemy) continue
      if (after.attackers(piece.square, mover).includes(move.to)) {
        touched.push({ square: piece.square, type: piece.type, value: PIECE_VALUE[piece.type] })
      }
    }
  }
  touched.sort((a, b) => b.value - a.value)
  const totalValue = touched.reduce((sum, target) => sum + target.value, 0)
  const forksKing = touched.some((target) => target.type === 'k')
  if (
    touched.length >= 2 &&
    (forksKing || totalValue >= 6) &&
    !isPinned(after, move.to, mover)
  ) {
    concepts.push({
      kind: 'fork',
      piece: pieceNameFa(move.piece),
      from: move.to,
      square: move.to,
      targets: touched.map((target) => `${pieceNameFa(target.type)} ${target.square}`),
    })
  }

  const seenHits = new Set(rayHits(before, mover).map(hitKey))
  for (const hit of rayHits(after, mover)) {
    if (seenHits.has(hitKey(hit))) continue
    seenHits.add(hitKey(hit))
    const slider = after.get(hit.from)
    const pinned = after.get(hit.first)
    const behind = after.get(hit.second)
    if (!slider || !pinned || !behind) continue
    concepts.push({
      kind: hit.kind,
      piece: pieceNameFa(slider.type),
      from: hit.from,
      square: hit.first,
      targets: [
        `${pieceNameFa(pinned.type)} ${hit.first}`,
        `${pieceNameFa(behind.type)} ${hit.second}`,
      ],
    })
  }

  const looseBefore = looseSquares(before, mover)
  const looseAfter = looseSquares(after, mover)
  for (const square of looseAfter) {
    if (looseBefore.has(square) && square !== move.to) continue
    const piece = after.get(square)
    if (!piece) continue
    concepts.push({
      kind: 'hanging',
      piece: pieceNameFa(piece.type),
      from: square,
      square,
      targets: [],
    })
  }

  const attackers = after.attackers(move.to, enemy)
  const isHanging = looseAfter.has(move.to)
  if (!isHanging && attackers.length > 0) {
    const cheapest = Math.min(
      ...attackers.map((square) => {
        const attacker = after.get(square)
        return attacker ? PIECE_VALUE[attacker.type] : 99
      }),
    )
    if (cheapest < PIECE_VALUE[move.piece]) {
      concepts.push({
        kind: 'exposed',
        piece: pieceNameFa(move.piece),
        from: move.to,
        square: move.to,
        targets: [],
      })
    }
  }

  if (!after.isGameOver() && !after.isCheck()) {
    const mate = findMateInOne(after, mover)
    if (mate) {
      const backRank = enemy === 'b' ? 8 : 1
      const kind: ConceptKind = rankIndex(mate.to) + 1 === backRank ? 'back-rank' : 'mate-threat'
      concepts.push({
        kind,
        piece: pieceNameFa(move.piece),
        from: move.to,
        square: mate.to,
        targets: [mate.san],
      })
    }
  }

  return concepts.sort(
    (a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind),
  )
}

/** Every concept the move created, strongest first. Null when the move is illegal. */
export function conceptsForMove(fenBefore: string, san: string): Concept[] | null {
  const before = new Chess(fenBefore)
  let move: Move
  try {
    move = before.move(san)
  } catch {
    return null
  }
  return detectConcepts(new Chess(fenBefore), before, move)
}
