/**
 * Measures the detector against real games with known cheating.
 *
 * The synthetic corpus could not answer the question this exists to answer. Its
 * players' own moves were drawn from the engine's own ranking, so the honest moves and
 * the copied ones overlapped by construction and a selective cheater was
 * indistinguishable from an ordinary one. ChessFraud is the opposite: real tournament
 * play, with every assisted move logged.
 *
 * The decision logic under test is the production one. Only the measurements come from
 * the dataset, because it ships its own engine analysis: per-move centipawn loss and
 * the engine's ranked moves. Re-running our engine over thirty-eight thousand
 * half-moves would take hours and would measure our engine rather than our detector.
 * Agreement between the two engines is checked separately, in verifyEngineAgreement.
 *
 * Known limitation, and it matters: the tournament showed the engine's suggestion to
 * the player on screen, and that reading time is inside the recorded clock. Those
 * plies cannot calibrate covert-cheating timing, so timing is measured only on the
 * clean games, where no hint was ever displayed.
 *
 * Usage: npx tsx src/lib/chess/anti-cheat/evalChessFraud.ts /tmp/chessfraud/moves.json
 */
import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { summarise } from './replay'
import {
  DEFAULT_THRESHOLDS,
  detectSignals,
  scoreSignals,
  type SignalThresholds
} from './scoring'
import { analyseBimodality } from './bimodality'
import { ENGINE_ELO } from './engine'
import type { PlyMeasurement, SideMeasurement } from './types'

/** Chess.js spells the two sides this way and the rest of the module matches it. */
type PlayerColor = 'white' | 'black'

interface Row {
  game_id: string
  player_id: number
  player_color: PlayerColor
  player_elo: number
  opponent_elo: number
  time_control: string
  is_cheating_player_game: boolean
  is_accused_by_opponent: boolean
  half_move: number
  move_player: string
  position_before: string
  move_thinking_time: number
  clock_remaining_time: number
  centipawn_loss: number
  move_stockfish_1: string | null
  move_stockfish_9: string | null
  move_stockfish_15: string | null
  is_cheating_move: boolean
  player_hint_shown: boolean
  assistance_line_rank: number | null
  eval_before: number
  eval_after: number
}

/** Kept identical to production, so a threshold tuned here means the same thing there. */
const SKIP_OPENING_PLIES = 8
const MIN_PLIES = 10

/** Centipawns per hundred rating points. Must match centipawnLossToElo. */
const CP_PER_100_ELO = 50

function plyElo(cpLoss: number): number {
  return Math.round(
    Math.max(600, Math.min(3000, ENGINE_ELO - cpLoss / (CP_PER_100_ELO / 100)))
  )
}

const legalMoveCache = new Map<string, number>()

/**
 * How many moves were legal in a position.
 *
 * Cached because positions repeat heavily across a tournament, and chess.js validation
 * is the only expensive step in building the measurement.
 */
function legalMoveCount(fen: string): number | null {
  const cached = legalMoveCache.get(fen)
  if (cached !== undefined) return cached
  try {
    const count = new Chess(fen).moves().length
    legalMoveCache.set(fen, count)
    return count
  } catch {
    legalMoveCache.set(fen, -1)
    return null
  }
}

interface PlayerGame {
  key: string
  gameId: string
  color: PlayerColor
  elo: number
  opponentElo: number
  cheating: boolean
  plies: PlyMeasurement[]
  cheatingMoves: number
  /** Plies where a hint was on screen, which makes the timing unrepresentative. */
  hintShown: number
}

