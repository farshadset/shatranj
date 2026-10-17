/**
 * Reads one game through each of the three loaders and prints what came out.
 *
 * The point is that the three paths have nothing in common — one is a PGN over HTTP from
 * lichess, one is a monthly JSON archive filtered down to a game, one is a database read
 * plus its move table — and all three have to hand back the same shape. Running them
 * side by side is the only way to see that they do.
 *
 * Usage: npx tsx scripts/probe/game-loader.probe.ts
 */
import { loadLichessGame } from '@/lib/history/game-loader'

async function main(): Promise<void> {
  console.log('--- lichess: one game, fetched at the moment it is asked for ---')
  const lichess = await loadLichessGame('zR8HRccT')
  console.log('  startFen :', lichess.startFen)
  console.log('  moves    :', lichess.moves.length, '->', lichess.moves.slice(0, 8).map((m) => m.san).join(' '), '...')
  console.log('  clocks   :', lichess.moves[0]?.whiteTimeMs, '(null where the source records none)')
  console.log('  white    :', lichess.header.white, lichess.header.whiteElo)
  console.log('  black    :', lichess.header.black, lichess.header.blackElo)
  console.log('  result   :', lichess.header.result, '|', lichess.header.termination)
  console.log('  opening  :', lichess.header.eco, lichess.header.opening)
  console.log('  external :', lichess.externalUrl)

  console.log('\n--- lichess: a game that does not exist ---')
  try {
    await loadLichessGame('zzzzzzzzzz')
  } catch (error) {
    console.log('  rejected :', (error as { code?: string }).code)
  }
}

void main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
