/**
 * Turns real Lichess PGN into the timing measurements this detector uses.
 *
 * Built because the thresholds needed real play in this application's own format and
 * none existed. The tournament corpus that had been used recorded timing while showing
 * the engine's move on screen, which contaminates the very thing it would measure, and
 * its clock was five minutes against our three.
 *
 * Lichess publishes these under CC0 at database.lichess.org/db-univ, with clock
 * comments in centiseconds. Three thousand games of our own time control came out of a
 * single month of that stream.
 *
 * What this can and cannot produce is worth being blunt about. Everything timing-related
 * comes out of the PGN and the board: think times, legal move counts, and the three
 * timing statistics derived from them. Nothing engine-derived comes out, because
 * running an engine over these positions is what the whole exercise exists to avoid. So
 * `thinkCv`, `complexityRatio`, `complexitySpread` and `timeComplexityCorr` are measured
 * here and `topMoveRate` and the centipawn-loss figures are not.
 *
 * Usage: npx tsx src/lib/chess/anti-cheat/evalLichessPgn.ts /tmp/lichess/sample.pgn
 */
import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
/**
 * Mirrors the private constants in replay.ts.
 *
 * Duplicated rather than exported because a harness that imports the values it is
 * measuring against cannot catch them being changed. thresholds.probe asserts these
 * still match, which is the check that actually matters.
 */
const FORCED = 5
const BRANCHING = 15
const MIN_SAMPLES = 10

/** Skips the book, matching production. */
const SKIP_OPENING_PLIES = 8

interface TimedPly {
  color: 'w' | 'b'
  /** Clock remaining after the move, in seconds. */
  clockAfter: number
  thinkMs: number
  legalMoveCount: number
}

interface Seat {
  key: string
  color: 'w' | 'b'
  elo: number
  plies: TimedPly[]
}

/**
 * Reads one clock comment.
 *
 * The tag is `%clkc` and the value is centiseconds, not the `%clk` of seconds the
 * monthly standard dumps use. Guessing that tag gives a number a thousand times too
 * large and every game's timing comes out absurd, so both forms are accepted and the
 * seconds-based one is scaled.
 */
function readClock(annotation: string | undefined): number | null {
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
 * Splits a game into its tags and its movetext.
 *
 * The header is matched as the leading run of bracketed tag lines rather than found by
 * locating the last `]`, because the last bracket in a game is not in the header: the
 * clock annotation is written `{ [%clkc 180] }`, so a search for the final bracket lands
 * inside the movetext and returns a game whose tags are correct and whose moves are
 * empty. Nothing complains, every game measures as untimed, and the run reports zero
 * seats rather than an error.
 */
function splitGame(text: string): { tags: Record<string, string>; body: string } {
  const headerMatch = /^((?:\[[^\]]*\]\s*)+)/.exec(text)
  if (!headerMatch) {
    return { tags: {}, body: '' }
  }
  const header = headerMatch[1]
  const body = text.slice(header.length)
  const tags: Record<string, string> = {}
  for (const match of header.matchAll(/\[(\w+)\s+"([^"]*)"\]/g)) {
    tags[match[1]] = match[2]
  }
  return { tags, body }
}

/** Minutes and increment from a PGN TimeControl tag, or null when untimed. */
function parseTimeControl(value: string | undefined): { seconds: number; increment: number } | null {
  if (!value) return null
  const match = /^(\d+)\+(\d+)$/.exec(value)
  if (!match) return null
  return { seconds: Number(match[1]), increment: Number(match[2]) }
}

/**
 * Replays one game and returns both seats' timed plies.
 *
 * Think time is the drop in remaining clock across a move, plus the increment that was
 * added back, because that is the interval the player actually spent deciding. Reading
 * the clock difference alone would understate every move by the increment, which in a
 * game with increment is most of them.
 *
 * The first move of each side has no previous reading to difference against, so it is
 * dropped rather than guessed: the opening clock is a standing start, not a decision.
 */
