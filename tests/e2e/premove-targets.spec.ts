import { test, expect } from '@playwright/test'
import { Chess } from 'chess.js'
import { premoveTargets } from '@/lib/chess/premove-targets'

/**
 * The target set is a chess question, not a browser one.
 *
 * These positions are the ones a bot game will not hand you when the test wants them:
 * a pinned piece, a black pawn facing a blocker, castling behind one's own men. The
 * rule under test is the same for all of them — a pre-move is allowed to ask for a
 * move the current position refuses, because the opponent's reply is what may make it
 * legal; the real position gets the final say when the turn arrives.
 */

const cases = [
  {
    name: 'a pinned knight keeps its moves',
    fen: '4r1k1/8/8/8/8/8/4N3/4K3 w - - 0 1',
    square: 'e2',
    colour: 'w' as const,
    expected: ['c1', 'c3', 'd4', 'f4', 'g1', 'g3'],
    absent: [],
  },
  {
    // The old special case only ever added rank + 1, so a black pawn was offered its
    // own back rank and hid the square in front of it.
    name: 'a black pawn aims down the board',
    fen: '4k3/8/8/8/4P3/4p3/8/4K3 w - - 0 1',
    square: 'e3',
    colour: 'b' as const,
    expected: ['d2', 'e2', 'f2'],
    absent: ['e4', 'd4', 'f4'],
  },
  {
    // Own men are transparent to the plan; the opponent's men stop it at their own
    // square, because the plan cannot move them aside.
    name: 'a rook reaches through its own men but not through the enemy',
    fen: '4k3/p7/8/8/8/8/P7/R3K3 w - - 0 1',
    square: 'a1',
    colour: 'w' as const,
    expected: ['a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'b1', 'c1', 'd1'],
    absent: ['a8', 'e1'],
  },
  {
    name: 'castling is offered behind its own men',
    fen: '4k3/8/8/8/8/8/8/RN2KB1R w KQ - 0 1',
    square: 'e1',
    colour: 'w' as const,
    expected: ['c1', 'g1', 'd1', 'f1'],
    absent: [],
  },
  {
    name: 'kings are not destinations',
    fen: '7k/8/8/8/8/8/8/4K2R w - - 0 1',
    square: 'h1',
    colour: 'w' as const,
    expected: ['h2', 'h7'],
    absent: ['h8', 'e1'],
  },
]

for (const entry of cases) {
  test(entry.name, () => {
    const chess = new Chess(entry.fen)
    const targets = new Set(premoveTargets(chess, entry.square as never, entry.colour))
    expect(
      entry.expected.filter((square) => !targets.has(square as never)),
      'squares the piece must be able to promise',
    ).toEqual([])
    expect(
      entry.absent.filter((square) => targets.has(square as never)),
      'squares that must not be offered',
    ).toEqual([])
  })
}
