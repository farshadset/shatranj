/**
 * Replaces farshad777's seeded sim games with real lichess games so the
 * history tab test reads from a real account.
 *
 * The 41 sim rooms of the `games` table (and their plies) leave; a lichess
 * link of the same shape the sync flow writes is attached to the owner, the
 * provider's own reader fills `imported_games` through the same upsert the
 * import runs on, and the link's import stamp is set. The result merges into
 * the history exactly the way a genuinely connected lichess account would.
 *
 *   npx tsx scripts/seed-lichess-history.mts [owner] [lichessUser] [count]
 */
import {
  fetchLichessGames,
  lichessUserAgent,
} from '../src/lib/sync/providers/lichess'
import {
  unlinkAccount,
  upsertImportedGames,
  upsertLinkedAccount,
  recordImportFinished,
} from '../src/lib/sync/link-store'
import fs from 'node:fs'
// tsx does not read `.env.local` the way `next dev` does, and the persistence
// layer opens its client from those keys, so the file is loaded by hand first.
for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const match = line.match(/^(\w+)=(.*)$/)
  if (match && !process.env[match[1]]) {
    process.env[match[1]] = match[2].replace(/^"|"$/g, '')
  }
}
import { getSupabaseAdmin } from '../src/lib/profile/supabase-persistence'

const OWNER = process.argv[2] ?? 'farshad777'
const WHO = process.argv[3] ?? 'drnykterstein'
const WANT = Number(process.argv[4] ?? 41)

const admin = getSupabaseAdmin()
if (!admin) throw new Error('no persistence configured for the test seeding')

console.log(`owner=${OWNER} who=${WHO} want=${WANT} ua=${lichessUserAgent()}`)

// 1. The sim rooms and the plies the earlier backfill wrote for them.
for (const room of ['sim-%']) {
  const { data: rooms, error } = await admin.from('games').select('room_id').like('room_id', room)
  if (error) throw new Error(error.message)
  for (const { room_id } of rooms ?? []) {
    const { error: movesError } = await admin.from('game_moves').delete().eq('room_id', room_id)
    if (movesError) throw new Error(movesError.message)
  }
  const { error: gamesError } = await admin.from('games').delete().like('room_id', room)
  if (gamesError) throw new Error(gamesError.message)
  console.log(`deleted sim rooms (${rooms?.length ?? 0}) from the games table`)
}

// 2. A stale lichess link with another body must not survive underneath.
await unlinkAccount(OWNER, 'lichess')
await unlinkAccount(OWNER, 'chesscom')

// 3. The real games, read the way the live import reads them.
const { games, skipped } = await fetchLichessGames({ username: WHO, max: WANT })
console.log(`lichess reader: stored ${games.length}, unreadable ${skipped}`)
if (games.length === 0) throw new Error('nothing usable came off lichess')

// 4. The link row the merge counts on, written through the store's own upsert.
const link = await upsertLinkedAccount({
  provider: 'lichess',
  ownerUsername: OWNER,
  ownerKind: 'account',
  externalId: null,
  externalUsername: WHO,
  profile: {
    username: WHO,
    displayName: null,
    avatarUrl: null,
    country: null,
    title: null,
    joinedAt: null,
    lastOnlineAt: null,
    followCount: null,
  },
  ratings: {},
  totalGames: null,
  verified: false,
  verificationMethod: 'username_only',
})

// 5. The rows themselves, in the same column shape the import writes.
const WRITE_BATCH = 25
let wrote = 0
for (let index = 0; index < games.length; index += WRITE_BATCH) {
  const batch = games.slice(index, index + WRITE_BATCH)
  const rows = batch.map((game) => ({
    provider: 'lichess',
    external_game_id: game.externalGameId,
    played_at: game.playedAt,
    rated: game.rated,
    time_class: game.timeClass,
    time_control: game.timeControl,
    rules: 'chess',
    result: game.result,
    owner_color: game.ownerColor,
    opponent_username: game.opponentUsername,
    opponent_rating: game.opponentRating,
    owner_rating: game.ownerRating,
    opening: game.opening,
    eco: game.eco,
    accuracy: game.accuracy,
    move_count: game.moveCount,
    url: game.url,
  }))
  wrote += await upsertImportedGames(link.id, 'lichess', rows)
}

console.log(`wrote ${wrote} imported game rows`)

// 6. The link needs its import to have "happened", or the badges call it stale.
await recordImportFinished(OWNER, 'lichess', wrote)
console.log('done')