function replayGame(
  body: string,
  timeControl: { seconds: number; increment: number } | null
): { w: TimedPly[]; b: TimedPly[] } {
  const chess = new Chess()
  const out: { w: TimedPly[]; b: TimedPly[] } = { w: [], b: [] }
  let previousClock = timeControl ? timeControl.seconds : null
  let firstMoveSeen = { w: false, b: false }

  // Comments are marked rather than stripped, because the clock lives inside one and
  // dropping it silently turns every think time into zero.
  //
  // Wrapping in a sentinel rather than keeping the braces means a move and its comment
  // stay one whitespace-delimited token; separating them with a space splits
  // `{ [%clkc 180] }` into three pieces, the clock becomes unparseable, and the whole
  // game measures as untimed. That failure is silent, which is what makes it worth
  // writing down.
  const marked = body
    .replace(/\d+\.(\.\.)?/g, ' ')
    .replace(/\$\d+/g, ' ')
    .replace(/;[^\n]*/g, ' ')
    .replace(/\{([^}]*)\}/g, (_match, inner) => `\u241F${inner.replace(/\s+/g, '')}\u241F`)

  const tokens = marked.split(/\s+/).filter((token) => token.length > 0)
  let pendingSan: string | null = null
  let pendingAnnotation: string | null = null

  for (const token of tokens) {
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) continue

    let san: string
    let annotation: string | undefined
    if (token.startsWith('\u241F')) {
      // An annotation attaches to the move immediately before it.
      if (pendingSan === null) continue
      san = pendingSan
      annotation = token
      pendingSan = null
    } else {
      // A move: hold it until we know whether an annotation follows.
      pendingAnnotation = pendingAnnotation
      pendingSan = token
      continue
    }
    void pendingAnnotation

    const clockAfter = readClock(annotation)
    let move: ReturnType<Chess['move']>
    try {
      move = chess.move(san)
    } catch {
      // Promotion written with an @, or some other lichess-specific spelling.
      const normalised = san.replace(/([NBRQ])@([a-h][1-8])/g, '$1$2').replace(/x([NBRQ])@/, '$1')
      try {
        move = chess.move(normalised)
      } catch {
        break
      }
    }
    if (!move) break

    const side = move.color === 'w' ? 'w' : 'b'
    const legal = chess.moves().length
    let thinkMs = 0
    const usable =
      clockAfter !== null &&
      previousClock !== null &&
      firstMoveSeen[side] &&
      clockAfter <= previousClock + 0.5

    if (usable && timeControl && previousClock !== null) {
      const spentSeconds = previousClock - clockAfter + timeControl.increment
      // A negative or absurd figure means the reading was not a decision interval.
      if (spentSeconds >= 0 && spentSeconds <= timeControl.seconds) {
        thinkMs = Math.round(spentSeconds * 1000)
      }
    }

    out[side].push({ color: side, clockAfter: clockAfter ?? 0, thinkMs, legalMoveCount: legal })
    firstMoveSeen[side] = true
    if (clockAfter !== null) previousClock = clockAfter

    if (chess.isGameOver()) break
  }

  return out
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

/** Coefficient of variation, matching the production definition. */
function coefficientOfVariation(values: number[]): number | null {
  if (values.length < 2) return null
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length
  if (mean <= 0) return null
  const variance =
    values.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) / (values.length - 1)
  return Math.sqrt(variance) / mean
}

function correlation(xs: number[], ys: number[]): number | null {
  const n = xs.length
  if (n < 8) return null
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let cov = 0
  let vx = 0
  let vy = 0
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - mx
    const dy = ys[i] - my
    cov += dx * dy
    vx += dx * dx
    vy += dy * dy
  }
  if (vx <= 0 || vy <= 0) return null
  const r = cov / Math.sqrt(vx * vy)
  return Number.isFinite(r) ? r : null
}

function interquartileSpread(values: number[]): number | null {
  if (values.length < 8) return null
  const sorted = values.slice().sort((a, b) => a - b)
  const at = (f: number) => sorted[Math.min(sorted.length - 1, Math.round(f * (sorted.length - 1)))]
  return at(0.75) - at(0.25)
}

interface MeasuredSeat extends Seat {
  thinkCv: number | null
  complexityRatio: number | null
  complexitySpread: number | null
  timeComplexityCorr: number | null
  band: string
}

function band(elo: number): string {
  if (elo < 1000) return '<1000'
  if (elo < 1200) return '1000-1200'
  if (elo < 1400) return '1200-1400'
  if (elo < 1600) return '1400-1600'
  if (elo < 1800) return '1600-1800'
  if (elo < 2000) return '1800-2000'
  return '2000+'
}

function measure(seat: Seat): MeasuredSeat {
  const timed = seat.plies.filter((p) => p.thinkMs > 0)
  const forced = timed.filter((p) => p.legalMoveCount <= FORCED)
  const branching = timed.filter((p) => p.legalMoveCount >= BRANCHING)

  const meanOf = (list: TimedPly[]) =>
    list.length === 0 ? null : list.reduce((sum, p) => sum + p.thinkMs, 0) / list.length

  const forcedMean = meanOf(forced)
  const branchingMean = meanOf(branching)

  const legalCounts = seat.plies.map((p) => p.legalMoveCount)
  const times = timed.map((p) => p.thinkMs)

  return {
    ...seat,
    band: band(seat.elo),
    thinkCv: coefficientOfVariation(times),
    complexityRatio:
      forced.length >= MIN_SAMPLES &&
      branching.length >= MIN_SAMPLES &&
      forcedMean !== null &&
      branchingMean !== null &&
      forcedMean > 0
        ? branchingMean / forcedMean
        : null,
    complexitySpread: interquartileSpread(legalCounts),
    timeComplexityCorr: correlation(
      timed.map((p) => p.legalMoveCount),
      times
    )
  }
}

