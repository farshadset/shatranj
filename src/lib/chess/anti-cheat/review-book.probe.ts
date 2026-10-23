import { Chess } from 'chess.js'
import { analyseGame } from './replay'
import { buildReview, CLASS_LABELS } from './review'
import { bookSize, isBookMove } from './opening-book'
import type { GameForAnalysis } from './types'

/**
 * The analysis page needs the opening moves labelled Book, and now that they come from
 * a book of openings rather than from counting plies, the question this probe asks has
 * to be a real one: is a line everybody plays labelled theory, and is a move nobody
 * plays not labelled theory however early it is?
 *
 * The second half is the one a ply count could never pass. It labelled the fourth move
 * of 1.c4 f5 2.e3 f4 as Book while the engine was recording it as giving up a fifth of
 * the win, so a move invented by the player came out as theory.
 */
function game(san: string[]): GameForAnalysis {
  const chess = new Chess()
  const moves = san.map((moveSan, index) => {
    const move = chess.move(moveSan)
    if (!move) throw new Error(`illegal move at ply ${index + 1}: ${moveSan}`)
    return {
      ply: index + 1,
      san: moveSan,
      fromSquare: move.from,
      toSquare: move.to,
      createdAt: new Date(index * 2000),
      whiteTimeMs: 600_000 - index * 900,
      blackTimeMs: 600_000 - index * 800,
    }
  })
  return {
    roomId: 'book-probe',
    startFen: new Chess().fen(),
    moves,
    whiteKey: 'w',
    blackKey: 'b',
    whiteName: 'علی',
    blackName: 'سارا',
    opponentIsBot: false,
    timeControlMs: 600_000,
    incrementMs: 0,
  }
}

const ITALIAN = [
  'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O',
  'Bg5', 'Re8', 'Nbd2', 'a6', 'Re1', 'h6', 'Bh4', 'b5', 'Bb3', 'Bb7',
]

/** Real players leave theory quickly; this is where a book that has run out stops. */
const SIDELINE = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O', 'Bg5', 'Re8', 'a3', 'a6', 'h3', 'h6', 'Re1', 'b5']

function check(condition: boolean, label: string) {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}`)
}

async function main() {
  console.log(`book positions: ${bookSize()}`)

  // The book itself, checked against chess.js rather than against the review: a book
  // that has lost a line is silently smaller than it claims to be, and nothing in the
  // review would notice.
  const start = new Chess()
  check(isBookMove(start.fen(), 'e2e4'), 'the book opens 1.e4')

  const theory = game(ITALIAN)
  const analysis = await analyseGame(theory, { skipOpeningPlies: 0, minPlies: 8 })
  const review = buildReview(analysis, theory.startFen, theory.moves, { white: 'علی', black: 'سارا' })

  const classes = [...review.white.moves, ...review.black.moves].map((m) => m.class)
  const theoryBook = classes.filter((c) => c === 'book').length

  console.log('white tally:', Object.entries(review.white.counts).filter(([, v]) => v > 0).map(([k, v]) => `${k}=${v}`).join(' '))
  console.log('black tally:', Object.entries(review.black.counts).filter(([, v]) => v > 0).map(([k, v]) => `${k}=${v}`).join(' '))
  console.log('arc points:', review.arc.length, 'of', theory.moves.length, 'plies')
  console.log('first arc:', review.arc.slice(0, 3).map((p) => `${p.ply}:${p.cp}`).join(' '))
  console.log('piece codes:', review.white.moves.slice(0, 4).map((m) => `${m.san}/${m.piece}`).join(' '))
  console.log('think times:', review.white.moves.slice(0, 3).map((m) => `${m.san}/${m.thinkMs}ms`).join(' '))
  const missed = review.white.moves.concat(review.black.moves).filter((m) => m.bestMoveSan)
  console.log('missed moves named:', missed.slice(0, 4).map((m) => `${m.san}->${m.bestMoveSan}`).join(' '))

  console.log('')
  check(
    theoryBook >= 10,
    `theory is labelled book (${theoryBook} of ${ITALIAN.length} plies, which is where this book's lines run out)`
  )

  // A sideline that leaves the book early must stop being called theory: everything from
  // the first move the book does not contain is the players' own.
  const offBook = new Chess()
  let firstOffBook = 0
  ITALIAN.forEach((san, index) => {
    const before = offBook.fen()
    const move = offBook.move(san)
    if (!firstOffBook && move && !isBookMove(before, `${move.from}${move.to}`)) {
      firstOffBook = index + 1
    }
  })
  console.log(`first move this book does not have: ply ${firstOffBook} (${ITALIAN[firstOffBook - 1]})`)

  const sideline = game(SIDELINE)
  const sidelineAnalysis = await analyseGame(sideline, { skipOpeningPlies: 0, minPlies: 8 })
  const sidelineReview = buildReview(sidelineAnalysis, sideline.startFen, sideline.moves, { white: 'علی', black: 'سارا' })
  const invented = [...sidelineReview.white.moves, ...sidelineReview.black.moves].filter(
    (m) => m.san === 'a3' || m.san === 'h3'
  )
  console.log('')
  check(
    invented.length > 0 && invented.every((m) => m.class !== 'book'),
    "a move the book does not have is never called book (a3/h3)"
  )

  const blackFrame = review.black.moves[0]
  check(
    typeof blackFrame?.evalBeforeCp === 'number',
    `black evaluations are present (${blackFrame?.evalBeforeCp})`
  )
  const allMoves = review.white.moves.length + review.black.moves.length
  check(allMoves === theory.moves.length, `every move appears (${allMoves}/${theory.moves.length})`)
  check(review.arc.length >= 20, 'arc covers the scored game')
}

main().catch((e) => { console.error(e); process.exit(1) })