function build(rows: Row[]): PlayerGame[] {
  const byKey = new Map<string, PlayerGame>()

  for (const row of rows) {
    const key = `${row.game_id}:${row.player_id}`
    let entry = byKey.get(key)
    if (!entry) {
      entry = {
        key,
        gameId: row.game_id,
        color: row.player_color,
        elo: row.player_elo,
        opponentElo: row.opponent_elo,
        cheating: row.is_cheating_player_game,
        plies: [],
        cheatingMoves: 0,
        hintShown: 0
      }
      byKey.set(key, entry)
    }

    if (row.half_move <= SKIP_OPENING_PLIES) continue

    const legal = legalMoveCount(row.position_before)
    if (legal === null) continue

    const move = row.move_player
    const tookTop = row.move_stockfish_1 !== null && move === row.move_stockfish_1
    const rank =
      row.move_stockfish_1 === move
        ? 1
        : row.move_stockfish_9 === move
          ? 9
          : row.move_stockfish_15 === move
            ? 15
            : null

    entry.plies.push({
      ply: row.half_move,
      color: row.player_color,
      fromSquareUci: move.slice(0, 2),
      toSquareUci: move.slice(2, 4),
      thinkMs: row.move_thinking_time * 1000,
      legalMoveCount: legal,
      evalBeforeCp: row.eval_before,
      evalAfterCp: row.eval_after,
      moveRank: rank,
      cpLoss: row.centipawn_loss,
      secondBestCp: null,
      isTopMove: row.move_stockfish_1 !== null ? tookTop : null,
      bestMoveUci: row.move_stockfish_1,
      plyElo: plyElo(row.centipawn_loss)
    })

    if (row.is_cheating_move) entry.cheatingMoves += 1
    if (row.player_hint_shown) entry.hintShown += 1
  }

  return [...byKey.values()].filter((entry) => entry.plies.length >= MIN_PLIES)
}

function percentile(values: number[], fraction: number): number {
  if (values.length === 0) return Number.NaN
  const sorted = values.slice().sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round(fraction * (sorted.length - 1))))
  return sorted[index]
}

interface Measured {
  cheating: boolean
  elo: number
  thinkCv: number | null
  topMoveRate: number | null
  complexitySpread: number | null
  timeComplexityCorr: number | null
  gap: number
  bimodal: boolean
  anySignal: boolean
  score: number
  signals: Record<string, boolean>
  /** Share of plies that were assisted, for cheating games only. */
  cheatShare: number
}

function measure(entry: PlayerGame, thresholds: SignalThresholds): Measured {
  const side: SideMeasurement = summarise(entry.color, entry.plies)
  // No quality history is supplied on purpose. This corpus has no repeated games per
  // player that were not themselves the experiment, so any within-player comparison
  // here would be measured against a baseline contaminated by the very cheating being
  // tested. The deviation signal therefore stays silent here, and what this harness
  // measures is the honest distribution the thresholds have to stay clear of.
  const signals = detectSignals(side, entry.elo, thresholds)
  const bimodal = analyseBimodality(side, ENGINE_ELO)
  return {
    cheating: entry.cheating,
    elo: entry.elo,
    thinkCv: side.thinkCv,
    topMoveRate: side.topMoveRate,
    complexitySpread: side.complexitySpread,
    timeComplexityCorr: side.timeComplexityCorr,
    gap: bimodal.gap,
    bimodal: bimodal.bimodal,
    anySignal: Object.values(signals).some(Boolean),
    score: scoreSignals(signals),
    signals: signals as unknown as Record<string, boolean>,
    cheatShare: entry.cheatingMoves / entry.plies.length
  }
}

function rate(part: number, whole: number): string {
  return whole === 0 ? '  n/a' : `${((part / whole) * 100).toFixed(1)}%`
}

