/**
 * Measures the live signal's false-positive rate on real games in this application's
 * own time control.
 *
 * This is the last number still imported from somewhere else. Every other threshold has
 * been measured against real play, but the within-player departure was calibrated on a
 * tournament corpus: five-minute games, players between 1147 and 2592, and a clock that
 * included time spent reading an engine suggestion off a screen. A threshold is not
 * transferable between those and these without evidence, and this produces it.
 *
 * The path through the code is the production one. PGN is turned into `StoredMove`s,
 * `analyseGame` measures them, `foldQuality` accumulates a player's history in the order
 * the games arrived, and `qualityDeviation` judges each game against what came before.
 * Nothing here reimplements a decision, because a copy of the logic would drift and
 * quietly measure something else.
 *
 * The player selection matters more than the sample size. The signal compares a game to
 * a player's own history, so a random sample of games is useless: three hundred and
 * seventy-nine distinct players with one game each gives nothing to compare against. The
 * sample is therefore drawn from players with exactly eight games, which is the shortest
 * history the signal accepts, so the reading is the one a new player gets on their
 * eighth game.
 *
 * Usage: npx tsx src/lib/chess/anti-cheat/evalLichessEngine.ts /tmp/lichess/picked.json
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { analyseGame } from './replay'
import { DEFAULT_THRESHOLDS, qualityDeviation } from './scoring'
import { foldQuality, type QualityFold } from './store'
import type { GameForAnalysis, StoredMove } from './types'

interface Picked {
  roomId: string
  whiteKey: string
  blackKey: string
  whiteElo: number
  blackElo: number
  timeControl: string
  body: string
}

/** The tag and its meaning, confirmed against the source files rather than assumed. */
function readClock(annotation: string | null): number | null {
  if (!annotation) return null
  const centis = /\[%clkc\s*(\d+(?:\.\d+)?)\]/.exec(annotation)
  if (centis) return Number(centis[1]) / 100
  const seconds = /\[%clk\s*(\d+):(\d+):(\d+(?:\.\d+)?)\]/.exec(annotation)
  if (seconds) {
    return Number(seconds[1]) * 3600 + Number(seconds[2]) * 60 + Number(seconds[3])
  }
  return null
}

/**
 * Rebuilds a game as the stored moves the analyser expects.
 *
 * The clock is converted into timestamps rather than left in the tag, because
 * `analyseGame` reads think time from the gap between consecutive `createdAt` values.
 * Handing it the clock tag directly would look correct and measure every think time as
 * zero.
 *
 * The opening clock is treated as having been spent on the first move of each side
 * rather than as a free standing start. That is the one place this diverges from
 * production, where the first move's interval includes whatever the player did before it;
 * it is stated because it slightly flatters the very first game of each player, which is
 * the game the signal stays silent on anyway.
 */
function toStoredGame(picked: Picked): GameForAnalysis | null {
  const tc = /^(\d+)\+(\d+)$/.exec(picked.timeControl)
  if (!tc) return null
  const initialSeconds = Number(tc[1])
  const increment = Number(tc[2])

  const chess = new Chess()
  const moves: StoredMove[] = []

  const marked = picked.body
    .replace(/\d+\.(\.\.)?/g, ' ')
    .replace(/\$\d+/g, ' ')
    .replace(/;[^\n]*/g, ' ')
    .replace(/\{([^}]*)\}/g, (_match, inner) => `␟${String(inner).replace(/\s+/g, '')}␟`)

  const tokens = marked.split(/\s+/).filter((token) => token.length > 0)

  // Cumulative remaining time per colour, and a running clock for timestamps.
  const remaining = { w: initialSeconds, b: initialSeconds }
  const firstMove = { w: true, b: true }
  let elapsedMs = 0
  let pendingSan: string | null = null
  let ply = 0

  for (const token of tokens) {
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) continue

    let san: string
    let annotation: string | undefined
    if (token.startsWith('␟')) {
      if (pendingSan === null) continue
      san = pendingSan
      annotation = token
      pendingSan = null
    } else {
      pendingSan = token
      continue
    }

    const clockAfter = readClock(annotation)
    let move: ReturnType<Chess['move']>
    try {
      move = chess.move(san)
    } catch {
      try {
        move = chess.move(san.replace(/([NBRQ])@([a-h][1-8])/g, '$1$2'))
      } catch {
        break
      }
    }
    if (!move) break

    const side = move.color === 'w' ? 'w' : 'b'
    ply += 1
    elapsedMs += 1000

    if (clockAfter !== null) {
      if (firstMove[side]) {
        // Nothing to difference against: attribute the whole opening clock to the move.
        elapsedMs += Math.round(remaining[side] * 1000) - Math.round(clockAfter * 1000)
      }
      remaining[side] = clockAfter + increment
      firstMove[side] = false
    }

    moves.push({
      ply,
      san: move.san,
      fromSquare: move.from,
      toSquare: move.to,
      createdAt: new Date(elapsedMs),
      whiteTimeMs: Math.round(remaining.w * 1000),
      blackTimeMs: Math.round(remaining.b * 1000)
    })

    if (chess.isGameOver()) break
  }

  if (moves.length < 20) return null

  return {
    roomId: picked.roomId,
    startFen: new Chess().fen(),
    moves,
    whiteKey: picked.whiteKey,
    blackKey: picked.blackKey,
    whiteName: picked.whiteKey,
    blackName: picked.blackKey,
    opponentIsBot: false,
    timeControlMs: initialSeconds * 1000,
    incrementMs: increment * 1000
  }
}

