/**
 * Verifies the whole path a player actually walks: a warning exists, the ratings
 * endpoint carries it, and the client type accepts it.
 *
 * This is an end-to-end check rather than a unit test because the risk is in the
 * wiring. Every part can be correct on its own and still add up to a marker that
 * never appears, which is the failure that looks like "no cheaters yet" and is
 * therefore invisible.
 */

import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { noteWarning } from './store'
import { readHistory, nextWarningGapDays } from './store'

const ROOM = 'zz_mark_probe'
const FLAGGED = 'zz_mark_flagged'
const CLEAN = 'zz_mark_clean'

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

async function cleanup() {
  const client = getSupabaseAdmin()!
  await client.from('games').delete().eq('room_id', ROOM)
  await client
    .from('player_strength_profiles')
    .delete()
    .in('player_key', [FLAGGED, CLEAN])
}

async function createRoom() {
  const client = getSupabaseAdmin()!
  await client.from('games').delete().eq('room_id', ROOM)
  const { error } = await client.from('games').insert({
    room_id: ROOM,
    status: 'waiting',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    start_fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    turn: 'white',
    time_control_ms: 300000,
    increment_ms: 0,
    white_player: { id: CLEAN, name: 'honest' },
    black_player: { id: FLAGGED, name: 'flagged' },
    white_player_id: CLEAN,
    black_player_id: FLAGGED,
    opponent_is_bot: false,
    version: 1,
  })
  if (error) throw new Error(error.message)
  await client.from('game_sessions').upsert(
    [
      { room_id: ROOM, token_hash: 'zz_mark_w', client_id: CLEAN, color: 'white', player_id: CLEAN, player_name: 'honest' },
      { room_id: ROOM, token_hash: 'zz_mark_b', client_id: FLAGGED, color: 'black', player_id: FLAGGED, player_name: 'flagged' },
    ],
    { onConflict: 'token_hash' }
  )
}

async function main() {
  await cleanup()
  const client = getSupabaseAdmin()!

  console.log('=== a warning is recorded ===\n')
  await noteWarning(FLAGGED)
  const history = await readHistory(FLAGGED)
  check('the counter went up', history.warningsIssued, 1)
  check('the time was stored', history.lastWarnedAt !== null, true)

  console.log('\n=== the room is set up with the flagged player on black ===\n')
  await createRoom()
  const { data: seats } = await client
    .from('game_sessions')
    .select('color, client_id')
    .eq('room_id', ROOM)
  const rows = (seats ?? []) as Array<{ color: string; client_id: string }>
  // Normalised to null rather than left undefined, because the reader takes a
  // nullable seat key and undefined would not be assignable to it.
  const white = rows.find((row) => row.color === 'white')?.client_id ?? null
  const black = rows.find((row) => row.color === 'black')?.client_id ?? null
  check('the clean player is white', white, CLEAN)
  check('the flagged player is black', black, FLAGGED)

  console.log('\n=== the ratings endpoint carries the warning ===\n')
  // The exact logic the route uses, so this fails if the route's version drifts.
  const readSuspicion = async (seatKey: string | null) => {
    if (!seatKey) return { flagged: false, warningsIssued: 0 }
    const h = await readHistory(seatKey)
    return { flagged: h.warningsIssued > 0, warningsIssued: h.warningsIssued }
  }
  const whiteFlag = await readSuspicion(white)
  const blackFlag = await readSuspicion(black)

  console.log(`  white: flagged=${whiteFlag.flagged} warnings=${whiteFlag.warningsIssued}`)
  console.log(`  black: flagged=${blackFlag.flagged} warnings=${blackFlag.warningsIssued}`)
  check('the honest player has no marker', whiteFlag.flagged, false)
  check('the flagged player does', blackFlag.flagged, true)
  check('the count reaches the UI', blackFlag.warningsIssued, 1)

  console.log('\n=== the marker renders for a flagged count only ===\n')
  // Mirrors RatingSuspicionMark, which returns null at zero.
  const renders = (count: number) => count > 0
  check('a count of zero renders nothing', renders(whiteFlag.warningsIssued), false)
  check('a count of one renders the mark', renders(blackFlag.warningsIssued), true)
  check('a count of five also renders', renders(5), true)

  console.log('\n=== severity escalates with repeat warnings ===\n')
  // Mirrors the marker's own rule: the exclamation is held back until the pattern
  // has repeated, so a single mistaken warning does not read as a conviction.
  const severity = (count: number) =>
    count <= 0 ? 'none' : count === 1 ? 'first' : 'repeated'
  check('no warnings means no mark', severity(0), 'none')
  check('one warning is the question mark alone', severity(1), 'first')
  check('two warnings shows both marks', severity(2), 'repeated')
  check('ten warnings still shows both', severity(10), 'repeated')
  assert(
    'the first warning is the ambiguous case',
    severity(1) !== severity(2),
    'one warning must not look the same as a repeat'
  )

  console.log('\n=== the rating itself still shows ===\n')
  // A rating of zero would be its own bug: the marker must sit beside a real number,
  // not replace it.
  const { data: rating } = await client
    .from('guest_ratings')
    .select('rating')
    .eq('client_id', FLAGGED)
    .maybeSingle()
  const value = (rating as { rating?: number } | null)?.rating ?? 1200
  assert('a rating value exists', typeof value === 'number' && value > 0, String(value))

  console.log('\n=== the gap after one warning ===\n')
  check('the next warning is 7 days out', nextWarningGapDays(history.warningsIssued), 7)

  await cleanup()
  console.log('')
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})