#!/usr/bin/env node
// Builds src/data/puzzles.json from the Lichess puzzle database.
//
// Source: scripts/data/lichess_db_puzzle.csv.zst (official lichess-db dump, CC0).
//
// Lichess CSV conventions this script relies on:
//   - The FEN's side to move is the OPPONENT.
//   - Moves is the continuation starting with that opponent move, so the
//     solver's moves sit at the odd indices (Moves[1], Moves[3], ...).
//   - PuzzleId / Rating / Themes are used for sampling and difficulty filters.
//
// Usage: node scripts/import-puzzles.mjs [--limit 3000] [--min 600] [--max 2800]

import { spawn } from 'node:child_process'
import { createReadStream, existsSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Chess } from 'chess.js'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = resolve(SCRIPT_DIR, '..')
const SOURCE_FILE = resolve(SCRIPT_DIR, 'data/lichess_db_puzzle.csv.zst')
const OUTPUT_FILE = resolve(PROJECT_ROOT, 'src/data/puzzles.json')

const OPTIONS = {
  limit: 3000,
  minRating: 600,
  maxRating: 2800,
  bandWidth: 200,
  // A puzzle is only worth showing if a decent number of people have solved it,
  // which also filters out the noisiest auto-generated positions.
  minPlays: 100,
  maxRatingDeviation: 200,
  maxLineMoves: 16,
  seed: 0x5eed1234,
  // Used only when a row has no usable RatingDeviation. Chosen mid-range: it
  // barely matters because OPTIONS.maxRatingDeviation already rejects the
  // puzzles whose difficulty is genuinely uncertain.
  fallbackDeviation: 80,
  // Over-sample per band so that chess.js validation has spares to fall back on.
  overSample: 4,
}

function parseArgs(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const [flag, inlineValue] = argv[i].split('=')
    const value = inlineValue ?? argv[i + 1]
    const consumeNext = inlineValue === undefined
    switch (flag) {
      case '--limit':
        OPTIONS.limit = Number(value)
        if (consumeNext) i += 1
        break
      case '--min':
        OPTIONS.minRating = Number(value)
        if (consumeNext) i += 1
        break
      case '--max':
        OPTIONS.maxRating = Number(value)
        if (consumeNext) i += 1
        break
      case '--help':
        console.log('Usage: node scripts/import-puzzles.mjs [--limit N] [--min RATING] [--max RATING]')
        process.exit(0)
        break
      default:
        break
    }
  }
}

