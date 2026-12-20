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
  'smothered-mate',
  'back-rank',
  'opponent-mate-threat',
  'opponent-battery',
  'promotion',
  'double-check',
  'discovered-check',
  'discovered-attack',
  'fork',
  'pin',
  'skewer',
  'x-ray',
  'battery',
  'remove-defender',
  'sacrifice',
  'hanging',
  'exposed',
  'mate-threat',
  'passed-pawn',
  'outpost',
  'fianchetto',
  'pawn-chain',
  'hanging-pawns',
  'iqp',
  'isolated-pawn',
  'doubled-pawns',
  'backward-pawn',
  'pawn-majority',
  'stonewall',
  'open-file',
  'semi-open-file',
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
  kind: 'pin' | 'skewer' | 'x-ray'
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
              if (
                seen.color !== color &&
                !chess.attackers(piece.square, opposite(color)).includes(first.square)
              ) {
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
                } else if (firstValue === secondValue) {
                  hits.push({
                    from: piece.square,
                    first: first.square,
                    second: cursor,
                    kind: 'x-ray',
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

interface BatteryHit {
  pair: string
  rear: Square
  front: Square
  target: Square
}

function lineStep(from: Square, to: Square): [number, number] | null {
  const df = fileIndex(to) - fileIndex(from)
  const dr = rankIndex(to) - rankIndex(from)
  if (df === 0 && dr === 0) return null
  if (df !== 0 && dr !== 0 && Math.abs(df) !== Math.abs(dr)) return null
  return [Math.sign(df), Math.sign(dr)]
}

function inKingZone(square: Square, king: Square): boolean {
  return (
    Math.abs(fileIndex(square) - fileIndex(king)) <= 1 &&
    Math.abs(rankIndex(square) - rankIndex(king)) <= 1
  )
}

function batteryAim(
  chess: Chess,
  color: Color,
  front: Square,
  step: [number, number],
  king: Square,
): Square | null {
  let file = fileIndex(front) + step[0]
  let rank = rankIndex(front) + step[1]
  while (true) {
    const square = squareAt(file, rank)
    if (!square) return null
    const occupant = chess.get(square)
    if (occupant) {
      if (occupant.color === color) return null
      return square === king || inKingZone(square, king) ? square : null
    }
    if (inKingZone(square, king)) return square
    file += step[0]
    rank += step[1]
  }
}

function batteryPair(
  chess: Chess,
  color: Color,
  first: Square,
  second: Square,
  kind: 'diagonal' | 'straight',
  pair: string,
  king: Square,
): BatteryHit | null {
  const step = lineStep(first, second)
  if (!step) return null
  const diagonal = step[0] !== 0 && step[1] !== 0
  if (diagonal !== (kind === 'diagonal')) return null

  let file = fileIndex(first) + step[0]
  let rank = rankIndex(first) + step[1]
  while (squareAt(file, rank) !== second) {
    const between = squareAt(file, rank)
    if (!between || chess.get(between)) return null
    file += step[0]
    rank += step[1]
  }

  const forward = batteryAim(chess, color, second, step, king)
  if (forward) return { pair, rear: first, front: second, target: forward }
  const backward = batteryAim(chess, color, first, [-step[0], -step[1]], king)
  if (backward) return { pair, rear: second, front: first, target: backward }
  return null
}

/** Queen plus bishop or queen plus rook lined up on the enemy king's zone. */
function batteryHits(chess: Chess, color: Color): BatteryHit[] {
  const kingSquare = chess.findPiece({ type: 'k', color: opposite(color) })[0]
  if (!kingSquare) return []
  const queens: Square[] = []
  const bishops: Square[] = []
  const rooks: Square[] = []
  for (const row of chess.board()) {
    for (const piece of row) {
      if (!piece || piece.color !== color) continue
      if (piece.type === 'q') queens.push(piece.square)
      else if (piece.type === 'b') bishops.push(piece.square)
      else if (piece.type === 'r') rooks.push(piece.square)
    }
  }

  const hits: BatteryHit[] = []
  const seen = new Set<string>()
  const add = (hit: BatteryHit | null) => {
    if (!hit) return
    const key = `${hit.rear}|${hit.front}|${hit.target}|${hit.pair}`
    if (seen.has(key)) return
    seen.add(key)
    hits.push(hit)
  }
  for (const queen of queens) {
    for (const bishop of bishops) {
      add(batteryPair(chess, color, queen, bishop, 'diagonal', 'وزیر و فیل', kingSquare))
    }
    for (const rook of rooks) {
      add(batteryPair(chess, color, queen, rook, 'straight', 'وزیر و رخ', kingSquare))
    }
  }
  return hits
}

interface PawnSpot {
  square: Square
  file: number
  rank: number
}

function pawnSpots(chess: Chess, color: Color): PawnSpot[] {
  const spots: PawnSpot[] = []
  for (const row of chess.board()) {
    for (const piece of row) {
      if (!piece || piece.color !== color || piece.type !== 'p') continue
      spots.push({ square: piece.square, file: fileIndex(piece.square), rank: rankIndex(piece.square) })
    }
  }
  return spots
}

function isPassedPawn(pawn: PawnSpot, color: Color, enemyPawns: PawnSpot[]): boolean {
  return !enemyPawns.some(
    (enemy) =>
      Math.abs(enemy.file - pawn.file) <= 1 &&
      (color === 'w' ? enemy.rank > pawn.rank : enemy.rank < pawn.rank),
  )
}

function isolatedPawnFiles(pawns: PawnSpot[]): Set<number> {
  const files = new Set<number>()
  for (const pawn of pawns) {
    if (pawns.some((other) => Math.abs(other.file - pawn.file) === 1)) continue
    files.add(pawn.file)
  }
  return files
}

function doubledPawnFiles(pawns: PawnSpot[]): Set<number> {
  const counts = new Map<number, number>()
  for (const pawn of pawns) counts.set(pawn.file, (counts.get(pawn.file) ?? 0) + 1)
  return new Set([...counts].filter(([, count]) => count > 1).map(([file]) => file))
}

function attackedByEnemyPawn(chess: Chess, attacker: Color, square: Square): boolean {
  const rankStep = attacker === 'w' ? -1 : 1
  for (const fileStep of [-1, 1]) {
    const from = squareAt(fileIndex(square) + fileStep, rankIndex(square) + rankStep)
    const piece = from ? chess.get(from) : null
    if (piece && piece.color === attacker && piece.type === 'p') return true
  }
  return false
}

function backwardPawnFiles(chess: Chess, color: Color, pawns: PawnSpot[]): Set<number> {
  const files = new Set<number>()
  const direction = color === 'w' ? 1 : -1
  for (const pawn of pawns) {
    const neighborAhead = pawns.some(
      (other) =>
        Math.abs(other.file - pawn.file) === 1 && (other.rank - pawn.rank) * direction > 0,
    )
    if (!neighborAhead) continue
    const front = squareAt(pawn.file, pawn.rank + direction)
    if (front && attackedByEnemyPawn(chess, opposite(color), front)) files.add(pawn.file)
  }
  return files
}

function hangingPawnPairs(pawns: PawnSpot[]): Array<[PawnSpot, PawnSpot]> {
  const pairs: Array<[PawnSpot, PawnSpot]> = []
  for (let i = 0; i < pawns.length; i++) {
    for (let j = i + 1; j < pawns.length; j++) {
      const a = pawns[i]
      const b = pawns[j]
      if (a.rank !== b.rank || Math.abs(a.file - b.file) !== 1) continue
      const outerFiles = [a.file, b.file]
      const isolatedPair =
        outerFiles.every(
          (file) => pawns.filter((pawn) => pawn.file === file).length === 1,
        ) &&
        !pawns.some(
          (pawn) =>
            Math.abs(pawn.file - a.file) === 1 && pawn.file !== b.file,
        ) &&
        !pawns.some(
          (pawn) =>
            Math.abs(pawn.file - b.file) === 1 && pawn.file !== a.file,
        )
      if (isolatedPair) pairs.push([a, b])
    }
  }
  return pairs
}

function pawnChainSize(chess: Chess, color: Color, start: Square): number {
  const first = chess.get(start)
  if (!first || first.color !== color || first.type !== 'p') return 0
  const seen = new Set<Square>([start])
  const queue: Square[] = [start]
  while (queue.length > 0) {
    const square = queue.pop() as Square
    for (const fileStep of [-1, 1]) {
      for (const rankStep of [-1, 1]) {
        const next = squareAt(fileIndex(square) + fileStep, rankIndex(square) + rankStep)
        if (!next || seen.has(next)) continue
        const piece = chess.get(next)
        if (piece && piece.color === color && piece.type === 'p') {
          seen.add(next)
          queue.push(next)
        }
      }
    }
  }
  return seen.size
}

const STONEWALL: Record<Color, Square[]> = {
  w: ['c3', 'd4', 'e3', 'f4'],
  b: ['c6', 'd5', 'e6', 'f5'],
}

function hasStonewall(chess: Chess, color: Color): boolean {
  return STONEWALL[color].every((square) => {
    const piece = chess.get(square)
    return piece?.color === color && piece.type === 'p'
  })
}

function sliderTargets(chess: Chess, square: Square): Set<Square> {
  const piece = chess.get(square)
  const targets = new Set<Square>()
  if (!piece) return targets
  const directions = SLIDES[piece.type]
  if (!directions) return targets
  for (const [fileStep, rankStep] of directions) {
    let cursor = offset(square, fileStep, rankStep)
    while (cursor) {
      const seen = chess.get(cursor)
      if (seen) {
        if (seen.color !== piece.color) targets.add(cursor)
        break
      }
      cursor = offset(cursor, fileStep, rankStep)
    }
  }
  return targets
}

function isSmothered(chess: Chess, color: Color, kingSquare: Square): boolean {
  let ownNeighbors = 0
  for (const fileStep of [-1, 0, 1]) {
    for (const rankStep of [-1, 0, 1]) {
      if (fileStep === 0 && rankStep === 0) continue
      const square = squareAt(fileIndex(kingSquare) + fileStep, rankIndex(kingSquare) + rankStep)
      if (!square) continue
      const piece = chess.get(square)
      if (!piece || piece.color !== color) return false
      ownNeighbors += 1
    }
  }
  return ownNeighbors > 0
}

function detectConcepts(before: Chess, after: Chess, move: Move): Concept[] {
  const mover = move.color
  const enemy = opposite(mover)
  const concepts: Concept[] = []
  const kingSquare = after.findPiece({ type: 'k', color: enemy })[0] ?? null

  if (after.isCheckmate()) {
    const smothered =
      move.piece === 'n' && kingSquare !== null && isSmothered(after, enemy, kingSquare)
    concepts.push({
      kind: smothered ? 'smothered-mate' : 'mate',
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

  if (move.captured && !move.isEnPassant()) {
    for (const row of after.board()) {
      for (const piece of row) {
        if (!piece || piece.color !== enemy || piece.type === 'k') continue
        const defendersBefore = before.attackers(piece.square, enemy)
        if (!defendersBefore.includes(move.to)) continue
        const defendersAfter = after.attackers(piece.square, enemy)
        if (
          defendersAfter.length === 0 &&
          after.attackers(piece.square, mover).length > 0
        ) {
          concepts.push({
            kind: 'remove-defender',
            piece: pieceNameFa(move.piece),
            from: move.to,
            square: piece.square,
            targets: [`${pieceNameFa(piece.type)} ${piece.square}`],
          })
        }
      }
    }
  }

  for (const row of after.board()) {
    for (const piece of row) {
      if (
        !piece ||
        piece.color !== mover ||
        piece.square === move.to ||
        !SLIDES[piece.type]
      ) {
        continue
      }
      const prior = before.get(piece.square)
      if (!prior || prior.type !== piece.type) continue
      const targetsBefore = sliderTargets(before, piece.square)
      let openedTarget: Square | null = null
      for (const target of sliderTargets(after, piece.square)) {
        if (targetsBefore.has(target)) continue
        const victim = after.get(target)
        if (victim && victim.color === enemy && victim.type !== 'k') {
          openedTarget = target
          break
        }
      }
      if (openedTarget) {
        const victim = after.get(openedTarget)
        concepts.push({
          kind: 'discovered-attack',
          piece: pieceNameFa(piece.type),
          from: piece.square,
          square: openedTarget,
          targets: victim
            ? [`${pieceNameFa(victim.type)} ${openedTarget}`]
            : [],
        })
      }
    }
  }

  const batteryBefore = new Set(
    batteryHits(before, mover).map(
      (hit) => `${hit.rear}|${hit.front}|${hit.target}|${hit.pair}`,
    ),
  )
  for (const hit of batteryHits(after, mover)) {
    const key = `${hit.rear}|${hit.front}|${hit.target}|${hit.pair}`
    if (batteryBefore.has(key)) continue
    concepts.push({
      kind: 'battery',
      piece: hit.pair,
      from: hit.front,
      square: hit.target,
      targets: [hit.pair],
    })
  }

  const enemyBattery = batteryHits(after, enemy)[0]
  if (enemyBattery) {
    concepts.push({
      kind: 'opponent-battery',
      piece: enemyBattery.pair,
      from: enemyBattery.front,
      square: enemyBattery.target,
      targets: [enemyBattery.pair],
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

  const ownPawnsBefore = pawnSpots(before, mover)
  const enemyPawnsBefore = pawnSpots(before, enemy)
  const ownPawnsAfter = pawnSpots(after, mover)
  const enemyPawnsAfter = pawnSpots(after, enemy)

  if (move.piece === 'n') {
    const square = move.to
    const knight = after.get(square)
    const defendedByPawn = after
      .attackers(square, mover)
      .some((attacker) => after.get(attacker)?.type === 'p')
    const chaseable = enemyPawnsAfter.some(
      (pawn) =>
        Math.abs(pawn.file - fileIndex(square)) === 1 &&
        (mover === 'w' ? pawn.rank > rankIndex(square) : pawn.rank < rankIndex(square)),
    )
    if (knight && knight.type === 'n' && defendedByPawn && !chaseable) {
      concepts.push({
        kind: 'outpost',
        piece: pieceNameFa('n'),
        from: square,
        square,
        targets: [],
      })
    }
  }

  if (move.piece === 'b' && ['b2', 'g2', 'b7', 'g7'].includes(move.to)) {
    concepts.push({
      kind: 'fianchetto',
      piece: pieceNameFa('b'),
      from: move.to,
      square: move.to,
      targets: [],
    })
  }

  if (move.piece === 'r' && fileIndex(move.from) !== fileIndex(move.to)) {
    const file = fileIndex(move.to)
    if (!ownPawnsAfter.some((pawn) => pawn.file === file)) {
      const kind: ConceptKind = enemyPawnsAfter.some((pawn) => pawn.file === file)
        ? 'semi-open-file'
        : 'open-file'
      concepts.push({
        kind,
        piece: pieceNameFa('r'),
        from: move.to,
        square: move.to,
        targets: [],
      })
    }
  }

  if (move.piece === 'p' && !move.promotion) {
    const movedPawn = ownPawnsAfter.find((pawn) => pawn.square === move.to)
    if (movedPawn) {
      const wasPassed = ownPawnsBefore
        .filter((pawn) => pawn.square === move.from)
        .some((pawn) => isPassedPawn(pawn, mover, enemyPawnsBefore))
      if (!wasPassed && isPassedPawn(movedPawn, mover, enemyPawnsAfter)) {
        concepts.push({
          kind: 'passed-pawn',
          piece: pieceNameFa('p'),
          from: movedPawn.square,
          square: movedPawn.square,
          targets: [],
        })
      }
    }

    const isolatedBefore = isolatedPawnFiles(ownPawnsBefore)
    for (const file of isolatedPawnFiles(ownPawnsAfter)) {
      if (isolatedBefore.has(file)) continue
      const pawn = ownPawnsAfter.find((candidate) => candidate.file === file)
      if (!pawn) continue
      concepts.push({
        kind: file === 3 ? 'iqp' : 'isolated-pawn',
        piece: pieceNameFa('p'),
        from: pawn.square,
        square: pawn.square,
        targets: [],
      })
    }

    const doubledBefore = doubledPawnFiles(ownPawnsBefore)
    for (const file of doubledPawnFiles(ownPawnsAfter)) {
      if (doubledBefore.has(file)) continue
      const onFile = ownPawnsAfter.filter((candidate) => candidate.file === file)
      if (onFile.length < 2) continue
      concepts.push({
        kind: 'doubled-pawns',
        piece: pieceNameFa('p'),
        from: onFile[0].square,
        square: onFile[1].square,
        targets: [onFile[1].square],
      })
    }

    const backwardBefore = backwardPawnFiles(before, mover, ownPawnsBefore)
    for (const file of backwardPawnFiles(after, mover, ownPawnsAfter)) {
      if (backwardBefore.has(file)) continue
      const pawn = ownPawnsAfter.find((candidate) => candidate.file === file)
      if (!pawn) continue
      concepts.push({
        kind: 'backward-pawn',
        piece: pieceNameFa('p'),
        from: pawn.square,
        square: pawn.square,
        targets: [],
      })
    }

    const hangingBefore = new Set(
      hangingPawnPairs(ownPawnsBefore)
        .map(([a, b]) => `${a.file}:${b.file}`),
    )
    for (const [a, b] of hangingPawnPairs(ownPawnsAfter)) {
      const key = `${a.file}:${b.file}`
      if (hangingBefore.has(key)) continue
      concepts.push({
        kind: 'hanging-pawns',
        piece: pieceNameFa('p'),
        from: a.square,
        square: b.square,
        targets: [b.square],
      })
    }

    if (
      pawnChainSize(after, mover, move.to) >= 3 &&
      pawnChainSize(before, mover, move.from) < 3
    ) {
      concepts.push({
        kind: 'pawn-chain',
        piece: pieceNameFa('p'),
        from: move.to,
        square: move.to,
        targets: [],
      })
    }

    const wing = fileIndex(move.to) <= 3 ? 0 : 4
    const onWing = (pawns: PawnSpot[]) =>
      pawns.filter((pawn) => (wing === 0 ? pawn.file <= 3 : pawn.file >= 4)).length
    if (
      onWing(ownPawnsAfter) > onWing(enemyPawnsAfter) &&
      onWing(ownPawnsBefore) <= onWing(enemyPawnsBefore)
    ) {
      concepts.push({
        kind: 'pawn-majority',
        piece: pieceNameFa('p'),
        from: move.to,
        square: move.to,
        targets: [wing === 0 ? 'جناح وزیر' : 'جناح شاه'],
      })
    }

    if (hasStonewall(after, mover) && !hasStonewall(before, mover)) {
      concepts.push({
        kind: 'stonewall',
        piece: pieceNameFa('p'),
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

  if (!after.isGameOver()) {
    const enemyMate = findMateInOne(after, enemy)
    if (enemyMate) {
      concepts.push({
        kind: 'opponent-mate-threat',
        piece: 'حریف',
        from: move.to,
        square: enemyMate.to,
        targets: [enemyMate.san],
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

export interface PositionDanger {
  mateInOneSan: string | null
  battery: { pair: string; target: Square } | null
}

/**
 * What the opponent can threaten in the position after the move. This is read
 * only from the board, so the warning never waits for an engine round-trip.
 */
export function dangerInPosition(
  fen: string,
  readerColor: 'white' | 'black',
): PositionDanger | null {
  let chess: Chess
  try {
    chess = new Chess(fen)
  } catch {
    return null
  }
  if (chess.isGameOver()) return null
  const enemy: Color = readerColor === 'white' ? 'b' : 'w'
  const mate = findMateInOne(chess, enemy)
  const battery = batteryHits(chess, enemy)[0]
  if (!mate && !battery) return null
  return {
    mateInOneSan: mate?.san ?? null,
    battery: battery ? { pair: battery.pair, target: battery.target } : null,
  }
}