interface SeatReading {
  playerKey: string
  elo: number
  roomId: string
  meanCpLoss: number | null
  thinkCv: number | null
  topMoveRate: number | null
  gamesBefore: number
  deviation: number | null
  fired: boolean
}

function percentile(values: number[], fraction: number): number {
  if (values.length === 0) return Number.NaN
  const sorted = values.slice().sort((a, b) => a - b)
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.round(fraction * (sorted.length - 1)))
  )
  return sorted[index]
}

async function main() {
  const path = process.argv[2] ?? '/tmp/lichess/picked.json'
  const picked = JSON.parse(readFileSync(path, 'utf8')) as Picked[]

  // The measurement is taken in the order the games sit in the file, which is the order
  // a player actually played them, so each game is judged only against games before it.
  //
  // Sharded by player, not by index. A player's history is the whole point of the
  // measurement, so splitting a player across two workers would give each of them half a
  // baseline and produce a number that belongs to neither. Each worker therefore takes a
  // disjoint set of players and every one of that player's games, and the shards can be
  // run concurrently without interfering.
  const shard = Number(process.env.EVAL_SHARD ?? '0')
  const shardCount = Math.max(1, Number(process.env.EVAL_SHARDS ?? '1'))

  const players = new Set<string>()
  for (const entry of picked) {
    players.add(entry.whiteKey)
    players.add(entry.blackKey)
  }
  const owned = new Set(
    [...players].filter((_, index) => index % shardCount === shard)
  )
  const mine = picked.filter(
    (entry) => owned.has(entry.whiteKey) || owned.has(entry.blackKey)
  )
  console.log(
    `shard ${shard + 1}/${shardCount}: ${owned.size} players, ${mine.length} games of ${picked.length}`
  )

  const history = new Map<string, QualityFold>()
  const readings: SeatReading[] = []

  let analysed = 0
  for (const entry of mine) {
    const game = toStoredGame(entry)
    if (!game) continue

    let analysis
    try {
      analysis = await analyseGame(game, { minPlies: 16, skipOpeningPlies: 8 })
    } catch {
      continue
    }
    analysed += 1
    if (analysed % 20 === 0) {
      process.stdout.write(`  shard ${shard + 1}: ${analysed}/${mine.length}\n`)
    }

    for (const color of ['white', 'black'] as const) {
      const side = analysis[color]
      if (side.plies.length === 0) continue
      const playerKey = color === 'white' ? entry.whiteKey : entry.blackKey
      const elo = color === 'white' ? entry.whiteElo : entry.blackElo

      const previous = history.get(playerKey) ?? { mean: null, m2: null, samples: 0 }
      const gamesBefore = previous.samples

      // Trusted from a single prior game, not from the production floor, so every seat
      // produces a number and the history threshold can be swept afterwards without
      // re-running the engine. Applying the production floor here would throw away the
      // seats with little history, and those are exactly the ones the question is about:
      // how the false-positive rate falls as history accumulates.
      const deviation = qualityDeviation(side, {
        qualityMean: previous.mean,
        qualityM2: previous.m2,
        qualitySamples: gamesBefore,
        qualityTrusted: gamesBefore >= 1
      })

      readings.push({
        playerKey,
        elo,
        roomId: entry.roomId,
        meanCpLoss: side.meanCpLoss,
        thinkCv: side.thinkCv,
        topMoveRate: side.topMoveRate,
        gamesBefore,
        deviation,
        fired: deviation !== null && deviation >= DEFAULT_THRESHOLDS.minQualityDeviation
      })

      // Folded unconditionally. On honest play nothing is ever flagged, so excluding
      // flagged games cannot change anything here, and leaving it out keeps the recorded
      // deviations comparable across a sweep: a history built with exclusions would give
      // different numbers depending on which threshold is later chosen, which would make
      // the sweep measure its own assumption rather than the false-positive rate.
      history.set(playerKey, foldQuality(previous, side.meanCpLoss))
    }
  }

  // Written to disk so the history threshold can be swept without paying for the engine
  // again. Re-running Stockfish over these games takes about half an hour; re-reading this
  // file takes milliseconds, and the sweep is the part that gets iterated on.
  const dumpPath = path.replace(
    /\.json$/,
    shardCount > 1 ? `.readings.shard${shard}.jsonl` : '.readings.jsonl'
  )
  writeFileSync(
    dumpPath,
    readings
      .map((r) => JSON.stringify(r))
      .join('\n') + '\n'
  )
  console.log(`\nper-seat readings written to ${dumpPath}`)

  const judged = readings.filter((r) => r.deviation !== null)
  const fired = judged.filter((r) => r.fired)

  console.log(`\ngames analysed: ${analysed}`)
  console.log(
    `seats measured: ${readings.length}, of which ${judged.length} had enough history to judge`
  )
  console.log(
    `\n=== the live signal on real three-minute games ===\n` +
      `  threshold: ${DEFAULT_THRESHOLDS.minQualityDeviation} standard deviations of the player's own spread\n`
  )
  console.log(
    `  false positives: ${fired.length}/${judged.length} = ` +
      `${((fired.length / judged.length) * 100).toFixed(1)}%  (budget is 7%)`
  )

  if (fired.length > 0) {
    console.log('\n  the honest games it would have marked:')
    for (const r of fired.slice(0, 12)) {
      console.log(
        `    ${r.roomId} ${r.playerKey.slice(0, 22).padEnd(22)} elo ${String(r.elo).padEnd(5)}` +
          ` games before ${String(r.gamesBefore).padEnd(3)} deviation ${r.deviation?.toFixed(2)}` +
          `  meanCpLoss ${r.meanCpLoss?.toFixed(1)}`
      )
    }
  }

  console.log('\n=== deviation, by how much history the player had ===')
  console.log('games before   seats   fired   rate     p50 dev   p95 dev')
  for (const n of [4, 5, 6, 7]) {
    const group = judged.filter((r) => r.gamesBefore === n)
    if (group.length === 0) continue
    const devs = group.map((r) => r.deviation as number)
    const hits = group.filter((r) => r.fired).length
    console.log(
      `${String(n).padEnd(14)}${String(group.length).padEnd(8)}${String(hits).padEnd(8)}` +
        `${((hits / group.length) * 100).toFixed(1).padStart(6)}%` +
        `${percentile(devs, 0.5).toFixed(2).padStart(11)}${percentile(devs, 0.95).toFixed(2).padStart(10)}`
    )
  }

  console.log('\n=== deviation, by rating band ===')
  console.log('band          seats   fired   rate     p50 dev   p95 dev')
  const bands: Array<[number, number, string]> = [
    [0, 1200, '<1200'],
    [1200, 1400, '1200-1400'],
    [1400, 1600, '1400-1600'],
    [1600, 1800, '1600-1800'],
    [1800, 2000, '1800-2000'],
    [2000, 9999, '2000+']
  ]
  for (const [lo, hi, label] of bands) {
    const group = judged.filter((r) => r.elo >= lo && r.elo < hi)
    if (group.length < 10) continue
    const devs = group.map((r) => r.deviation as number)
    const hits = group.filter((r) => r.fired).length
    console.log(
      `${label.padEnd(14)}${String(group.length).padEnd(8)}${String(hits).padEnd(8)}` +
        `${((hits / group.length) * 100).toFixed(1).padStart(6)}%` +
        `${percentile(devs, 0.5).toFixed(2).padStart(11)}${percentile(devs, 0.95).toFixed(2).padStart(10)}`
    )
  }

  console.log('\n=== for reference: the other measurements on the same games ===')
  const cv = readings.map((r) => r.thinkCv).filter((v): v is number => v !== null)
  const top = readings.map((r) => r.topMoveRate).filter((v): v is number => v !== null)
  const cpl = readings.map((r) => r.meanCpLoss).filter((v): v is number => v !== null)
  const show = (label: string, values: number[]) =>
    console.log(
      `${label.padEnd(14)}` +
        [0.05, 0.25, 0.5, 0.75, 0.95].map((f) => percentile(values, f).toFixed(2).padStart(8)).join('')
    )
  console.log('metric'.padEnd(14) + ['p5', 'p25', 'median', 'p75', 'p95'].map((h) => h.padStart(8)).join(''))
  show('thinkCv', cv)
  show('topMoveRate', top)
  show('meanCpLoss', cpl)

  const wouldAlsoFlagTime = readings.filter(
    (r) => r.thinkCv !== null && r.thinkCv < DEFAULT_THRESHOLDS.lowThinkCv
  ).length
  console.log(
    `\nsteadyThinking, disabled, would have fired on ${wouldAlsoFlagTime}/${readings.length} ` +
      `honest seats (${((wouldAlsoFlagTime / readings.length) * 100).toFixed(1)}%)`
  )
  const agreement = judged.filter(
    (r) =>
      r.fired &&
      r.thinkCv !== null &&
      r.thinkCv < DEFAULT_THRESHOLDS.lowThinkCv
  ).length
  console.log(
    `both the live signal and the disabled timing signal on the same seat: ${agreement}`
  )
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})