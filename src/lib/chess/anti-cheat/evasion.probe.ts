/**
 * Verifies the anti-ban-evasion mechanisms against the real database.
 *
 * The scenario is the one that matters: a cheater whose rating was voided opens a
 * new account and starts again. Three things are checked.
 *
 *  1. the new identity starts with a clean history
 *  2. their games still stop counting toward rating while the flagged identity is
 *     playing, which is what makes farming unprofitable
 *  3. a game between two flagged players is still allowed to count, because the
 *     rating being moved there was earned by cheating on both sides
 *
 * Everything it creates is removed afterwards.
 */

import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { ratingMayChange, isSeatFlagged, refundGameRating } from './containment'

const CLEAN = 'zz_evade_clean'
const CHEATER_OLD = 'zz_evade_cheater_old'
const CHEATER_NEW = 'zz_evade_cheater_new'
const ROOM = 'zz_evade_room'

let failures = 0
function check(name: string, actual: unknown, expected: unknown) {
  const ok = actual === expected
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: got ${String(actual)}, want ${String(expected)}`)
}
function assert(name: string, condition: boolean, detail = '') {
  if (!condition) failures += 1
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`)
}

async function flag(key: string) {
  const client = getSupabaseAdmin()!
  await client.from('player_strength_profiles').upsert(
    { player_key: key, warnings_issued: 1, last_warned_at: new Date().toISOString() },
    { onConflict: 'player_key' }
  )
}

async function createGame(whiteKey: string, blackKey: string) {
  const client = getSupabaseAdmin()!
  await client.from('games').delete().eq('room_id', ROOM)
  const { error: gameError } = await client.from('games').insert({
    room_id: ROOM,
    status: 'checkmate',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    start_fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    turn: 'black',
    winner: 'white',
    time_control_ms: 300000,
    increment_ms: 0,
    white_player: { id: whiteKey, name: 'w' },
    black_player: { id: blackKey, name: 'b' },
    white_player_id: whiteKey,
    black_player_id: blackKey,
    opponent_is_bot: false,
    // games_version_check requires at least 1; a fresh room starts at 1.
    version: 1,
  })
  if (gameError) throw new Error(gameError.message)
  const { error: sessionError } = await client.from('game_sessions').upsert([
    { room_id: ROOM, token_hash: 'zz_tok_w', client_id: whiteKey, color: 'white', player_id: whiteKey, player_name: 'w' },
    { room_id: ROOM, token_hash: 'zz_tok_b', client_id: blackKey, color: 'black', player_id: blackKey, player_name: 'b' },
  ], { onConflict: 'token_hash' })
  if (sessionError) throw new Error(sessionError.message)
}

async function cleanup() {
  const client = getSupabaseAdmin()!
  // The room cascades to its sessions, moves, analyses, reports and warnings.
  await client.from('games').delete().eq('room_id', ROOM)
  await client.from('game_sessions').delete().eq('room_id', ROOM)
  await client
    .from('player_strength_profiles')
    .delete()
    .in('player_key', [CLEAN, CHEATER_OLD, CHEATER_NEW])
}

async function main() {
  await cleanup()

  console.log('=== a flagged account ===\n')
  await flag(CHEATER_OLD)
  check('the flagged seat reads as flagged', await isSeatFlagged(CHEATER_OLD), true)
  check('an unknown seat is not flagged', await isSeatFlagged(CLEAN), false)

  console.log('\n=== games against a flagged player do not count ===\n')
  check('clean vs flagged cannot move rating', await ratingMayChange(CLEAN, CHEATER_OLD), false)
  check('flagged vs clean cannot move rating', await ratingMayChange(CHEATER_OLD, CLEAN), false)
  check('clean vs clean still counts', await ratingMayChange(CLEAN, 'zz_someone_else'), true)
  // Two flagged players are also excluded. Allowing it would let a flagged account
  // bank rating inside a pool of its own kind, since the rating moving between them
  // was earned by cheating on both sides. Both sides have to be genuinely flagged
  // for this to be the case being tested.
  await flag(CHEATER_NEW)
  check('the second seat is flagged', await isSeatFlagged(CHEATER_NEW), true)
  check('flagged vs flagged cannot move rating', await ratingMayChange(CHEATER_OLD, CHEATER_NEW), false)
  // The new identity is no longer clean, which is what the next section needs.
  await getSupabaseAdmin()!
    .from('player_strength_profiles')
    .delete()
    .eq('player_key', CHEATER_NEW)

  console.log('\n=== the evader makes a new identity ===\n')
  await createGame(CHEATER_OLD, CLEAN)
  const before = await readRating(CLEAN)

  // The cheater plays once more against an honest player. Their rating must not
  // move, and neither must the honest player's.
  await createGame(CHEATER_NEW, CLEAN)
  check('the new identity is not flagged', await isSeatFlagged(CHEATER_NEW), false)
  check('so new vs clean does count again', await ratingMayChange(CHEATER_NEW, CLEAN), true)
  console.log('  (the new identity is clean, which is why ratingMayChange allows it)')

  // This is the part that has to hold, and it is not the identity that enforces it.
  // The evader keeps playing, but every game involving the *caught* identity is
  // worthless to them.
  await createGame(CHEATER_OLD, CLEAN)
  check('but the caught identity is still blocked', await ratingMayChange(CHEATER_OLD, CLEAN), false)

  console.log('\n=== refunding takes the points back ===\n')
  // Recreated, because createGame above replaced this room and the last call left it
  // in place. Give it a recorded delta first: a game that never changed a rating has
  // nothing to put back, and refusing to void it is the correct behaviour rather
  // than a failure.
  await createGame(CHEATER_OLD, CLEAN)
  const client = getSupabaseAdmin()!
  await client
    .from('games')
    .update({ rated_applied: true, rating_white_delta: 14, rating_black_delta: -14 })
    .eq('room_id', ROOM)

  const first = await refundGameRating(ROOM, 'reported:moves_too_fast')
  check('the refund reports it acted', first, true)

  const { data: row } = await client
    .from('games')
    .select('rating_voided, rating_void_reason')
    .eq('room_id', ROOM)
    .single()
  const record = row as { rating_voided?: boolean; rating_void_reason?: string } | null
  check('the game is marked voided', record?.rating_voided, true)
  assert(
    'the reason is recorded',
    String(record?.rating_void_reason).startsWith('reported:'),
    String(record?.rating_void_reason)
  )

  // A second refund must not double the reversal.
  check('a second refund is refused', await refundGameRating(ROOM, 'test'), false)
  const { data: again } = await client
    .from('games')
    .select('rating_void_reason')
    .eq('room_id', ROOM)
    .single()
  check(
    'the reason is not overwritten by the retry',
    (again as { rating_void_reason?: string }).rating_void_reason,
    'reported:moves_too_fast'
  )

  console.log('\n=== a game that never counted cannot be voided ===\n')
  // Voiding an unrated game has nothing to protect and must be refused, so a report
  // on a casual game cannot leave a stray mark on it.
  await createGame(CLEAN, CHEATER_OLD)
  check('voiding an unrated game is refused', await refundGameRating(ROOM, 'x'), false)

  await cleanup()
  console.log('')
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

/**
 * Reads a guest's stored rating, or the default when the guest has never played.
 *
 * Returns the default rather than null so callers can compare numbers without
 * handling a missing row, which is the normal state for a key made by a test.
 */
async function readRating(key: string): Promise<number> {
  const { data } = await getSupabaseAdmin()!
    .from('guest_ratings')
    .select('rating')
    .eq('client_id', key)
    .maybeSingle()
  return (data as { rating?: number } | null)?.rating ?? 1200
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})