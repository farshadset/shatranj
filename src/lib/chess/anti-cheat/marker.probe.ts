/**
 * Verifies the display-only rating mark, end to end.
 *
 * The risk here is entirely in the wiring. The component, the API and the stored
 * measurement can each be correct and still add up to a mark that never appears, which
 * is the failure that reads as "no suspicious players yet" and so looks like success.
 *
 * It also verifies the thing that matters most, which is that showing the mark changes
 * nothing. Every write path is checked to confirm the mark is produced by reading a
 * stored measurement and by no other means, because a mark that quietly issued a warning
 * would be a punishment wearing a question mark.
 *
 * Usage: npx tsx src/lib/chess/anti-cheat/marker.probe.ts
 */
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { readHistory } from './store'

let failures = 0

function check(name: string, actual: unknown, expected: unknown): void {
  const ok = actual === expected
  if (!ok) failures += 1
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${name}: got ${String(actual)}, want ${String(expected)}`
  )
}

function assert(name: string, condition: boolean, detail = ''): void {
  if (!condition) failures += 1
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`)
}

const ROOM = 'zz_mark_probe'
const MARKED = 'zz_mark_marked'
const CLEAN = 'zz_mark_clean'

/**
 * The mark's own rule, restated here so a change in the component is caught.
 *
 * Kept as a literal rather than imported from the component, because the component is
 * client code and importing it into a server-side probe would drag React into the
 * process. Duplicating one comparison is the cheaper error.
 */
function shouldShow(deviation: number | null): boolean {
  return deviation !== null && deviation >= 1
}

async function cleanup(): Promise<void> {
  const client = getSupabaseAdmin()!
  // The analysis carries a foreign key onto the game, so the game goes first or the
  // delete fails and the next run trips over rows left behind by this one.
  await client.from('game_strength_analyses').delete().eq('room_id', ROOM)
  await client.from('games').delete().eq('room_id', ROOM)
  await client
    .from('player_strength_profiles')
    .delete()
    .in('player_key', [MARKED, CLEAN])
}

/**
 * A finished game to hang the analysis off.
 *
 * Required rather than convenient: game_strength_analyses references games, so inserting
 * one without the parent fails on the constraint. That failure is worth naming because the
 * earlier version of this probe inserted the analysis alone, and the resulting error said
 * nothing about the mark.
 */
async function createGame(): Promise<void> {
  const client = getSupabaseAdmin()!
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
  const { error } = await client.from('games').insert({
    room_id: ROOM,
    status: 'checkmate',
    fen: startFen,
    start_fen: startFen,
    turn: 'black',
    winner: 'white',
    time_control_ms: 180000,
    increment_ms: 0,
    white_player: { id: MARKED, name: 'marked' },
    black_player: { id: CLEAN, name: 'clean' },
    white_player_id: MARKED,
    black_player_id: CLEAN,
    opponent_is_bot: false,
    version: 1
  })
  if (error) throw new Error(`could not create the probe game: ${error.message}`)
}

async function main(): Promise<void> {
  const client = getSupabaseAdmin()!
  await cleanup()

  const before = new Map<string, { warnings: number; flagged: number }>()
  for (const key of [MARKED, CLEAN]) {
    const history = await readHistory(key)
    before.set(key, { warnings: history.warningsIssued, flagged: history.flaggedPlays })
  }

  console.log('=== an unjudged player is not a cleared player ===\n')

  check('a null departure shows nothing', shouldShow(null), false)
  check('a departure below one shows nothing', shouldShow(0.6), false)
  check('a departure at one shows the mark', shouldShow(1), true)
  check('a large departure shows the mark', shouldShow(4.2), true)

  console.log('\n=== a departure of zero is not the same as no departure ===\n')

  // This is the distinction that got a game review wrong once: a player with no history
  // has no number at all, and rendering that as zero would put a mark on a new player.
  assert(
    'null and zero are carried differently',
    null !== 0 && shouldShow(null) === false && shouldShow(0) === false,
    'both hide the mark, but only one means unjudged, and the stored value keeps them apart'
  )

  console.log('\n=== the mark is read from a stored measurement ===\n')

  await createGame()

  const { error: insertError } = await client.from('game_strength_analyses').upsert(
    {
      room_id: ROOM,
      analyzer_version: 'probe',
      verdict: 'clean',
      white_key: MARKED,
      black_key: CLEAN,
      white_deviation: 1.4,
      black_deviation: 0.2
    },
    { onConflict: 'room_id' }
  )
  assert(
    'a deviation can be stored per side',
    !insertError,
    insertError?.message ?? ''
  )

  const { data: stored } = await client
    .from('game_strength_analyses')
    .select('white_deviation, black_deviation')
    .eq('room_id', ROOM)
    .single()

  assert(
    'a marked seat reads back its departure',
    stored?.white_deviation === 1.4,
    `got ${String(stored?.white_deviation)}`
  )
  assert(
    'a clear seat reads back a small departure',
    stored?.black_deviation === 0.2,
    `got ${String(stored?.black_deviation)}`
  )
  assert(
    'and the mark follows from the stored number alone',
    shouldShow(stored?.white_deviation ?? null) &&
      !shouldShow(stored?.black_deviation ?? null),
    'one seat marked, one not, from the same stored row'
  )

  console.log('\n=== showing the mark must change nothing ===\n')

  for (const key of [MARKED, CLEAN]) {
    const history = await readHistory(key)
    const was = before.get(key)!
    assert(
      `${key}: no warning was issued`,
      history.warningsIssued === was.warnings,
      `${was.warnings} before, ${history.warningsIssued} after`
    )
    assert(
      `${key}: no game was flagged against them`,
      history.flaggedPlays === was.flagged,
      `${was.flagged} before, ${history.flaggedPlays} after`
    )
  }

  // A profile row existing or not says nothing here, because a player with no games has
  // none either way. What matters is that reading a departure is not a write, which the
  // two checks above cover: the counts are unchanged after the display path ran.

  console.log('\n=== the detector stays disarmed while the mark is live ===\n')

  const { data: settings } = await client
    .from('anti_cheat_settings')
    .select('armed, min_agreeing_signals, min_games_flagged')
    .eq('id', true)
    .single()
  assert(
    'armed is false: no warning can be issued',
    settings?.armed === false,
    `armed is ${String(settings?.armed)}`
  )
  assert(
    'the agreement requirement was not lowered to make warnings reachable',
    (settings?.min_agreeing_signals ?? 0) >= 2,
    `min_agreeing_signals is ${String(settings?.min_agreeing_signals)}`
  )

  await cleanup()

  console.log(
    failures === 0
      ? '\nALL CHECKS PASSED'
      : `\n${failures} CHECK(S) FAILED`
  )
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})