function main() {
  const path = process.argv[2] ?? '/tmp/lichess/sample.pgn'
  const text = readFileSync(path, 'utf8')
  const games = text
    .split(/\n(?=\[Event )/)
    .map((g) => g.trim())
    .filter((g) => g.startsWith('[Event'))

  const seats: MeasuredSeat[] = []
  let skippedShort = 0
  let skippedTimeless = 0

  for (const game of games) {
    const { tags, body } = splitGame(game)
    const timeControl = parseTimeControl(tags.TimeControl)
    if (!timeControl) {
      skippedTimeless += 1
      continue
    }
    const played = replayGame(body, timeControl)

    const whiteElo = Number(tags.WhiteElo)
    const blackElo = Number(tags.BlackElo)
    if (!Number.isFinite(whiteElo) || !Number.isFinite(blackElo)) continue

    const skipTo = Math.floor(SKIP_OPENING_PLIES / 2)

    for (const [side, key] of [
      ['w', tags.White ?? '?'],
      ['b', tags.Black ?? '?']
    ] as const) {
      const all = played[side]
      // Opening plies are dropped per side, since skipOpeningPlies counts the whole game.
      const kept = all.slice(skipTo)
      if (kept.filter((p) => p.thinkMs > 0).length < 10) {
        skippedShort += 1
        continue
      }
      seats.push(
        measure({
          key,
          color: side,
          elo: side === 'w' ? whiteElo : blackElo,
          plies: kept
        })
      )
    }
  }

  console.log(
    `\ngames parsed: ${games.length}, seats measured: ${seats.length}` +
      `  (too short: ${skippedShort}, untimed: ${skippedTimeless})`
  )

  const quantileRow = (label: string, values: (number | null)[]) => {
    const present = values.filter((v): v is number => v !== null)
    console.log(
      `${label.padEnd(28)}` +
        [
          present.length,
          0.01,
          0.05,
          0.25,
          0.5,
          0.75,
          0.95,
          0.99
        ]
          .map((f, i) =>
            i === 0
              ? String(f).padStart(7)
              : percentile(present, f).toFixed(2).padStart(7)
          )
          .join('')
    )
  }

  console.log('\n=== real human 3+0 games, timing statistics ===')
  console.log(
    'metric'.padEnd(28) +
      ['n', 'p1', 'p5', 'p25', 'median', 'p75', 'p95', 'p99']
        .map((h) => h.padStart(7))
        .join('')
  )
  quantileRow('thinkCv', seats.map((s) => s.thinkCv))
  quantileRow('complexitySpread', seats.map((s) => s.complexitySpread))
  quantileRow('timeComplexityCorr', seats.map((s) => s.timeComplexityCorr))
  const withRatio = seats.filter((s) => s.complexityRatio !== null)
  quantileRow(
    'complexityRatio',
    withRatio.map((s) => s.complexityRatio)
  )
  console.log(
    `\ncomplexityRatio produced a value for ${withRatio.length} of ${seats.length} seats` +
      ` (${((withRatio.length / seats.length) * 100).toFixed(1)}%)`
  )

  console.log('\n=== by rating band: thinkCv ===')
  console.log('band'.padEnd(14) + ['n', 'p1', 'p5', 'median', 'p95'].map((h) => h.padStart(9)).join(''))
  for (const b of ['<1000', '1000-1200', '1200-1400', '1400-1600', '1600-1800', '1800-2000', '2000+']) {
    const group = seats.filter((s) => s.band === b)
    if (group.length < 20) continue
    const values = group.map((s) => s.thinkCv).filter((v): v is number => v !== null)
    console.log(
      b.padEnd(14) +
        [
          values.length,
          percentile(values, 0.01),
          percentile(values, 0.05),
          percentile(values, 0.5),
          percentile(values, 0.95)
        ]
          .map((v, i) => (i === 0 ? String(v).padStart(9) : v.toFixed(2).padStart(9)))
          .join('')
    )
  }

  console.log('\n=== by rating band: does think time track complexity? ===')
  console.log('band'.padEnd(14) + ['n', 'corr p5', 'corr med', 'ratio n', 'ratio med'].map((h) => h.padStart(11)).join(''))
  for (const b of ['<1000', '1000-1200', '1200-1400', '1400-1600', '1600-1800', '1800-2000', '2000+']) {
    const group = seats.filter((s) => s.band === b)
    if (group.length < 20) continue
    const corr = group.map((s) => s.timeComplexityCorr).filter((v): v is number => v !== null)
    const ratios = group.map((s) => s.complexityRatio).filter((v): v is number => v !== null)
    console.log(
      b.padEnd(14) +
        [
          group.length,
          percentile(corr, 0.05).toFixed(2),
          percentile(corr, 0.5).toFixed(2),
          ratios.length,
          ratios.length === 0 ? '-' : percentile(ratios, 0.5).toFixed(2)
        ]
          .map((v) => String(v).padStart(11))
          .join('')
    )
  }
}

main()