function mulberry32(seed) {
  let state = seed >>> 0
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function bandOf(rating) {
  return Math.floor(rating / OPTIONS.bandWidth) * OPTIONS.bandWidth
}

/**
 * Turns a raw CSV row into a puzzle object, or null if the row fails the cheap
 * quality gates. Full chess.js validation happens later, on sampled rows only,
 * because replaying six million games would be far too slow.
 */
function parseRow(fields) {
  if (fields.length !== 11) return null

  const id = fields[0]
  const fen = fields[1]
  const moves = fields[2]
  const rating = Number(fields[3])
  const ratingDeviation = Number(fields[4])
  const nbPlays = Number(fields[6])
  const themes = fields[7]
  const gameUrl = fields[8]

  if (!id || !fen || !moves || !themes) return null
  if (!Number.isFinite(rating) || !Number.isFinite(nbPlays)) return null
  if (rating < OPTIONS.minRating || rating >= OPTIONS.maxRating) return null
  if (nbPlays < OPTIONS.minPlays) return null
  if (Number.isFinite(ratingDeviation) && ratingDeviation > OPTIONS.maxRatingDeviation) return null

  const moveList = moves.split(' ')
  // Need at least the opponent's move plus one solver move.
  if (moveList.length < 2 || moveList.length > OPTIONS.maxLineMoves) return null

  // ratingDeviation is kept, not just filtered on: the puzzle's own Glicko-2
  // uncertainty is what decides how much a solve moves the solver's rating, so
  // dropping it would make every puzzle look equally well determined.
  return {
    id,
    fen,
    moveList,
    rating,
    ratingDeviation: Number.isFinite(ratingDeviation) ? ratingDeviation : OPTIONS.fallbackDeviation,
    themes: themes.split(' '),
    gameUrl,
    nbPlays,
  }
}

/**
 * Replays the whole line with chess.js. This proves the FEN is legal, that every
 * UCI move is legal in context, that the solver/opponent parity is what we
 * assumed, and that the puzzle is still playable after the opponent's reply.
 */
function validatePuzzle(puzzle) {
  let chess
  try {
    chess = new Chess(puzzle.fen)
  } catch {
    return null
  }

  const solverColor = chess.turn() === 'w' ? 'b' : 'w'

  for (let i = 0; i < puzzle.moveList.length; i += 1) {
    if (i === 1) {
      // Position the solver actually has to solve: the opponent has replied, so
      // the game must still be running.
      if (chess.isGameOver()) return null
    }
    let move
    try {
      move = chess.move(puzzle.moveList[i])
    } catch {
      return null
    }
    if (!move) return null

    const expectedColor = i % 2 === 0 ? (solverColor === 'w' ? 'b' : 'w') : solverColor
    if (move.color !== expectedColor) return null
  }

  if (chess.isGameOver()) return null

  return { ...puzzle, solverColor }
}

function reservoirSizePerBand() {
  const bandCount = Math.ceil((OPTIONS.maxRating - OPTIONS.minRating) / OPTIONS.bandWidth)
  const perBand = Math.ceil(OPTIONS.limit / bandCount)
  return perBand
}

async function streamRows(onRow) {
  if (!existsSync(SOURCE_FILE)) {
    throw new Error(
      `Missing ${SOURCE_FILE}. Download the Lichess puzzle dump first:\n` +
        '  curl -L -o scripts/data/lichess_db_puzzle.csv.zst \\\n' +
        '    https://lichess.org/api/puzzle/db?encoding=zstd',
    )
  }

  const zstd = spawn('zstd', ['-dc', SOURCE_FILE], { stdio: ['ignore', 'pipe', 'inherit'] })
  let streamError = null
  zstd.on('error', (error) => {
    streamError = error
  })

  const zstdStream = zstd.stdout
  zstdStream.setEncoding('utf8')

  let pending = ''
  let isHeader = true
  let rowCount = 0

  const handleLine = (line) => {
    if (isHeader) {
      isHeader = false
      return
    }
    if (!line) return
    rowCount += 1
    onRow(line)
  }

  await new Promise((resolvePromise, reject) => {
    zstdStream.on('data', (chunk) => {
      pending += chunk
      let newlineIndex = pending.indexOf('\n')
      while (newlineIndex !== -1) {
        const line = pending.slice(0, newlineIndex).replace(/\r$/, '')
        pending = pending.slice(newlineIndex + 1)
        handleLine(line)
        newlineIndex = pending.indexOf('\n')
      }
    })
    zstdStream.on('end', () => {
      if (pending) handleLine(pending.replace(/\r$/, ''))
      resolvePromise()
    })
    zstdStream.on('error', reject)
    zstd.on('close', (code) => {
      if (streamError) return reject(streamError)
      if (code !== 0) return reject(new Error(`zstd exited with code ${code}`))
    })
  })

  return rowCount
}

async function main() {
  parseArgs(process.argv.slice(2))

  if (!existsSync(SOURCE_FILE)) {
    console.error(`Source database not found: ${SOURCE_FILE}`)
    console.error('Download it with:')
    console.error('  mkdir -p scripts/data')
    console.error('  curl -L -o scripts/data/lichess_db_puzzle.csv.zst \\')
    console.error('    https://lichess.org/api/puzzle/db?encoding=zstd')
    process.exit(1)
  }

  const sourceSizeMb = (statSync(SOURCE_FILE).size / 1024 / 1024).toFixed(1)
  const perBand = reservoirSizePerBand()
  const reservoirCapacity = perBand * OPTIONS.overSample
  const random = mulberry32(OPTIONS.seed)
  const reservoirs = new Map()
  const seenPerBand = new Map()
  let eligibleCount = 0

  console.log(`Source: ${SOURCE_FILE} (${sourceSizeMb} MB compressed)`)
  console.log(
    `Selecting ~${OPTIONS.limit} puzzles, rating ${OPTIONS.minRating}-${OPTIONS.maxRating - 1}, ` +
      `>=${OPTIONS.minPlays} plays, ${perBand} per ${OPTIONS.bandWidth}-point band`,
  )

  const startedAt = Date.now()
  const totalRows = await streamRows((line) => {
    const puzzle = parseRow(line.split(','))
    if (!puzzle) return

    eligibleCount += 1
    const band = bandOf(puzzle.rating)
    let reservoir = reservoirs.get(band)
    if (!reservoir) {
      reservoir = []
      reservoirs.set(band, reservoir)
      seenPerBand.set(band, 0)
    }

    const seen = seenPerBand.get(band) + 1
    seenPerBand.set(band, seen)

    // Classic reservoir sampling keeps a uniform random sample per band, so
    // low PuzzleIds do not get over-represented.
    if (reservoir.length < reservoirCapacity) {
      reservoir.push(puzzle)
      return
    }
    const swapIndex = Math.floor(random() * seen)
    if (swapIndex < reservoirCapacity) {
      reservoir[swapIndex] = puzzle
    }
  })

  console.log(
    `Scanned ${totalRows.toLocaleString('en-US')} rows in ${((Date.now() - startedAt) / 1000).toFixed(1)}s ` +
      `(${eligibleCount.toLocaleString('en-US')} passed the quality filters)`,
  )

  const selected = []
  const rejectedByValidation = new Map()
  const bands = [...reservoirs.keys()].sort((a, b) => a - b)

  for (const band of bands) {
    // Prefer the most-attempted puzzles inside the random sample: they are the
    // ones players agree are well-posed.
    const candidates = reservoirs.get(band).sort((a, b) => b.nbPlays - a.nbPlays)
    let kept = 0
    let rejected = 0
    for (const candidate of candidates) {
      if (kept >= perBand) break
      const validated = validatePuzzle(candidate)
      if (!validated) {
        rejected += 1
        continue
      }
      selected.push(validated)
      kept += 1
    }
    if (rejected > 0) rejectedByValidation.set(band, rejected)
    console.log(
      `  rating ${band}-${band + OPTIONS.bandWidth - 1}: kept ${kept}` +
        (rejected > 0 ? ` (${rejected} failed chess.js validation)` : ''),
    )
  }

  selected.sort((a, b) => a.rating - b.rating || a.id.localeCompare(b.id))

  const puzzleThemes = new Map()
  for (const puzzle of selected) {
    for (const theme of puzzle.themes) {
      puzzleThemes.set(theme, (puzzleThemes.get(theme) ?? 0) + 1)
    }
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    source: 'https://github.com/lichess-org/lila-db/blob/master/puzzle/db_puzzle.csv.zst',
    license: 'CC0 / public domain (lichess-org)',
    ratingRange: [OPTIONS.minRating, OPTIONS.maxRating - 1],
    count: selected.length,
    themes: [...puzzleThemes.keys()].sort(),
    puzzles: selected.map((puzzle) => ({
      id: puzzle.id,
      fen: puzzle.fen,
      moves: puzzle.moveList,
      rating: puzzle.rating,
      ratingDeviation: puzzle.ratingDeviation,
      solverColor: puzzle.solverColor,
      themes: puzzle.themes,
      gameUrl: puzzle.gameUrl,
    })),
  }

  writeFileSync(OUTPUT_FILE, `${JSON.stringify(payload)}\n`, 'utf8')
  const outputKb = (statSync(OUTPUT_FILE).size / 1024).toFixed(1)

  console.log('')
  console.log(`Wrote ${selected.length} puzzles to ${OUTPUT_FILE} (${outputKb} KB)`)
  console.log(`Themes: ${payload.themes.join(', ')}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
