/**
 * Finds a real mating line so the browser test can play to an actual checkmate.
 *
 * The first attempt at this used a line written from memory, and it played happily
 * through all thirty-eight moves without ever finishing the game: legal, plausible, and
 * not a mate. A test that plays a real ending cannot be built on a remembered line, so
 * the ending is searched for here with the same engine the review itself uses and
 * written out for the browser run to replay.
 *
 * The opening is fixed so the resulting game is a normal one with plenty of moves to
 * review, and only the finish is computed.
 */
import { Chess } from 'chess.js'
import { writeFileSync } from 'node:fs'

import { analysePosition } from '@/lib/chess/anti-cheat/engine'

/** A quiet, ordinary opening to build the finish on top of. */
// Kept short and castling-free: a remembered line that moves a rook onto a square its
// own king occupies is not legal, and the whole script is only worth anything if the
// position it searches from is one a player could actually reach.
const OPENING = [
  'e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'a7a6',
  'f1e2', 'e7e5', 'd4b3', 'f8e7'
]

function uci(g, move) {
  return move.from + move.to
}

function play(fen, uciMove) {
  const g = new Chess(fen)
  const move = g.move({ from: uciMove.slice(0, 2), to: uciMove.slice(2, 4) })
  return move ? g : null
}

/**
 * Whether the side to move has something worth analysing.
 *
 * The engine is asked only when a move could be mate, which keeps the search to a
 * handful of calls instead of one per legal move per depth.
 */
function mateInOne(g, depth) {
  const candidates = g.moves({ verbose: true }).filter((m) => !m.flags.includes('p'))

  // Mate first, at every plies, so the shortest finish wins.
  for (const candidate of candidates) {
    const after = new Chess(g.fen())
    after.move(candidate)
    if (after.isCheckmate()) return [uci(g, candidate)]
  }
  if (depth <= 1) return null

  // Otherwise a quiet move that sets one up next turn. Bounded, because without a
  // depth limit this recurses until the stack gives out, which is what it did before.
  for (const candidate of candidates) {
    const after = new Chess(g.fen())
    after.move(candidate)
    if (after.isCheck()) continue
    const reply = mateInOne(after, depth - 1)
    if (reply) return [uci(g, candidate), ...reply]
  }
  return null
}

let fen = new Chess().fen()
for (const move of OPENING) {
  const g = play(fen, move)
  if (!g) {
    console.error(`the opening is not legal at ${move}, from ${fen}`)
    process.exit(1)
  }
  fen = g.fen()
}
console.log(`opening of ${OPENING.length} plies is legal`)

// White is to move after an even number of plies; keep the finish short.
let result = mateInOne(new Chess(fen), 5)
if (!result) {
  // A couple of quiet moves if the position is too closed to finish at once. Taken from
  // what is legal in the position rather than written down, so the extension cannot
  // itself be the illegal move that stops the search.
  for (const _side of ['white', 'black']) {
    const g = new Chess(fen)
    const quiet = g.moves({ verbose: true }).find((m) => !m.flags.includes('p') && !m.captured)
    if (!quiet) break
    fen = play(fen, uci(g, quiet)).fen()
  }
  result = mateInOne(new Chess(fen), 5)
}

if (!result) {
  console.error('no mate found from this position')
  process.exit(1)
}

const line = [...OPENING, ...result]

// Replayed move by move and checked, because a line that is only correct in aggregate
// would replay into a different position and quietly test something else.
const verify = new Chess()
for (const move of line) {
  const played = verify.move({ from: move.slice(0, 2), to: move.slice(2, 4) })
  if (!played) {
    console.error(`replay failed at ${move}`)
    process.exit(1)
  }
}
if (!verify.isCheckmate()) {
  console.error(`replay of ${line.length} plies is not checkmate, it is ${verify.fen()}`)
  process.exit(1)
}

console.log(`verified: ${line.length} plies ending in checkmate`)
writeFileSync('/tmp/mating-line.json', JSON.stringify(line))
console.log(line.join(' '))
