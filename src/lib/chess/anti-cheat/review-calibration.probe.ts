import { Chess } from 'chess.js'
import { analyseGame } from './replay'
import { buildReview, CLASS_LABELS, CLASS_ORDER } from './review'
import type { GameForAnalysis } from './types'

/**
 * How stable the classification is across search depths.
 *
 * There is no published ground truth for move labels, so the only reference this
 * repo can calibrate against is its own deeper search: the same game reviewed at
 * depth eight (the free ceiling) and at twelve. A class that agrees across the two
 * is a class the shallow review can be trusted with; one that disagrees is where a
 * label is mostly the depth talking. The brilliant check is included with a
 * plausible seat rating, so its generosity is exercised too.
 *
 *   npx tsx src/lib/chess/anti-cheat/review-calibration.probe.ts
 */

function buildGame(san: string[]): GameForAnalysis {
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
      whiteTimeMs: 600_000,
      blackTimeMs: 600_000,
    }
  })
  return {
    roomId: 'review-calibration',
    startFen: new Chess().fen(),
    moves,
    whiteKey: 'w',
    blackKey: 'b',
    whiteName: 'سفید',
    blackName: 'سیاه',
    opponentIsBot: false,
    timeControlMs: 600_000,
    incrementMs: 0,
  }
}

const DEPTHS = [8, 12] as const
const SEAT_RATING = 1200

async function main() {
  const { generateGame } = await import('./generate-game')
  const generated = await generateGame({ plies: 30, skipEvery: 4 })
  const game = buildGame(generated.san)

  const byDepth = new Map<number, Map<number, string>>()
  const counts = new Map<number, Record<string, number>>()

  for (const depth of DEPTHS) {
    console.log(`searching at depth ${depth}…`)
    const analysis = await analyseGame(game, {
      engineDepth: depth,
      minPlies: 8,
      skipOpeningPlies: 6,
    })
    const review = buildReview(
      analysis,
      game.startFen,
      game.moves,
      { white: 'سفید', black: 'سیاه' },
      { whiteRating: SEAT_RATING, blackRating: SEAT_RATING },
    )
    const perPly = new Map<number, string>()
    const tally: Record<string, number> = {}
    for (const side of [review.white, review.black]) {
      for (const move of side.moves) {
        perPly.set(move.ply, move.class)
        tally[move.class] = (tally[move.class] ?? 0) + 1
      }
    }
    byDepth.set(depth, perPly)
    counts.set(depth, tally)
  }

  console.log('\ndepth | classes')
  for (const depth of DEPTHS) {
    const tally = counts.get(depth) ?? {}
    const line = CLASS_ORDER.filter((c) => tally[c])
      .map((c) => `${CLASS_LABELS[c]}=${tally[c]}`)
      .join('  ')
    console.log(`${String(depth).padStart(5)} | ${line}`)
  }

  const shallow = byDepth.get(DEPTHS[0]) ?? new Map()
  const deep = byDepth.get(DEPTHS[DEPTHS.length - 1]) ?? new Map()
  const shared = [...shallow.keys()].filter((ply) => deep.has(ply))
  const agree = shared.filter((ply) => shallow.get(ply) === deep.get(ply)).length
  console.log(
    `\nagreement depth ${DEPTHS[0]} vs ${DEPTHS[DEPTHS.length - 1]}: ${agree}/${shared.length} plies (${Math.round(
      (agree / Math.max(1, shared.length)) * 100,
    )}%)`,
  )
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
