// Backfills the seeded sim games with the plies of real, famous lichess
// games so the history rows preview like a real account's. The ends used are
// picked to resemble the recorded result (a win row gets a win, a draw row a
// draw), and `move_count` is kept in step with what was actually written.
//
//   node scripts/backfill-sim-moves.mjs
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { Chess } from 'chess.js'

const env = Object.fromEntries(
  fs
    .readFileSync('.env.local', 'utf8')
    .split('\n')
    .map((line) => line.match(/^(\w+)=(.*)$/))
    .filter(Boolean)
    .map((match) => [match[1], match[2].replace(/^"|"$/g, '')])
)

const admin = createClient(
  env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY
)

/** Chess.com's strongest accounts: who these games belong to is on purpose — Magnus, Hikaru, Fabiano, Ding. */
const FAMOUS = ['DrNykterstein', 'hikaru', 'fabianocaruana', 'dingliren', 'privyanov']

/** ndjson fields: the `moves` string is the game in UCI. */
async function fetchPool(username) {
  try {
    const response = await fetch(
      `https://lichess.org/api/games/user/${username}?max=10&moves=true&clocks=false&evals=false&opening=false`,
      { headers: { Accept: 'application/x-ndjson' } }
    )
    if (!response.ok) return []
    return (await response.text())
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line)
        } catch {
          return null
        }
      })
      .filter(Boolean)
  } catch {
    return []
  }
}

/** lichess ships the game body as space-separated SAN, so it replays directly. */
function parseGamePlies(sanLine, roomId) {
  const chess = new Chess()
  const plies = []
  for (const san of (sanLine ?? '').split(' ')) {
    if (!san || san === '..') break
    let move
    try {
      move = chess.move(san)
    } catch {
      break
    }
    plies.push({
      room_id: roomId,
      ply: plies.length + 1,
      san: move.san,
      from_square: move.from,
      to_square: move.to,
      piece: move.piece,
      white_time_ms: Math.max(2_000, 120_000 - (plies.length + 1) * 1_500),
      black_time_ms: Math.max(2_000, 120_000 - (plies.length + 1) * 1_500 - 750),
    })
  }
  return plies
}

console.log('reading the famous players...')
const pool = []
for (const username of FAMOUS) {
  const games = await fetchPool(username)
  console.log(`${username}: ${games.length} games`)
  pool.push(...games.slice(0, 4))
}

const wins = pool.filter((game) => game.winner === 'white' || game.winner === 'black')
const draws = pool.filter((game) => game.winner === undefined || game.winner === null)

const { data: games } = await admin
  .from('games')
  .select('room_id, move_count, time_control_ms, status, winner')
  .like('room_id', 'sim-%')
  .gt('move_count', 0)

if (!games || games.length === 0) {
  console.log('no sim games found')
  process.exit(0)
}

const targets = []
for (const game of games) {
  const { count, error } = await admin
    .from('game_moves')
    .select('id', { count: 'exact', head: true })
    .eq('room_id', game.room_id)
  if (error) {
    console.error(game.room_id, 'count failed', error.message)
    continue
  }
  // This script is test data maintenance: a sim room whose plies came from an
  // earlier run of this same script is rewritten, not skipped.
  targets.push(game)
}

console.log(`${targets.length} of ${games.length} sim games need plies`)

let winIndex = 0
let drawIndex = 0
for (const game of targets) {
  // A draw row is seeded with a draw, everything else with somebody's win, so
  // the preview does not contradict the result the row prints beside it.
  const isDraw = game.status === 'draw'
  const sourceGame = isDraw && draws.length > 0
    ? draws[drawIndex++ % draws.length]
    : isDraw
      ? pool[drawIndex++ % Math.max(1, pool.length)]
      : wins[winIndex++ % Math.max(1, wins.length)]

  if (!sourceGame) {
    console.error(game.room_id, 'pool empty — left without plies')
    continue
  }

  const plies = parseGamePlies(sourceGame.moves ?? '', game.room_id)
  if (plies.length < 4) {
    console.error(game.room_id, 'replayed nothing usable')
    continue
  }

  // Rewriting means the room's earlier plies go first; the store keeps the
  // preview's plies and no strays.
  await admin.from('game_moves').delete().eq('room_id', game.room_id)
  const { error } = await admin.from('game_moves').insert(plies)
  if (error) {
    console.error(game.room_id, 'insert failed', error.message)
    continue
  }

  // The rows' count of moves was invented by the seeder; the real game now on
  // the board is the count the interface should print.
  await admin.from('games').update({ move_count: Math.ceil(plies.length / 2) }).eq('room_id', game.room_id)
  console.log(
    `${game.room_id} <- ${sourceGame.players?.white?.user?.id ?? '?'} vs ${sourceGame.players?.black?.user?.id ?? '?'} (${plies.length} plies)`
  )
}
