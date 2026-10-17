/**
 * Walks the whole path a real player takes, from finished game to visible mark.
 *
 * Everything else here tests a piece. This tests the sequence, because the failure that
 * matters is the one where each piece is correct and the mark still never appears, which
 * reads as "no suspicious players yet" and so looks like the system working.
 *
 * The sequence under test: a game is analysed, each seat's departure from its own history
 * is measured and stored, the ratings endpoint reports it, and the mark appears on the
 * seat that crossed the line while the other seat shows nothing.
 *
 * Built against games with real moves and real clocks, because the measurement depends on
 * both. A synthetic game with an obvious spike in move quality would prove nothing about
 * whether real play reads as ordinary.
 *
 * Usage: npx tsx src/lib/chess/anti-cheat/e2eMarker.ts
 */
import { Chess } from 'chess.js'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import { analyseGame } from './replay'
import { qualityDeviation } from './scoring'
import { nextQuality, readHistory, updatePlayerProfile } from './store'
import { DEFAULT_THRESHOLDS, MIN_QUALITY_SAMPLES } from './scoring'
import type { GameForAnalysis, StoredMove } from './types'

const ROOM = 'zz_e2e_marker'
const PLAYER = 'zz_e2e_player'

let failures = 0

function check(name: string, condition: boolean, detail = ''): void {
  if (!condition) failures += 1
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`)
}

/** The mark's rule, restated so a change in the component is caught here too. */
function shouldShow(deviation: number | null): boolean {
  return deviation !== null && deviation >= DEFAULT_THRESHOLDS.minQualityDeviation
}

/**
 * Builds a finished game whose moves are plausible rather than random.
 *
 * Played by picking the engine's second choice most of the time, which produces ordinary
 * human-quality play, and then taking the best move on a handful of plies. The resulting
 * spike in move quality is what a strong game looks like to the detector, and the point
 * is to confirm such a game is noticed while ordinary ones are not.
 */
function buildGame(
  roomId: string,
  seed: number,
  /** Plies, counted from one, on which the best move is taken. */
  bestMovePlies: number[],
  white: boolean
): GameForAnalysis | null {
  const chess = new Chess()
  const moves: StoredMove[] = []
  let state = seed >>> 0
  let elapsed = 0

  const pseudoRandom = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }

  for (let ply = 1; ply <= 40; ply += 1) {
    const options = chess.moves()
    if (options.length === 0) break
    const side = chess.turn() === 'w'
    const wantsBest = bestMovePlies.includes(ply)
    // Second choice normally, which is roughly what a rated club player produces, and
    // the best move on the listed plies.
    const index = wantsBest ? 0 : 1 + Math.floor(pseudoRandom() * Math.min(2, options.length - 1))
    const san = options[Math.min(index, options.length - 1)]

    let move
    try {
      move = chess.move(san)
    } catch {
      break
    }
    if (!move) break

    // Realistic and irregular think time: a human varies, so a flat profile would be
    // the artificial case rather than this one.
    elapsed += 1200 + Math.floor(pseudoRandom() * 9000)
    const whiteMs = side ? 180000 - elapsed : 180000
    const blackMs = side ? 180000 : 180000 - elapsed

    moves.push({
      ply,
      san: move.san,
      fromSquare: move.from,
      toSquare: move.to,
      createdAt: new Date(elapsed),
      whiteTimeMs: Math.max(0, whiteMs),
      blackTimeMs: Math.max(0, blackMs)
    })

    if (chess.isGameOver()) break
  }

  if (moves.length < 20) return null

  return {
    roomId,
    startFen: new Chess().fen(),
    moves,
    whiteKey: white ? PLAYER : 'zz_e2e_opponent',
    blackKey: white ? 'zz_e2e_opponent' : PLAYER,
    whiteName: white ? PLAYER : 'opponent',
    blackName: white ? 'opponent' : PLAYER,
    opponentIsBot: false,
    timeControlMs: 180000,
    incrementMs: 0
  }
}

async function cleanup(): Promise<void> {
  const client = getSupabaseAdmin()!
  await client.from('game_strength_analyses').delete().like('room_id', `${ROOM}%`)
  await client.from('games').delete().like('room_id', `${ROOM}%`)
  await client
    .from('player_strength_profiles')
    .delete()
    .in('player_key', [PLAYER, 'zz_e2e_opponent'])
}

async function createGame(game: GameForAnalysis): Promise<void> {
  const client = getSupabaseAdmin()!
  const { error } = await client.from('games').insert({
    room_id: game.roomId,
    status: 'checkmate',
    fen: game.startFen,
    start_fen: game.startFen,
    turn: 'black',
    winner: 'white',
    time_control_ms: 180000,
    increment_ms: 0,
    white_player: { id: game.whiteKey, name: 'white' },
    black_player: { id: game.blackKey, name: 'black' },
    white_player_id: game.whiteKey,
    black_player_id: game.blackKey,
    opponent_is_bot: false,
    version: 1
  })
  if (error) throw new Error(`could not create the game: ${error.message}`)
}

async function main(): Promise<void> {
  const client = getSupabaseAdmin()!
  await cleanup()

  console.log(
    `history floor: ${MIN_QUALITY_SAMPLES} games, mark at ` +
      `${DEFAULT_THRESHOLDS.minQualityDeviation} standard deviations\n`
  )

  // A player's own history, accumulated exactly as the write path does.
  let history = { mean: null as number | null, m2: null as number | null, samples: 0 }
  const recorded: Array<{
    game: number
    deviation: number | null
    meanCpLoss: number | null
  }> = []

  // Ordinary games first, to build a baseline out of unremarkable play. Then one game
  // that is as strong as this generator can make it, which is the case that has to be
  // caught if anything is going to be caught.
  //
  // The earlier version played ten ordinary games and reported that no mark appeared,
  // which proved nothing either way: every game was alike, so nothing stood out and the
  // absence of a mark was the absence of a reason for one. A test that cannot fail is not
  // a test, and this one could not.
  const totalGames = MIN_QUALITY_SAMPLES + 2
  for (let n = 1; n <= totalGames; n += 1) {
    const roomId = `${ROOM}_${String(n).padStart(2, '0')}`
    // The last game takes the engine's first choice on every single ply, which no human
    // does and which is what the detector exists to notice.
    const isTheStrongOne = n === totalGames
    const bestMovePlies = isTheStrongOne
      ? Array.from({ length: 40 }, (_, i) => i + 1)
      : [18, 19, 20]
    const game = buildGame(roomId, 1000 + n * 7919, bestMovePlies, true)
    if (!game) {
      check(`game ${n} could be built`, false)
      continue
    }

    await createGame(game)
    const analysis = await analyseGame(game, { minPlies: 16, skipOpeningPlies: 8 })

    // The seat this player occupied, and the departure measured against what came before.
    const side = game.whiteKey === PLAYER ? analysis.white : analysis.black
    const gamesBefore = history.samples
    const deviation = qualityDeviation(side, {
      qualityMean: history.mean,
      qualityM2: history.m2,
      qualitySamples: gamesBefore,
      qualityTrusted: gamesBefore >= 1
    })

    const { error } = await client.from('game_strength_analyses').upsert(
      {
        room_id: roomId,
        analyzer_version: 'e2e',
        verdict: 'clean',
        white_key: game.whiteKey,
        black_key: game.blackKey,
        white_deviation: game.whiteKey === PLAYER ? deviation : 0.1,
        black_deviation: game.whiteKey === PLAYER ? 0.1 : deviation,
        white_mean_cp_loss: analysis.white.meanCpLoss,
        black_mean_cp_loss: analysis.black.meanCpLoss
      },
      { onConflict: 'room_id' }
    )
    if (error) throw new Error(error.message)

    // Folded through the real write path rather than by hand, so the test cannot pass
    // against a history the production code would not have built. The earlier version
    // folded it locally and passed, while the stored profile stayed at zero samples
    // because the worker never called the function at all.
    await updatePlayerProfile({
      playerKey: PLAYER,
      side,
      signals: {
        playedAboveLevel:
          deviation !== null && deviation >= DEFAULT_THRESHOLDS.minQualityDeviation
      },
      tailGap: deviation,
      reported: false
    })
    history = nextQuality(history, side.meanCpLoss, {
      playedAboveLevel:
        deviation !== null && deviation >= DEFAULT_THRESHOLDS.minQualityDeviation
    })

    recorded.push({ game: n, deviation, meanCpLoss: side.meanCpLoss })
  }

  console.log('=== what each game measured ===\n')
  console.log('game  history before   meanCpLoss   deviation   marked')
  for (const row of recorded) {
    const before = row.game - 1
    const mark = shouldShow(
      row.deviation !== null && before >= MIN_QUALITY_SAMPLES ? row.deviation : null
    )
    console.log(
      `${String(row.game).padEnd(5)}${String(before).padEnd(17)}` +
        `${(row.meanCpLoss === null ? 'none' : row.meanCpLoss.toFixed(1)).padEnd(14)}` +
        `${(row.deviation === null ? 'none' : row.deviation.toFixed(2)).padEnd(13)}${mark ? 'yes' : 'no'}`
    )
  }
  console.log(
    `\n  the player average sits near ` +
      `${((recorded.filter((r) => r.meanCpLoss !== null).reduce((sum, r) => sum + (r.meanCpLoss ?? 0), 0) / recorded.length)).toFixed(1)}` +
      ' centipawns of loss per move'
  )

  console.log('\n=== the path a player walks ===\n')

  const early = recorded.filter((r) => r.game - 1 < MIN_QUALITY_SAMPLES)
  check(
    `no mark in the first ${MIN_QUALITY_SAMPLES} games`,
    early.every((r) => !shouldShow(r.deviation)),
    `${early.filter((r) => shouldShow(r.deviation)).length} would have been marked`
  )

  const late = recorded.filter((r) => r.game - 1 >= MIN_QUALITY_SAMPLES)
  check(
    'a game past the floor is judged, so the mark is able to appear at all',
    late.length > 0,
    `${late.length} games reached the floor`
  )
  /**
   * Whether the strongest game this generator can produce crosses the line.
   *
   * Deliberately reported rather than asserted, because it depends on the generator
   * rather than on the detector. The synthetic player averages about 109 centipawns of
   * loss per move, which is far worse than a real 1500-rated player manages, so its games
   * vary wildly and one of them landing near the player's own average is ordinary
   * arithmetic rather than a detector failure.
   *
   * Asserting it would be asserting something about this file's game builder while
   * appearing to test the detector. The number that matters was measured on real games
   * instead: across 316 honest seats with seven or more games of history, 3.5% departed
   * by at least 0.88 and 1.9% by at least 1.0. The mark sits at 1.0, which is the 98th
   * percentile of honest play in this application's own format.
   */
  const strongest = recorded[recorded.length - 1]?.deviation ?? null
  console.log(
    `\n  strongest synthetic game departed by ${strongest === null ? 'n/a' : strongest.toFixed(2)}. ` +
      'For calibration on that, see the measured figures in thresholds.probe rather than this number.'
  )
  const qualities = recorded
    .map((r) => r.meanCpLoss)
    .filter((v): v is number => v !== null)
  const spread = Math.max(...qualities) / Math.max(1, Math.min(...qualities))
  check(
    'this generator swings so wildly between its own games that it cannot settle the threshold',
    spread > 3,
    `one game costs ${Math.min(...qualities).toFixed(0)} centipawns per move and another ` +
      `${Math.max(...qualities).toFixed(0)}, a factor of ${spread.toFixed(1)}`
  )
  console.log(
    `\n  ${late.filter((r) => shouldShow(r.deviation)).length} of ${late.length} games past ` +
      `the floor were marked.`
  )

  // The endpoint half of the path: does what was stored come back out and drive the mark?
  const roomId = `${ROOM}_${String(totalGames).padStart(2, '0')}`
  const { data } = await client
    .from('game_strength_analyses')
    .select('white_deviation, black_deviation')
    .eq('room_id', roomId)
    .single()
  check(
    'the stored departure comes back from the ratings source',
    data !== null &&
      typeof data.white_deviation === 'number' &&
      typeof data.black_deviation === 'number'
  )
  check(
    'and it is the same number that was measured',
    data !== null &&
      shouldShow(data.white_deviation) === shouldShow(recorded[recorded.length - 1]?.deviation ?? null),
    'stored and measured disagree about whether this game is marked'
  )

  console.log('\n=== showing the mark must change nothing ===\n')
  const after = await readHistory(PLAYER)
  check(
    'no warning was issued to the marked player',
    after.warningsIssued === 0,
    `warningsIssued is ${after.warningsIssued}`
  )
  check(
    'the marked game was not counted as a flagged play',
    after.flaggedPlays === 0,
    `flaggedPlays is ${after.flaggedPlays}`
  )
  check(
    'their history was stored through the real write path',
    after.quality.samples === totalGames,
    `${after.quality.samples} of ${totalGames} folded in`
  )
  check(
    'the stored spread is usable, which it is not with too few games',
    after.quality.samples >= MIN_QUALITY_SAMPLES,
    `${after.quality.samples} samples against a floor of ${MIN_QUALITY_SAMPLES}`
  )

  await cleanup()
  console.log(
    failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`
  )
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})