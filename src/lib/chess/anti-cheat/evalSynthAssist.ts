/**
 * Measures detection against real Lichess games with a controlled number of injected
 * engine moves.
 *
 * Companion to evalChessFraud, and it answers the question that one cannot. The
 * tournament set only contains players who were told to cheat, and they cheated on
 * more than half their moves, so it shows what heavy assistance looks like and nothing
 * about the selective cheater who consults an engine twice in a game. That is the case
 * the synthetic corpus failed on, because there the honest moves were drawn from the
 * engine's own ranking.
 *
 * Here the honest moves are a real person's real moves in a real game, with the real
 * clock, and only a known number of plies were replaced by an engine's suggestion. The
 * injection rate is therefore known exactly and can be swept, which is what a threshold
 * has to be checked against.
 *
 * The time control is 180+0 and the rating bins run from under 1200 to over 2000,
 * which is the range and format this application actually serves.
 *
 * Usage: npx tsx src/lib/chess/anti-cheat/evalSynthAssist.ts /tmp/chessfraud/synth.jsonl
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

type PlayerColor = 'white' | 'black'

interface Row {
  game_id: string
  player_id: string
  player_color: PlayerColor
  player_elo: number
  rating_bin: string
  half_move: number
  move_player: string
  position_before: string
  move_thinking_time: number
  centipawn_loss: number
  move_stockfish_1: string | null
  is_used: boolean
}

const MIN_PLIES = 10
const CP_PER_100_ELO = 50

function plyElo(cpLoss: number): number {
  return Math.round(
    Math.max(600, Math.min(3000, ENGINE_ELO - cpLoss / (CP_PER_100_ELO / 100)))
  )
}

const legalCache = new Map<string, number>()

function legalMoveCount(fen: string): number | null {
  const cached = legalCache.get(fen)
  if (cached !== undefined) return cached > 0 ? cached : null
  try {
    const count = new Chess(fen).moves().length
    legalCache.set(fen, count)
    return count
  } catch {
    legalCache.set(fen, 0)
    return null
  }
}

interface Seat {
  key: string
  color: PlayerColor
  elo: number
  bin: string
  plies: PlyMeasurement[]
  injected: number
}

function build(rows: Row[]): Seat[] {
  const byKey = new Map<string, Seat>()
  for (const row of rows) {
    const key = `${row.game_id}:${row.player_id}`
    let seat = byKey.get(key)
    if (!seat) {
      seat = {
        key,
        color: row.player_color,
        elo: row.player_elo,
        bin: row.rating_bin,
        plies: [],
        injected: 0
      }
      byKey.set(key, seat)
    }
    const legal = legalMoveCount(row.position_before)
    if (legal === null) continue

    const top = row.move_stockfish_1
    seat.plies.push({
      ply: row.half_move,
      color: row.player_color,
      fromSquareUci: row.move_player.slice(0, 2),
      toSquareUci: row.move_player.slice(2, 4),
      thinkMs: row.move_thinking_time * 1000,
      legalMoveCount: legal,
      evalBeforeCp: null,
      evalAfterCp: null,
      moveRank: top !== null && top === row.move_player ? 1 : null,
      cpLoss: row.centipawn_loss,
      secondBestCp: null,
      isTopMove: top !== null ? top === row.move_player : null,
      bestMoveUci: top,
      plyElo: plyElo(row.centipawn_loss)
    })
    if (row.is_used) seat.injected += 1
  }
  return [...byKey.values()].filter((seat) => seat.plies.length >= MIN_PLIES)
}

interface Measured {
  injectedShare: number
  bin: string
  thinkCv: number | null
  topMoveRate: number | null
  gap: number
  bimodal: boolean
  anySignal: boolean
  score: number
  signals: Record<string, boolean>
  meanCpLoss: number
}

function measure(seat: Seat, thresholds: SignalThresholds): Measured {
  const side: SideMeasurement = summarise(seat.color, seat.plies)
  const signals = detectSignals(side, seat.elo, thresholds)
  const bimodal = analyseBimodality(side, ENGINE_ELO)
  return {
    injectedShare: seat.injected / seat.plies.length,
    bin: seat.bin,
    thinkCv: side.thinkCv,
    topMoveRate: side.topMoveRate,
    gap: bimodal.gap,
    bimodal: bimodal.bimodal,
    anySignal: Object.values(signals).some(Boolean),
    score: scoreSignals(signals),
    signals: signals as unknown as Record<string, boolean>,
    meanCpLoss: side.meanCpLoss ?? 0
  }
}

function percentile(values: number[], fraction: number): number {
  if (values.length === 0) return Number.NaN
  const sorted = values.slice().sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round(fraction * (sorted.length - 1))))
  return sorted[index]
}

function rate(part: number, whole: number): string {
  return whole === 0 ? '   n/a' : `${((part / whole) * 100).toFixed(1).padStart(5)}%`
}

function main() {
  const path = process.argv[2] ?? '/tmp/chessfraud/synth.jsonl'
  const rows = readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Row)

  const seats = build(rows)
  const measured = seats.map((seat) => measure(seat, DEFAULT_THRESHOLDS))

  // Untouched games are the false-positive denominator. A seat is untouched when none
  // of its plies were replaced.
  const clean = measured.filter((m) => m.injectedShare === 0)
  const assisted = measured.filter((m) => m.injectedShare > 0)
  console.log(
    `\nseats measured: ${measured.length}  (untouched ${clean.length}, assisted ${assisted.length})`
  )

  console.log('\n=== real human play: where the measurements actually sit ===')
  console.log('metric                 p1       p5       p25      median   p75      p95')
  const show = (label: string, values: number[]) => {
    console.log(
      `${label.padEnd(22)}` +
        [0.01, 0.05, 0.25, 0.5, 0.75, 0.95]
          .map((p) => percentile(values, p).toFixed(2).padStart(9))
          .join('')
    )
  }
  const pick = (key: 'thinkCv' | 'topMoveRate' | 'gap' | 'meanCpLoss') => (m: Measured) =>
    m[key] as number
  show('thinkCv (clean)', clean.map(pick('thinkCv')).filter((v) => v !== null))
  show('topMoveRate clean', clean.map(pick('topMoveRate')).filter((v) => v !== null))
  show('gap (clean)', clean.map(pick('gap')))
  show('meanCpLoss clean', clean.map(pick('meanCpLoss')))

  console.log('\n=== assisted seats, by how many plies were replaced ===')
  console.log('injection band        seats   any signal   bimodal   mean score')
  const bands: Array<[number, number, string]> = [
    [0.0001, 0.05, '1-5%'],
    [0.05, 0.15, '5-15%'],
    [0.15, 0.3, '15-30%'],
    [0.3, 0.5, '30-50%'],
    [0.5, 1.01, '50-100%']
  ]
  for (const [lo, hi, label] of bands) {
    const group = assisted.filter((m) => m.injectedShare >= lo && m.injectedShare < hi)
    if (group.length === 0) continue
    console.log(
      `${label.padEnd(22)}${String(group.length).padEnd(8)}` +
        `${rate(group.filter((m) => m.anySignal).length, group.length)}` +
        `${rate(group.filter((m) => m.bimodal).length, group.length)}    ` +
        `${(group.reduce((sum, m) => sum + m.score, 0) / group.length).toFixed(2)}`
    )
  }

  console.log('\n=== per signal, on untouched real games vs assisted ones ===')
  const names = Object.keys(measured[0]?.signals ?? {}) as Array<keyof Measured['signals']>
  console.log(
    `signal                  ${'clean'.padEnd(10)}` +
      ['1-5%', '5-15%', '15-30%', '30-50%', '50-100%'].map((label) => label.padEnd(10)).join('')
  )
  for (const name of names) {
    const line =
      `${name.padEnd(22)}` +
      `${rate(clean.filter((m) => m.signals[name]).length, clean.length).padEnd(10)}`
    const row = bands
      .map(([lo, hi]) => {
        const group = assisted.filter((m) => m.injectedShare >= lo && m.injectedShare < hi)
        return group.length === 0
          ? '     n/a '
          : rate(group.filter((m) => m.signals[name]).length, group.length).padEnd(10)
      })
      .join('')
    console.log(line + row)
  }

  console.log('\n=== score >= 0.35 (the review threshold) ===')
  const scored = (list: Measured[]) => list.filter((m) => m.score >= 0.35).length
  console.log(
    `  untouched      ${rate(scored(clean), clean.length)}` +
      bands
        .map(([lo, hi]) => {
          const group = assisted.filter((m) => m.injectedShare >= lo && m.injectedShare < hi)
          return group.length === 0 ? '    n/a' : `  ${((scored(group) / group.length) * 100).toFixed(1)}%`
        })
        .join('')
  )
  console.log('                 (untouched, then injection bands 1-5% .. 50-100%)')
}

main()
