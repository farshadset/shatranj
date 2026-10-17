/**
 * Chooses how much history the rating mark needs, from measured data.
 *
 * Written as a separate step because the engine run is expensive and this question gets
 * asked repeatedly. The engine produces one file of raw per-seat readings; sweeping the
 * history threshold over that file is instant, so the threshold can be argued about
 * without re-running Stockfish.
 *
 * The question it answers is narrow and worth stating precisely: as a player's history
 * accumulates, how often does a game that was entirely honest still sit far enough from
 * their own average to be marked? There is no answer available from anywhere but real
 * games, and there is no way to answer it without measuring the rate at each depth, which
 * is what this does.
 *
 * Usage: npx tsx src/lib/chess/anti-cheat/chooseHistoryFloor.ts /tmp/lichess/picked14.readings.jsonl
 */
import { readFileSync } from 'node:fs'

interface Reading {
  playerKey: string
  elo: number
  gamesBefore: number
  deviation: number | null
  fired: boolean
  meanCpLoss: number | null
}

/** Departure at which the mark appears. One standard deviation. */
const MARK_DEVIATION = 1

/** The false-positive budget the calibration gate enforces. */
const BUDGET = 0.07

function percentile(values: number[], fraction: number): number {
  if (values.length === 0) return Number.NaN
  const sorted = values.slice().sort((a, b) => a - b)
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.round(fraction * (sorted.length - 1)))
  )
  return sorted[index]
}

function main() {
  const path =
    process.argv[2] ?? '/tmp/lichess/picked14.readings.jsonl'
  const readings = readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Reading)

  const usable = readings.filter(
    (r) => r.deviation !== null && r.gamesBefore >= 1
  )

  console.log(
    `\nseats read: ${readings.length}, with a comparable deviation: ${usable.length}`
  )

  console.log('\n=== false positives by exact amount of history ===')
  console.log(
    'history   seats  marked   rate     p50 dev   p95 dev   p99 dev'
  )

  const exact: Array<{ floor: number; seats: number; hits: number }> = []
  for (let floor = 1; floor <= 20; floor += 1) {
    const group = usable.filter((r) => r.gamesBefore === floor)
    if (group.length < 10) continue
    const hits = group.filter((r) => (r.deviation as number) >= MARK_DEVIATION).length
    exact.push({ floor, seats: group.length, hits })
    const devs = group.map((r) => r.deviation as number)
    console.log(
      `${String(floor).padStart(7)}` +
        `${String(group.length).padStart(8)}` +
        `${String(hits).padStart(8)}` +
        `${((hits / group.length) * 100).toFixed(1).padStart(7)}%` +
        `${percentile(devs, 0.5).toFixed(2).padStart(11)}` +
        `${percentile(devs, 0.95).toFixed(2).padStart(10)}` +
        `${percentile(devs, 0.99).toFixed(2).padStart(10)}`
    )
  }

  console.log(
    '\n=== cumulative: a floor means "this much history or more" ===\n'
  )

  const rows: Array<{ floor: number; seats: number; hits: number }> = []
  for (let floor = 1; floor <= 13; floor += 1) {
    const group = usable.filter((r) => r.gamesBefore >= floor)
    if (group.length < 10) continue
    const hits = group.filter((r) => (r.deviation as number) >= MARK_DEVIATION).length
    rows.push({ floor, seats: group.length, hits })
    const devs = group.map((r) => r.deviation as number)
    console.log(
      `${String(floor).padStart(7)}` +
        `${String(group.length).padStart(8)}` +
        `${String(hits).padStart(8)}` +
        `${((hits / group.length) * 100).toFixed(1).padStart(7)}%` +
        `${percentile(devs, 0.5).toFixed(2).padStart(11)}` +
        `${percentile(devs, 0.95).toFixed(2).padStart(10)}` +
        `${percentile(devs, 0.99).toFixed(2).padStart(10)}`
    )
  }

  console.log(
    `\n=== the smallest floor whose rate sits inside the ${(BUDGET * 100).toFixed(0)}% budget ===\n`
  )

  const inside = rows.filter((r) => r.hits / r.seats <= BUDGET)
  if (inside.length === 0) {
    console.log('  no depth measured gets inside the budget')
  } else {
    const chosen = inside[0]
    console.log(
      `  ${chosen.floor} games: ${((chosen.hits / chosen.seats) * 100).toFixed(1)}% ` +
        `over ${chosen.seats} honest seats`
    )
    // Prefer the largest floor that still fits, since more history is a better estimate
    // and the cost is only that the mark appears later.
    const roomiest = inside[inside.length - 1]
    console.log(
      `  ${roomiest.floor} games also fits, at ` +
        `${((roomiest.hits / roomiest.seats) * 100).toFixed(1)}% over ${roomiest.seats} seats`
    )
    console.log('\n  the trade:')
    for (const row of inside.slice(0, 6)) {
      const rate = (row.hits / row.seats) * 100
      console.log(
        `    ${String(row.floor).padStart(2)} games  ${rate.toFixed(1).padStart(5)}%` +
          `  (${row.seats} seats measured)`
      )
    }
  }

  console.log('\n=== is the rate still falling, or has it settled? ===')
  console.log('  a settled rate means the floor above it buys nothing')
  for (let i = 1; i < rows.length; i += 1) {
    const prev = rows[i - 1]
    const now = rows[i]
    const delta =
      ((now.hits / now.seats) - (prev.hits / prev.seats)) * 100
    console.log(
      `    ${String(now.floor).padStart(2)} vs ${String(prev.floor).padEnd(2)}  ` +
        `${delta >= 0 ? '+' : ''}${delta.toFixed(1)} points`
    )
  }

  console.log('\n=== by rating band, at the shallowest and deepest depths ===')
  const bands: Array<[number, number, string]> = [
    [0, 1400, '<1400'],
    [1400, 1600, '1400-1600'],
    [1600, 1800, '1600-1800'],
    [1800, 2000, '1800-2000'],
    [2000, 9999, '2000+']
  ]
  for (const [label, floor] of [
    ['shallow', 4],
    ['deep', 8]
  ] as Array<[string, number]>) {
    console.log(`\n  ${label} (history >= ${floor}):`)
    for (const [lo, hi, name] of bands) {
      const group = usable.filter(
        (r) => r.gamesBefore >= floor && r.elo >= lo && r.elo < hi
      )
      if (group.length < 15) continue
      const hits = group.filter((r) => (r.deviation as number) >= MARK_DEVIATION).length
      console.log(
        `    ${name.padEnd(12)}${String(group.length).padStart(6)} seats  ` +
          `${((hits / group.length) * 100).toFixed(1).padStart(6)}% marked`
      )
    }
  }
}

main()