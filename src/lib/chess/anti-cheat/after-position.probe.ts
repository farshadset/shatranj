import { Chess } from 'chess.js'
import { analyseGame } from './replay'
import { buildReview } from './review'
import type { GameForAnalysis } from './types'

/**
 * Every move is judged by what it left behind, and that includes the last one.
 *
 * The position after move i is the position before move i + 1, so the whole game is
 * one pass over the engine and the "after" evaluation of each move is read out of the
 * next result rather than searched for again. The single exception is the position the
 * game ended in: it is an "after" with no matching "before", so it has to be asked
 * about in its own right, appended to the same request.
 *
 * Getting that exception wrong is silent. An earlier version left it out and the last
 * move of every unfinished game came back with no evaluation after it, which dropped it
 * out of the review entirely, along with the move that had actually decided the game.
 * Nothing failed and nothing looked wrong; the move list was just quietly one short.
 *
 * So this asserts the consequence rather than the shape of the code, because the
 * consequence is what a reader cares about and what a rewrite would break.
 */

let failures = 0
function check(name: string, condition: boolean, detail = '') {
  if (!condition) failures += 1
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`)
}

/**
 * A legal game that is still going when the recording stops, which is the case the
 * exception exists for. Built by random legal play with a fixed seed rather than
 * written out, so it is legal by construction and identical on every run.
 */
function unfinishedGame(plies: number): GameForAnalysis {
  let seed = 20240117
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const chess = new Chess()
  const moves: GameForAnalysis['moves'] = []
  let white = 600_000
  let black = 600_000

  while (moves.length < plies && !chess.isGameOver()) {
    const legal = chess.moves({ verbose: true })
    const chosen = legal[Math.floor(next() * legal.length)]
    const played = chess.move(chosen.san)
    const spent = 800 + (moves.length % 5) * 150
    if (played.color === 'w') white = Math.max(0, white - spent)
    else black = Math.max(0, black - spent)
    moves.push({
      ply: moves.length + 1,
      san: played.san,
      fromSquare: played.from,
      toSquare: played.to,
      createdAt: new Date(moves.length * 2000),
      whiteTimeMs: white,
      blackTimeMs: black,
    })
  }
  if (chess.isGameOver()) throw new Error('the generated game ended early')

  return {
    roomId: 'after-position-probe',
    startFen: new Chess().fen(),
    moves,
    whiteKey: 'w',
    blackKey: 'b',
    whiteName: 'White',
    blackName: 'Black',
    opponentIsBot: false,
    timeControlMs: 600_000,
    incrementMs: 0,
  }
}

/** Scholar's mate, so the final position is one with no legal move in it. */
const MATE = ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#']

function mateGame(): GameForAnalysis {
  const chess = new Chess()
  let white = 600_000
  let black = 600_000
  const moves = MATE.map((moveSan, index) => {
    const move = chess.move(moveSan)
    const spent = 1500
    if (move.color === 'w') white = Math.max(0, white - spent)
    else black = Math.max(0, black - spent)
    return {
      ply: index + 1,
      san: moveSan,
      fromSquare: move.from,
      toSquare: move.to,
      createdAt: new Date(index * 2000),
      whiteTimeMs: white,
      blackTimeMs: black,
    }
  })
  return {
    roomId: 'after-position-mate',
    startFen: new Chess().fen(),
    moves,
    whiteKey: 'w',
    blackKey: 'b',
    whiteName: 'White',
    blackName: 'Black',
    opponentIsBot: false,
    timeControlMs: 600_000,
    incrementMs: 0,
  }
}

async function main(): Promise<void> {
  // Depth 8 because what is under test is which result is paired with which ply, and
  // that does not vary with depth. Searching deeper here would only make the probe
  // slower without testing anything more.
  const analyse = (game: GameForAnalysis, skipOpeningPlies: number) =>
    analyseGame(game, { skipOpeningPlies, minPlies: 1, engineDepth: 8 })

  console.log('=== a game that is still going when the recording stops ===\n')
  const going = unfinishedGame(24)
  for (const skip of [0, 8]) {
    const analysis = await analyse(going, skip)
    const everyPly = [...analysis.white.plies, ...analysis.black.plies]
    const unjudged = everyPly.filter((ply) => ply.evalAfterCp === null)
    const lastOfGame = everyPly.reduce((a, b) => (a.ply > b.ply ? a : b))
    check(
      `every ply has an evaluation after it (opening ${skip} skipped)`,
      unjudged.length === 0,
      unjudged.length === 0 ? '' : `unjudged plies ${unjudged.map((p) => p.ply).join(', ')}`
    )
    check(
      `the last move of the game is judged (opening ${skip} skipped)`,
      lastOfGame.evalAfterCp !== null,
      `ply ${lastOfGame.ply}`
    )
    check(
      `the analysed window still ends on the last ply (opening ${skip} skipped)`,
      lastOfGame.ply === going.moves.length,
      `analysed to ply ${lastOfGame.ply} of ${going.moves.length}`
    )
  }

  console.log('\n=== the review lists every move, last one included ===\n')
  const analysis = await analyse(going, 0)
  const review = buildReview(
    analysis,
    going.startFen,
    going.moves.map((move) => ({
      san: move.san,
      fromSquare: move.fromSquare,
      toSquare: move.toSquare
    })),
    { white: going.whiteName, black: going.blackName },
    { skipOpeningPlies: 8 }
  )
  const listed = [...review.white.moves, ...review.black.moves]
  check(
    'the review lists one move per ply',
    listed.length === going.moves.length,
    `${listed.length} listed, ${going.moves.length} played`
  )
  const lastReviewed = listed.reduce((a, b) => (a.ply > b.ply ? a : b))
  check(
    'the last move appears in the review',
    lastReviewed.ply === going.moves.length,
    `last listed is ply ${lastReviewed.ply}`
  )

  console.log('\n=== a game that ends in mate ===\n')
  const mate = await analyse(mateGame(), 0)
  const mating = [...mate.white.plies, ...mate.black.plies].reduce((a, b) =>
    a.ply > b.ply ? a : b
  )
  check(
    'the mating move is judged, from the rules rather than the engine',
    mating.evalAfterCp !== null,
    `ply ${mating.ply} evalAfterCp=${String(mating.evalAfterCp)}`
  )

  console.log('')
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
