import { Chess } from 'chess.js'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { enqueueAnalysis } from './store'
import { drainAnalysisQueue } from './worker'
import { submitReport } from './reports'

/**
 * End-to-end verification against the real database.
 *
 * Run with:
 *   set -a; . ./.env.local; set +a; npx tsx src/lib/chess/anti-cheat/verify.ts
 *
 * It lowers min_plies for the duration of the run so a 20-ply game is long enough
 * to be scored, and restores it afterwards, because lowering it permanently would
 * change how every real finished game is judged.
 *
 * Builds a finished game with the move timings of a player copying from an engine,
 * runs it through the queue exactly as a real finished game would, and reads back
 * what was stored. Then does the same for an honest player and confirms the
 * difference is visible in the stored numbers.
 *
 * Everything it creates is removed at the end.
 */

const ROOM = 'zz_anticheat_e2e'
const WHITE = 'zz_probe_player_a'
const BLACK = 'zz_probe_player_b'
/** The player a report is filed against, kept distinct so it can be cleaned up alone. */
const BLACK_TARGET = 'zz_probe_player_target'

/**
 * A legal 20-ply Ruy Lopez, verified by chess.js before every run.
 *
 * 20 plies is deliberately short of the 16-ply scored minimum once the opening is
 * skipped, and the test lowers the minimum rather than lengthening the game, so
 * that the short-game skip path stays the thing it is testing.
 */
const MOVES = [
  'e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7',
  'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O', 'h3', 'Nb8', 'd4', 'Nbd7',
]

/**
 * Writes a game and its moves directly.
 *
 * goes through the same tables finish_game would leave behind: game_moves holds
 * each ply with both players' remaining clocks, which is where think time comes
 * from. The clock is charged before the row is written, matching apply_game_move.
 */
async function createGame(
  roomId: string,
  whiteKey: string,
  blackKey: string,
  thinkMs: (ply: number) => number,
  timeControlMs: number
): Promise<void> {
  const client = getSupabaseAdmin()!
  const chess = new Chess()
  let white = timeControlMs
  let black = timeControlMs

  await client.from('games').delete().eq('room_id', roomId)

  await client.from('games').insert({
    room_id: roomId,
    status: 'checkmate',
    fen: new Chess().fen(),
    start_fen: new Chess().fen(),
    turn: 'black',
    winner: 'white',
    time_control_ms: timeControlMs,
    increment_ms: 0,
    white_time_ms: white,
    black_time_ms: black,
    white_player: { id: whiteKey, name: 'Probe A' },
    black_player: { id: blackKey, name: 'Probe B' },
    white_player_id: whiteKey,
    black_player_id: blackKey,
    opponent_is_bot: false,
    version: MOVES.length,
  })

  const rows = MOVES.map((san, index) => {
    const move = chess.move(san)!
    const spent = thinkMs(index)
    if (move.color === 'w') white = Math.max(0, white - spent)
    else black = Math.max(0, black - spent)
    return {
      room_id: roomId,
      ply: index + 1,
      san,
      from_square: move.from,
      to_square: move.to,
      piece: move.piece,
      white_time_ms: white,
      black_time_ms: black,
      created_at: new Date(Date.now() - (MOVES.length - index) * 30_000).toISOString(),
    }
  })

  const { error } = await client.from('game_moves').insert(rows)
  if (error) throw new Error(error.message)
}

async function readAnalysis(roomId: string) {
  const client = getSupabaseAdmin()!
  const { data } = await client
    .from('game_strength_analyses')
    .select('*')
    .eq('room_id', roomId)
    .maybeSingle()
  return data as Record<string, unknown> | null
}

/**
 * Temporarily lowers the scored-minimum so a short game can exercise the pipeline.
 *
 * Restored before returning, including on failure: this verifier must not leave
 * the detector judging real games against a threshold chosen for a test.
 */
async function setMinimumPlies(value: number): Promise<void> {
  await getSupabaseAdmin()!
    .from('anti_cheat_settings')
    .update({ min_plies: value, skip_opening_plies: 6 })
    .eq('id', true)
}

async function restoreMinimumPlies(): Promise<void> {
  await getSupabaseAdmin()!
    .from('anti_cheat_settings')
    .update({ min_plies: 16, skip_opening_plies: 8 })
    .eq('id', true)
}

