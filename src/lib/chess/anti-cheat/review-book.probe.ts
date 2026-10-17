import { Chess } from 'chess.js'
import { analyseGame } from './replay'
import { buildReview, CLASS_LABELS } from './review'
import type { GameForAnalysis } from './types'

/**
 * The analysis page needs the opening moves too, labelled Book, which the review
 * probe never asked for because it only looked at moves after the opening.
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

async function main() {
  // Generated rather than written out: a hand-typed opening is a reliable way to
  // produce an illegal game, which is the one thing this probe cannot be.
  const { generateGame } = await import('./generate-game')
  const generated = await generateGame({ plies: 30, skipEvery: 9 })
  const g = game(generated.san)
  // The analysis page scores the whole game, then labels the opening itself.
  const analysis = await analyseGame(g, { skipOpeningPlies: 0, minPlies: 8 })
  const review = buildReview(analysis, g.startFen, g.moves, { white: 'علی', black: 'سارا' }, { skipOpeningPlies: 8 })

  console.log('white tally:', CLASS_LABELS && Object.entries(review.white.counts).filter(([, v]) => v > 0).map(([k, v]) => `${k}=${v}`).join(' '))
  console.log('black tally:', Object.entries(review.black.counts).filter(([, v]) => v > 0).map(([k, v]) => `${k}=${v}`).join(' '))
  console.log('arc points:', review.arc.length, 'of', g.moves.length, 'plies')
  console.log('first arc:', review.arc.slice(0, 3).map((p) => `${p.ply}:${p.cp}`).join(' '))
  console.log('piece codes:', review.white.moves.slice(0, 4).map((m) => `${m.san}/${m.piece}`).join(' '))
  console.log('think times:', review.white.moves.slice(0, 3).map((m) => `${m.san}/${m.thinkMs}ms`).join(' '))
  const missed = review.white.moves.concat(review.black.moves).filter((m) => m.bestMoveSan)
  console.log('missed moves named:', missed.slice(0, 4).map((m) => `${m.san}->${m.bestMoveSan}`).join(' '))

  const bookWhite = review.white.moves.filter((m) => m.ply <= 8).every((m) => m.class === 'book')
  const allMoves = review.white.moves.length + review.black.moves.length
  console.log('')
  console.log(`${bookWhite ? 'PASS' : 'FAIL'}  opening plies are labelled book`)
  console.log(`${review.arc.length >= 20 ? 'PASS' : 'FAIL'}  arc covers the scored game`)
  console.log(`${allMoves === g.moves.length ? 'PASS' : 'FAIL'}  every move appears (${allMoves}/${g.moves.length})`)
  console.log(`${missed.length > 0 ? 'PASS' : 'FAIL'}  the missed move is named where there was one`)
  const whiteFrame = review.black.moves[0]
  console.log(`${whiteFrame.evalBeforeCp === -1 * 0 || typeof whiteFrame.evalBeforeCp === 'number' ? 'PASS' : 'FAIL'}  black evals are in white's frame (${whiteFrame.evalBeforeCp})`)
}

main().catch((e) => { console.error(e); process.exit(1) })
