import { Chess } from 'chess.js'
import { analyseGame } from './replay'
import { buildReview, CLASS_ORDER, CLASS_LABELS } from './review'
import { analyseBimodality } from './bimodality'
import type { GameForAnalysis } from './types'

/**
 * The review has to be judged on a game with mistakes in it.
 *
 * The Ruy Lopez is a book line, so every move matches the engine and the review
 * correctly reports near-perfect accuracy. That proves nothing about whether a
 * blunder is detected, which is the part that matters: a classification that never
 * produces a bad verdict is worthless.
 *
 * So two games are built here. The first plays a real opening and then throws the
 * queen away. The second is played by an engine at a weakened level so it contains
 * ordinary mistakes rather than a single cartoon blunder.
 */

function buildGame(san: string[], thinkMs: (ply: number) => number): GameForAnalysis {
  const chess = new Chess()
  let white = 600_000
  let black = 600_000
  const moves = san.map((moveSan, index) => {
    const move = chess.move(moveSan)
    if (!move) throw new Error(`illegal move at ply ${index + 1}: ${moveSan}`)
    const spent = thinkMs(index)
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
    roomId: 'review-probe-2',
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

let failures = 0
function check(name: string, actual: unknown, expected: unknown) {
  const ok = actual === expected
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: got ${String(actual)}, want ${String(expected)}`)
}
function assert(name: string, condition: boolean) {
  if (!condition) failures += 1
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}`)
}

/**
 * A real opening followed by periodic second-best moves, which is the shape of an
 * ordinary club game: mostly sound, with a genuine mistake every few plies. This is
 * what a classification has to be judged on, since a book line scores perfectly by
 * definition.
 */
async function sloppyGame() {
  const { generateGame } = await import('./generate-game')
    return generateGame({ plies: 30, skipEvery: 4 })
}

async function runGame(
  label: string,
  san: string[],
  thinkMs: (ply: number) => number
) {
  const game = buildGame(san, thinkMs)
  const analysis = await analyseGame(game, { minPlies: 8, skipOpeningPlies: 6 })
  const review = buildReview(
    analysis,
    game.startFen,
    game.moves,
    { white: 'علی', black: 'سارا' },
    { skipOpeningPlies: 6 }
  )

  console.log(`=== ${label} ===`)
  for (const side of [review.white, review.black]) {
    const tally = CLASS_ORDER.filter((c) => side.counts[c] > 0)
      .map((c) => `${CLASS_LABELS[c]}=${side.counts[c]}`)
      .join('  ')
    console.log(`  ${side.name.padEnd(5)} elo=${side.estimatedElo} acc=${side.accuracy}  ${tally}`)
  }
  const worst = [...review.black.moves, ...review.white.moves]
    .sort((a, b) => b.expectedPointsLost - a.expectedPointsLost)
    .slice(0, 4)
  console.log('  worst moves found:')
  for (const move of worst) {
    console.log(
      `    ${move.color[0]} ply ${String(move.ply).padStart(2)} ${move.san.padEnd(6)} ${CLASS_LABELS[move.class].padEnd(8)} lost ${move.expectedPointsLost} (${move.cpLoss}cp)`
    )
  }
  console.log('')
  return { analysis, review }
}

async function main() {
  const generated = await sloppyGame()
  console.log(`generated ${generated.san.length} legal plies, deviating at ${generated.sloppyAt.join(', ')}\n`)

  const sloppy = await runGame(
    'opening played well, then periodic mistakes',
    generated.san,
    (ply) => [1200, 5400, 2400, 7300, 800, 3100, 6600, 4800, 1500, 3900][ply % 10]
  )

  const bookLine = await runGame(
    'pure book line, no mistakes',
    ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O', 'h3', 'Nb8', 'd4', 'Nbd7'],
    (ply) => [820, 3400, 1900, 6100, 430, 2600, 7100, 5200][ply % 8]
  )

  console.log('=== what the review must get right ===\n')

  const messy = [...sloppy.review.white.moves, ...sloppy.review.black.moves]
  const good = [...bookLine.review.white.moves, ...bookLine.review.black.moves]

  // The core requirement: a game with real mistakes must not come out clean.
  const messyBad = messy.filter((m) => m.class === 'blunder' || m.class === 'mistake').length
  const goodBad = good.filter((m) => m.class === 'blunder' || m.class === 'mistake').length

  console.log(`  messy game: ${messyBad} mistakes/blunders out of ${messy.length}`)
  console.log(`  book line:  ${goodBad} mistakes/blunders out of ${good.length}`)
  console.log('')

  assert('a messy game contains mistakes', messyBad > 0)
  assert('a book line contains none', goodBad === 0)
  assert(
    'a messy game scores below a book line',
    ((sloppy.review.white.accuracy ?? 100) + (sloppy.review.black.accuracy ?? 100)) <
      ((bookLine.review.white.accuracy ?? 100) + (bookLine.review.black.accuracy ?? 100))
  )

  const losses = messy.map((m) => m.expectedPointsLost)
  assert(
    'expected points lost stays within 0 to 1',
    losses.every((value) => value >= 0 && value <= 1)
  )
  assert(
    'at least one move is rated best',
    messy.some((m) => m.class === 'best')
  )
  assert(
    'accuracy is a valid percentage for both sides',
    [sloppy.review.white, sloppy.review.black].every(
      (side) => side.accuracy !== null && side.accuracy >= 0 && side.accuracy <= 100
    )
  )

  // And the anti-cheat side must still read this as honest play.
  const bimodal = analyseBimodality(sloppy.analysis.white, 2200)
  console.log(`  bimodality on messy honest play: ${bimodal.bimodal} gap=${bimodal.gap}`)
  assert('a messy but honest game is not bimodal', bimodal.bimodal === false)

  console.log('')
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
