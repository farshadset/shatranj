/**
 * Reads a lichess export through the production path and prints what came out.
 *
 * Anonymous on purpose: the token raises the rate limit and nothing else, so this checks
 * that the parsing, the mapping and the classification are right without needing one.
 *
 * Usage: npx tsx scripts/probe/lichess-sync.probe.ts <username> [max]
 */
import { fetchLichessAccount, fetchLichessGames } from '../../src/lib/sync/providers/lichess'

async function main(): Promise<void> {
  const username = process.argv[2] ?? 'DrNykterstein'
  const max = Number(process.argv[3] ?? 20)

  const started = Date.now()
  const fetched = await fetchLichessGames({ username, max })

  console.log(`username   ${username}`)
  console.log(`games      ${fetched.games.length} kept, ${fetched.skipped} skipped`)
  console.log(`elapsed    ${Date.now() - started}ms`)

  const byClass: Record<string, number> = {}
  const byResult: Record<string, number> = {}
  for (const game of fetched.games) {
    byClass[game.timeClass ?? 'none'] = (byClass[game.timeClass ?? 'none'] ?? 0) + 1
    byResult[game.result] = (byResult[game.result] ?? 0) + 1
  }
  console.log('timeClass  ', byClass)
  console.log('result     ', byResult)

  for (const game of fetched.games.slice(0, 3)) {
    console.log('---')
    console.log('  id        ', game.externalGameId)
    console.log('  at        ', game.playedAt)
    console.log('  result    ', game.result, 'as', game.ownerColor)
    console.log('  opponent  ', game.opponentUsername, game.opponentRating)
    console.log('  owner     ', game.ownerRating)
    console.log('  eco       ', game.eco, '|', game.opening)
    console.log('  accuracy  ', game.accuracy)
    console.log('  plies     ', game.moveCount)
    console.log('  pgn bytes ', game.pgn?.length ?? 0)
  }

  // The identity path is only reachable with a token, so this says so rather than
  // pretending an anonymous call could exercise it.
  if (!process.env.LICHESS_ACCESS_TOKEN) {
    console.log('\nset LICHESS_ACCESS_TOKEN to also check fetchLichessAccount')
    return
  }
  const account = await fetchLichessAccount(process.env.LICHESS_ACCESS_TOKEN)
  console.log('\naccount    ', account.username, account.id)
  console.log('ratings    ', account.ratings)
}

void main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})