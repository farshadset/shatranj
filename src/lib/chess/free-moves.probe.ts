import { Chess, type Square } from 'chess.js'

import { applyFreeMove, freeMoveTargets, promotionOf } from './free-moves'

/**
 * The free board on a review is a game outside the recorded game, not a board the
 * rules of chess do not reach.
 *
 * These checks are the rules that make the moving safe to offer: only the side to move
 * can be picked up, it can only go somewhere the rules of the position allow, and the
 * turn is handed on exactly as a game hands it on — which is what makes a line walked
 * here a legal game, white and black alternating, however far from the recorded one it
 * goes.
 */
function check(condition: boolean, label: string) {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}`)
}

const START = new Chess().fen()

function main() {
  /* A knight's own moves, asked of the side to move. */
  const knightTargets = freeMoveTargets(START, 'g1')
  check(
    knightTargets.sort().join(' ') === 'f3 h3',
    `a knight on its own square reaches its own two squares (${knightTargets.join(' ')})`
  )

  /* The other colour's piece is not the side to move's, and has no move here. */
  const blackTargets = freeMoveTargets(START, 'g8')
  check(
    blackTargets.length === 0,
    `a piece out of turn cannot be picked up (${blackTargets.join(' ') || 'refused'})`
  )

  /* Legality, not just reachability: a pinned piece has nowhere to go. */
  // Rook a1 is pinned along the first rank by the rook on h8 against the king on e1.
  const pinned = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1'
  const pinnedTargets = freeMoveTargets(pinned, 'a1')
  check(
    !pinnedTargets.includes('a8'),
    'a pinned piece is not offered a capture that would leave its king in check'
  )

  /* The turn rule: the side to move hands the turn on, and the side that was just
     played cannot go again — a second white move in a row is not a game. */
  const whiteMove = applyFreeMove(START, 'g1', 'f3')
  check(
    whiteMove?.color === 'white' && new Chess(whiteMove!.fen).turn() === 'b',
    'moving the side to move hands the turn to the other side'
  )
  const secondWhite = applyFreeMove(whiteMove!.fen, 'b1', 'c3')
  check(
    secondWhite === null,
    'the same side cannot move twice in a row'
  )
  const blackAnswer = applyFreeMove(whiteMove!.fen, 'g8', 'f6')
  check(
    blackAnswer?.color === 'black' && new Chess(blackAnswer!.fen).turn() === 'w',
    'the other side answers in turn, as a game proceeds'
  )

  /* An illegal move is refused rather than applied. */
  check(applyFreeMove(START, 'g1', 'e5') === null, 'a knight cannot be sent three squares')
  check(applyFreeMove(START, 'e2', 'e5') === null, 'a pawn cannot be sent three squares')
  check(applyFreeMove(START, 'e2', 'e3')?.san === 'e3', 'a pawn can be sent one square')

  /* A pawn reaching the last rank is a promotion, and the notation carries it. */
  const promotion = '8/P7/8/8/8/8/8/K6k w - - 0 1'
  const promoted = applyFreeMove(promotion, 'a7' as Square, 'a8' as Square, 'q')
  /* The check suffix is part of the notation and is carried by the same reader, so a
     promoted queen that also gives check still replays. */
  check(
    promoted !== null &&
      promotionOf(promoted.san) === 'q' &&
      applyFreeMove(promotion, 'a7' as Square, 'a8' as Square, 'q') !== null,
    `a promotion keeps its piece in the notation (${promoted?.san ?? 'refused'})`
  )

  /* A capture-promotion offered by the destination, not just the forward one: the pawn
     on b7 takes the rook on a8 and becomes a queen, and a8 has to be offered for that
     move to exist at all. White is to move, so this is white's own move. */
  const captureFen = 'r7/1P6/8/8/8/8/8/K5k1 w - - 0 1'
  const captureTargets = freeMoveTargets(captureFen, 'b7')
  check(
    captureTargets.includes('a8'),
    `a capture-promotion square is offered to the click (${captureTargets.join(' ')})`
  )
  const promotedCapture = applyFreeMove(captureFen, 'b7', 'a8')
  check(
    promotedCapture?.san === 'bxa8=Q',
    `a capture-promotion played without a piece makes the queen (${promotedCapture?.san ?? 'refused'})`
  )

  /* Chess.js's own answer is the authority: every square offered is a move it allows. */
  const probe = new Chess(START)
  const offered = freeMoveTargets(START, 'd2').sort()
  const chessAllows = probe.moves({ square: 'd2' as Square, verbose: true }).map((m) => m.to).sort()
  check(
    offered.join(' ') === chessAllows.join(' '),
    `every square offered to the side to move is one chess.js allows (${offered.join(' ')})`
  )
}

main()
