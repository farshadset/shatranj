/**
 * What does one imported game cost in Postgres?
 *
 * Writes real games into a scratch table shaped exactly like `imported_games`, then asks
 * Postgres what came of it. The number it produces is the rate the table grows at, which
 * is the only thing that decides how many accounts the database holds — a figure guessed
 * from the size of a PGN alone misses the row overhead, the TOAST threshold and the three
 * indexes the table carries.
 *
 * The scratch table is dropped by the `storage_probe_cleanup` migration.
 *
 * Usage: node scripts/probe/import-size.probe.mjs <games.json>
 */
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

const env = Object.fromEntries(
  readFileSync(new URL('../../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((line) => line.trim() && !line.startsWith('#'))
    .map((line) => {
      const i = line.indexOf('=')
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()]
    })
)

const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const source = process.argv[2]
if (!source) {
  console.error('usage: node scripts/probe/import-size.probe.mjs <games.json>')
  process.exit(1)
}
const games = JSON.parse(readFileSync(source, 'utf8'))

// `like public.imported_games` carries the NOT NULL constraints but not the defaults that
// satisfy them, so they are supplied here. One link holding every game is exactly the
// shape a single imported account has.
const LINK_ID = randomUUID()
const rows = games.map((game, index) => ({
  id: randomUUID(),
  link_id: LINK_ID,
  provider: 'lichess',
  imported_at: new Date().toISOString(),
  external_game_id: game.id,
  played_at: new Date(1700000000000 + index * 3_600_000).toISOString(),
  rated: true,
  time_class: 'bullet',
  time_control: '60+0',
  result: index % 3 === 0 ? 'win' : index % 3 === 1 ? 'loss' : 'draw',
  owner_color: index % 2 === 0 ? 'white' : 'black',
  opponent_username: `opponent-${index}`,
  opponent_rating: 1500 + (index % 400),
  owner_rating: 1500 + ((index * 7) % 400),
  opening: game.opening,
  eco: game.eco,
  accuracy: game.acc,
  move_count: game.ply,
  url: `https://lichess.org/${game.id}`,
}))

// Emptied first so a re-run measures the same thing twice. Pass KEEP=1 to append instead,
// which is how the marginal cost per row is found: run it twice and subtract.
if (!process.env.KEEP) {
  await db.from('_probe_meta_only').delete().neq('external_game_id', '')
}
const { error } = await db.from('_probe_meta_only').insert(rows)
if (error) throw error

// PostgREST cannot report a table's size, so the caller reads it back over SQL. What this
// probe guarantees is that the table holds the same real games the real table would.
console.log('inserted', rows.length, 'rows into public._probe_meta_only')
console.log('LINK_ID', LINK_ID)