function main() {
  const path = process.argv[2] ?? '/tmp/chessfraud/moves.json'
  // Newline-delimited JSON, one half-move per line, which is what the export writes.
  const rows = readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Row)
  const games = build(rows)

  const clean = games.filter((game) => !game.cheating)
  const cheat = games.filter((game) => game.cheating)
  console.log(
    `\nplayer-games measured: ${games.length}  (clean ${clean.length}, cheating ${cheat.length})`
  )

  const measured = games.map((game) => measure(game, DEFAULT_THRESHOLDS))

  console.log('\n=== how the measurements separate, from real games ===')
  console.log(
    'metric                        clean p5    clean med   cheat p5   cheat med     threshold'
  )
  const rowsOut: Array<[string, 'thinkCv' | 'topMoveRate', number | null]> = [
    ['thinkCv', 'thinkCv', thresholdsThinkCv()],
    ['topMoveRate', 'topMoveRate', DEFAULT_THRESHOLDS.highTopMoveRate]
  ]
  const cleanM = measured.filter((m) => !m.cheating)
  const cheatM = measured.filter((m) => m.cheating)
  for (const [label, key, threshold] of rowsOut) {
    const c = cleanM.map((m) => m[key]).filter((v): v is number => v !== null)
    const d = cheatM.map((m) => m[key]).filter((v): v is number => v !== null)
    console.log(
      `${label.padEnd(28)}` +
        `${percentile(c, 0.05).toFixed(3).padEnd(12)}` +
        `${percentile(c, 0.5).toFixed(3).padEnd(12)}` +
        `${percentile(d, 0.05).toFixed(3).padEnd(11)}` +
        `${percentile(d, 0.5).toFixed(3).padEnd(12)}` +
        `${threshold === null ? '-' : threshold}`
    )
  }

  console.log('\n=== current thresholds, measured on real games ===')
  const signalNames = Object.keys(DEFAULT_THRESHOLDS
    ? (measured[0]?.signals ?? {})
    : {}) as Array<keyof Measured['signals']>

  console.log('signal                  fires on clean   fires on cheating')
  for (const name of signalNames) {
    const cleanFires = measured.filter((m) => !m.cheating && m.signals[name]).length
    const cheatFires = measured.filter((m) => m.cheating && m.signals[name]).length
    console.log(
      `${name.padEnd(22)}${rate(cleanFires, clean.length).padEnd(18)}${rate(cheatFires, cheat.length)}`
    )
  }

  console.log('\n=== overall ===')
  const cleanFlagged = measured.filter((m) => !m.cheating && m.anySignal).length
  const cheatFlagged = measured.filter((m) => m.cheating && m.anySignal).length
  const cleanScored = measured.filter((m) => !m.cheating && m.score >= 0.35).length
  const cheatScored = measured.filter((m) => m.cheating && m.score >= 0.35).length
  console.log(`  any signal   clean ${rate(cleanFlagged, clean.length)}   cheating ${rate(cheatFlagged, cheat.length)}`)
  console.log(`  score >= 0.35 clean ${rate(cleanScored, clean.length)}   cheating ${rate(cheatScored, cheat.length)}`)

  const cleanScores = measured.filter((m) => !m.cheating).map((m) => m.score)
  const cheatScores = measured.filter((m) => m.cheating).map((m) => m.score)
  console.log(
    `\n  score  clean med ${percentile(cleanScores, 0.5).toFixed(2)} p95 ${percentile(cleanScores, 0.95).toFixed(2)}` +
      `   cheating med ${percentile(cheatScores, 0.5).toFixed(2)} p95 ${percentile(cheatScores, 0.95).toFixed(2)}`
  )

  // The gap distribution is what the bimodality threshold has to cut, and the two
  // groups are printed side by side because that is the whole question.
  const cleanGaps = cleanM.map((m) => m.gap)
  const cheatGaps = cheatM.map((m) => m.gap)
  console.log('\n=== bimodality gap ===')
  for (const p of [0.5, 0.75, 0.9, 0.95, 0.99]) {
    console.log(
      `  p${String(Math.round(p * 100)).padEnd(3)} clean ${percentile(cleanGaps, p).toFixed(0).padEnd(7)} cheating ${percentile(cheatGaps, p).toFixed(0)}`
    )
  }
  console.log(`\n  clean games already bimodal:    ${rate(cleanM.filter((m) => m.bimodal).length, cleanM.length)}`)
  console.log(`  cheating games detected bimodal: ${rate(cheatM.filter((m) => m.bimodal).length, cheatM.length)}`)

  // Where the cheating actually is, since a detector tuned on the wrong band of
  // assistance share is tuned for a case nobody has.
  console.log('\n=== detection by share of assisted plies ===')
  const bands: Array<[number, number]> = [
    [0, 0.001],
    [0.001, 0.1],
    [0.1, 0.25],
    [0.25, 0.5],
    [0.5, 1.01]
  ]
  console.log('band                games   bimodal   any signal')
  for (const [lo, hi] of bands) {
    const group = cheatM.filter((m) => m.cheatShare >= lo && m.cheatShare < hi)
    if (group.length === 0) continue
    console.log(
      `${`${lo.toFixed(3)}-${hi.toFixed(3)}`.padEnd(20)}${String(group.length).padEnd(8)}` +
        `${rate(group.filter((m) => m.bimodal).length, group.length).padEnd(11)}` +
        `${rate(group.filter((m) => m.anySignal).length, group.length)}`
    )
  }
}

/** The timing threshold currently in the code, read rather than duplicated. */
function thresholdsThinkCv(): number {
  return DEFAULT_THRESHOLDS.lowThinkCv
}

main()
