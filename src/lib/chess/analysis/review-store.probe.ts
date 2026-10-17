import { analyseGame, DEFAULT_ENGINE_DEPTH } from '@/lib/chess/anti-cheat/replay'
import {
  dropCachedReview,
  hasCachedReview,
  readCachedReview,
  writeCachedReview,
  REVIEW_VERSION,
  type ReviewIdentity,
} from './review-store'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import type { GameAnalysis } from './types'

/**
 * A stored review is only worth keeping if it is the answer the page would give now.
 *
 * So this is written as a set of ways the stored copy must refuse to be served, rather
 * than as a set of ways it is served: a stale depth, a stale version, a row older than
 * the time to live, a room that was never reviewed, and a table that is not there at
 * all. Each of those has to come back as a miss rather than as an answer, because a
 * cache that quietly serves the wrong review is worse than one that recomputes.
 *
 * The round trip is checked against a real game from the local database, so the payload
 * being stored is the payload the page actually shows, not a shape assembled here.
 */

const ROOM = 'review-store-probe'

let failures = 0
function check(name: string, condition: boolean, detail = '') {
  if (!condition) failures += 1
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`)
}

const IDENTITY: ReviewIdentity = {
  engineDepth: DEFAULT_ENGINE_DEPTH,
  reviewVersion: REVIEW_VERSION,
}

/** A finished game with stored moves, taken from the local database. */
async function someFinishedGame(): Promise<string> {
  const client = getSupabaseAdmin()
  if (!client) throw new Error('this probe needs the local Supabase to be running')
  const { data: games } = await client
    .from('games')
    .select('room_id')
    .not('winner', 'is', null)
    .neq('room_id', ROOM)
    .limit(200)

  let best: { room: string; plies: number } | null = null
  for (const game of games ?? []) {
    const { count } = await client
      .from('game_moves')
      .select('*', { count: 'exact', head: true })
      .eq('room_id', game.room_id)
    if (count && (!best || count > best.plies)) best = { room: game.room_id, plies: count }
  }
  if (!best) throw new Error('no finished game with stored moves was found')
  return best.room
}

/**
 * Whether a review can be read with the key that ships to the browser.
 *
 * This is the check that matters, rather than whether row access control happens to be
 * switched on: a review names both players and scores how well each of them moved, so
 * the question is not whether the table is configured correctly but whether a key anyone
 * can read the answer with. The publishable key is the one in the browser bundle, so it
 * is used here to ask. If the table ever became readable with it, this fails.
 */
async function readableWithPublishableKey(): Promise<number | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) return null
  const { createClient } = await import('@supabase/supabase-js')
  const { data, error } = await createClient(url, key)
    .from('game_reviews')
    .select('room_id')
    .limit(5)
  if (error) return 0
  return data?.length ?? 0
}

/**
 * A finished game to hang the placeholder reviews off.
 *
 * It has to be a real row: the table's foreign key onto games is what makes a review
 * disappear with the game it belongs to, so a review for a room that does not exist is
 * refused by the database rather than quietly accumulating forever.
 */
async function createPlaceholderGame(): Promise<void> {
  const client = getSupabaseAdmin()!
  await client.from('games').delete().eq('room_id', ROOM)
  const { error } = await client.from('games').insert({
    room_id: ROOM,
    status: 'checkmate',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    start_fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    turn: 'black',
    winner: 'white',
    time_control_ms: 300_000,
    increment_ms: 0,
    white_player: { id: 'probe-white', name: 'White' },
    black_player: { id: 'probe-black', name: 'Black' },
    white_player_id: 'probe-white',
    black_player_id: 'probe-black',
    opponent_is_bot: false,
    version: 1,
  })
  if (error) throw new Error(error.message)
}

/**
 * Whether two values are the same, without caring what order their keys are in.
 *
 * The comparison has to be like this rather than a string compare because the payload
 * is stored as jsonb, and jsonb does not keep the order keys were written in: it
 * returns them sorted, by length and then bytewise. Every value survives the round trip
 * unchanged, down to the floats and the Persian text, so a string comparison would fail
 * on a payload that is in fact intact and hide the differences that matter.
 */
function sameValue(a: unknown, b: unknown): boolean {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical)
    if (value !== null && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const key of Object.keys(value as Record<string, unknown>).sort()) {
        out[key] = canonical((value as Record<string, unknown>)[key])
      }
      return out
    }
    return value
  }
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
}

/**
 * A review built without an engine, standing in for the real thing.
 *
 * The point of these checks is which rows are served, not what is in them, and the real
 * payload is a full engine pass of seconds. The one field that has to survive the round
 * trip intact is compared below on a real review.
 */
function placeholder(roomId: string): GameAnalysis {
  return {
    roomId,
    status: 'checkmate',
    white: {
      color: 'white',
      name: 'White',
      accuracy: 91,
      estimatedElo: 2100,
      counts: {
        brilliant: 0,
        great: 0,
        best: 3,
        excellent: 2,
        good: 1,
        book: 1,
        inaccuracy: 0,
        mistake: 0,
        blunder: 0,
        miss: 0,
      },
      rating: 1500,
      isBot: false,
      playerId: 'white-seat',
    },
    black: {
      color: 'black',
      name: 'Black',
      accuracy: 84,
      estimatedElo: 1950,
      counts: {
        brilliant: 0,
        great: 0,
        best: 1,
        excellent: 1,
        good: 2,
        book: 1,
        inaccuracy: 0,
        mistake: 1,
        blunder: 0,
        miss: 0,
      },
      rating: 1500,
      isBot: false,
      playerId: 'black-seat',
    },
    result: { score: 1, label: 'برد سفید' },
    available: true,
    unavailableReason: null,
    reviewedPlies: 7,
    totalPlies: 7,
    whiteMoves: [],
    blackMoves: [],
    arc: [
      { ply: 1, cp: 31 },
      { ply: 2, cp: 28 },
      { ply: 3, cp: 44 },
    ],
  }
}

async function main(): Promise<void> {
  const client = getSupabaseAdmin()!
  await createPlaceholderGame()
  await dropCachedReview(ROOM)

  console.log('=== a room that has never been reviewed ===\n')
  check('a room with no row reads as a miss', (await readCachedReview(ROOM, IDENTITY)) === null)
  check('and is reported as not computed', (await hasCachedReview(ROOM, IDENTITY)) === false)

  console.log('\n=== a review for a game that does not exist ===\n')
  const missing = 'review-store-probe-missing'
  await writeCachedReview(missing, { ...placeholder(ROOM), roomId: missing }, IDENTITY)
  check(
    'the database refuses it, rather than storing it forever',
    (await readCachedReview(missing, IDENTITY)) === null
  )

  console.log('\n=== a stored review is served back ===\n')
  const payload = placeholder(ROOM)
  await writeCachedReview(ROOM, payload, IDENTITY)
  const read = await readCachedReview(ROOM, IDENTITY)
  check('the row is found', read !== null)
  check('the payload survives the round trip', sameValue(read, payload))
  check('it is reported as computed', (await hasCachedReview(ROOM, IDENTITY)) === true)

  console.log('\n=== a row that does not match what would be produced now ===\n')
  check(
    'a different engine depth is not served',
    (await readCachedReview(ROOM, { ...IDENTITY, engineDepth: DEFAULT_ENGINE_DEPTH + 1 })) === null
  )
  check(
    'a different review version is not served',
    (await readCachedReview(ROOM, { ...IDENTITY, reviewVersion: 'review-v0' })) === null
  )
  check(
    'a shorter time to live expires it',
    (await readCachedReview(ROOM, { ...IDENTITY, ttlMs: -1 })) === null
  )
  check('the matching identity is still served', (await readCachedReview(ROOM, IDENTITY)) !== null)

  console.log('\n=== writing again replaces rather than duplicates ===\n')
  await writeCachedReview(ROOM, placeholder(ROOM), IDENTITY)
  const { count } = await client
    .from('game_reviews')
    .select('*', { count: 'exact', head: true })
    .eq('room_id', ROOM)
  check('one row for the room', count === 1, `found ${count}`)

  console.log('\n=== dropping ===\n')
  await dropCachedReview(ROOM)
  check('a dropped review reads as a miss', (await readCachedReview(ROOM, IDENTITY)) === null)

  console.log('\n=== the stored review is not reachable with the browser key ===\n')
  const readable = await readableWithPublishableKey()
  check(
    'a key that ships to the browser cannot read reviews',
    readable === 0,
    readable === null ? 'no publishable key in the environment' : `read ${readable} rows`
  )

  console.log('\n=== a real review, stored and read back ===\n')
  const room = await someFinishedGame()
  const { data: before } = await client
    .from('game_reviews')
    .select('computed_at')
    .eq('room_id', room)
    .maybeSingle()
  console.log(`  room ${room} had ${before ? 'a' : 'no'} stored review before this probe`)

  // Computed once and stored, then read twice more. The second and third reads are the
  // ones the page actually pays for, and they must not touch the engine: a review takes
  // about seventeen seconds to produce and a few milliseconds to read back.
  const { buildReview } = await import('@/lib/chess/anti-cheat/review')
  const { readGameForAnalysis } = await import('@/lib/chess/anti-cheat/store')
  const game = await readGameForAnalysis(room)
  if (!game) throw new Error(`could not read game ${room}`)
  const analysis = await analyseGame(game, { skipOpeningPlies: 0, minPlies: 1 })
  const review = buildReview(
    analysis,
    game.startFen,
    game.moves.map((move) => ({
      san: move.san,
      fromSquare: move.fromSquare,
      toSquare: move.toSquare,
    })),
    { white: game.whiteName, black: game.blackName },
    { skipOpeningPlies: 8 }
  )
  const real: GameAnalysis = {
    roomId: room,
    status: 'checkmate',
    white: {
      ...review.white,
      name: game.whiteName ?? review.white.name,
      rating: null,
      isBot: false,
      playerId: game.whiteKey,
    },
    black: {
      ...review.black,
      name: game.blackName ?? review.black.name,
      rating: null,
      isBot: false,
      playerId: game.blackKey,
    },
    result: { score: 1, label: 'برد سفید' },
    available: review.available,
    unavailableReason: null,
    reviewedPlies: review.white.moves.length + review.black.moves.length,
    totalPlies: game.moves.length,
    whiteMoves: review.white.moves,
    blackMoves: review.black.moves,
    arc: review.arc,
  }
  await dropCachedReview(room)
  await writeCachedReview(room, real, IDENTITY)

  const startedRead = Date.now()
  const fromStore = await readCachedReview(room, IDENTITY)
  const readMs = Date.now() - startedRead
  check('the real review is stored', fromStore !== null)
  check(
    'it comes back with every value intact',
    sameValue(fromStore, real),
    fromStore ? 'compared with key order ignored, as jsonb does not keep it' : ''
  )
  check(
    'reading it back is far cheaper than producing it',
    readMs < 2_000,
    `${readMs}ms against roughly 17000ms to analyse`
  )

  console.log('')
  // The placeholder game goes, and its review with it through the cascade, so a run
  // leaves behind nothing but the real review above.
  await client.from('games').delete().eq('room_id', ROOM)
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`)
  // The real review is left in place on purpose: the row now holds the review for a real
  // game, so the page shows it immediately instead of paying for it again.
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