async function cleanup(): Promise<void> {
  const client = getSupabaseAdmin()!
  // game_moves, game_strength_analyses, cheat_reports and cheating_warnings all
  // cascade from games, so deleting the room removes every trace.
  await client.from('games').delete().eq('room_id', ROOM)
  await client.from('games').delete().eq('room_id', `${ROOM}_honest`)
  await client
    .from('player_strength_profiles')
    .delete()
    .in('player_key', [WHITE, BLACK, `${WHITE}_honest`, `${BLACK}_honest`, BLACK_TARGET])
}

async function main() {
  await cleanup()
  await setMinimumPlies(8)

  console.log('--- building a finished game with flat, engine-like timing ---')
  await createGame(
    ROOM,
    WHITE,
    BLACK,
    // Same time on every move, which is what copying from a second window looks like.
    (ply) => 4800 + (ply % 3) * 100,
    600_000
  )

  console.log('--- queueing and draining, exactly as finishGame would ---')
  await enqueueAnalysis(ROOM)
  const outcomes = await drainAnalysisQueue(4)
  console.log('outcomes:', JSON.stringify(outcomes))

  if (outcomes[0]?.analysed === false) {
    console.log('NOTE: game below min_plies; that is the expected skip path.')
  }

  const stored = await readAnalysis(ROOM)
  if (!stored) {
    console.log('FAIL: no analysis row was written')
    process.exit(1)
  }

  console.log('')
  console.log('stored measurements:')
  console.log('  verdict            :', stored.verdict)
  console.log('  white_think_cv     :', stored.white_think_cv)
  console.log('  white_top_move_rate:', stored.white_top_move_rate)
  console.log('  white_mean_cp_loss :', stored.white_mean_cp_loss)
  console.log('  white_p25_elo      :', stored.white_p25_elo)
  console.log('  white_score        :', stored.white_score)
  console.log('  black_think_cv     :', stored.black_think_cv)
  console.log('  black_score        :', stored.black_score)
  console.log('  analyzer_version   :', stored.analyzer_version)

  const detail = stored.detail as { white?: { signals?: Record<string, boolean> } }
  console.log('  white signals      :', JSON.stringify(detail?.white?.signals))

  console.log('')
  console.log('--- an honest game, same moves, human timing ---')
  await createGame(
    `${ROOM}_honest`,
    `${WHITE}_honest`,
    `${BLACK}_honest`,
    // Irregular, and much slower on the moves that actually need thought.
    (ply) => [820, 3400, 1900, 6100, 430, 2600, 7100, 5200, 900, 3500, 12000, 800][ply % 12],
    600_000
  )
  await enqueueAnalysis(`${ROOM}_honest`)
  await drainAnalysisQueue(4)
  const honest = await readAnalysis(`${ROOM}_honest`)
  console.log('  honest_think_cv    :', honest?.white_think_cv)
  console.log('  honest_score       :', honest?.white_score)
  console.log('  honest verdict     :', honest?.verdict)

  console.log('')
  const flat = Number(stored.white_think_cv ?? NaN)
  const human = Number(honest?.white_think_cv ?? NaN)
  console.log(`think_cv: flat=${flat.toFixed(3)} human=${human.toFixed(3)}`)
  if (Number.isFinite(flat) && Number.isFinite(human) && flat < human) {
    console.log('PASS: flat timing is distinguishable from human timing')
  } else {
    console.log('FAIL: timing signal did not separate the two cases')
  }

  console.log('')
  console.log('--- report path ---')
  const report = await submitReport({
    roomId: ROOM,
    reporterKey: WHITE,
    reportedKey: BLACK_TARGET,
    reason: 'moves_too_fast'
  })
  console.log('first report:', JSON.stringify(report))
  const repeat = await submitReport({
    roomId: ROOM,
    reporterKey: WHITE,
    reportedKey: BLACK_TARGET,
    reason: 'moves_too_fast'
  })
  console.log('repeat report:', JSON.stringify(repeat))

  const client = getSupabaseAdmin()!
  const { data: counter } = await client
    .from('player_strength_profiles')
    .select('reports_received')
    .eq('player_key', BLACK_TARGET)
    .maybeSingle()
  console.log('reports_received (expect 1):', (counter as { reports_received?: number })?.reports_received)

  await cleanup()
  await restoreMinimumPlies()
  console.log('')
  console.log('cleanup done')
}

main()
  .then(async () => {
    await restoreMinimumPlies()
    process.exit(0)
  })
  .catch(async (error: unknown) => {
    console.error('verification failed:', error)
    // Restored here too, because a failure mid-run must not leave the detector
    // judging real games against a test threshold.
    await restoreMinimumPlies().catch(() => undefined)
    process.exit(1)
  })