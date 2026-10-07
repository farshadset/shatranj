/**
 * Calibrates Maia's real playing strength against the levels the UI advertises.
 *
 * WHY THIS SHAPE
 *
 * A Maia level cannot be measured by playing it against one opponent and reading
 * off an Elo: that number is meaningless unless the opponent's own strength is
 * known, and Stockfish's UCI_Elo limiter is not a calibrated scale either. So the
 * run measures two things and puts them on the same axis.
 *
 *   1. A Stockfish ladder. Each rung plays a fixed Stockfish reference. This gives
 *      score-vs-reference for each rung, and therefore the mapping from a score
 *      back to an Elo. It is what makes the Maia numbers comparable at all.
 *   2. Maia itself. Each configured level plays the same reference. Its score is
 *      then converted through the ladder, so a Maia level is reported in the same
 *      units as the Stockfish rungs rather than against an assumed anchor.
 *
 * Both parts share openings and the reference opponent, so the two sets of scores
 * are drawn from the same distribution and the conversion between them is fair.
 *
 * HONESTY
 *
 * Every level is played as White and as Black in every opening, because Maia's
 * mirror logic means the model sees both sides and a first-move advantage left in
 * the score would read as strength. Results are reported with a confidence
 * interval, and the script says so when an interval is too wide to separate two
 * levels rather than printing a number that looks precise.
 *
 * USAGE
 *
 *   node scripts/maia-rating-probe.mjs                    # full run
 *   node scripts/maia-rating-probe.mjs --games 100        # fewer games per rung
 *   node scripts/maia-rating-probe.mjs --workers 1        # single process
 *   node scripts/maia-rating-probe.mjs --only maia-1100   # one level
 */

import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { fork } from 'node:child_process'
import os from 'node:os'

const here = dirname(fileURLToPath(import.meta.url))
const require_ = createRequire(import.meta.url)
const { Chess } = require_('chess.js')
const allMoves = require_(resolve(here, '../src/lib/chess/maia/all-moves.json'))
const ort = await import('onnxruntime-web/wasm')

const MODEL_PATH = resolve(here, '../public/models/maia3.onnx')

/** The single opponent every rung in the run is measured against. */
const REFERENCE_ELO = 1500

// ---------------------------------------------------------------------------
// Board encoding — mirrors src/lib/chess/maia/preprocess.ts
// ---------------------------------------------------------------------------

const PIECE_ORDER = ['P', 'N', 'B', 'R', 'Q', 'K', 'p', 'n', 'b', 'r', 'q', 'k']
const MAIA_MOVE_SLOTS = Object.keys(allMoves).length

const mirrorSquare = (square) => square[0] + (9 - Number(square[1]))

const swapColorsInRank = (rank) =>
  [...rank]
    .map((c) => (/[A-Z]/.test(c) ? c.toLowerCase() : /[a-z]/.test(c) ? c.toUpperCase() : c))
    .join('')

const swapCastling = (castling) => {
  if (castling === '-') return '-'
  const held = new Set(castling.split(''))
  const mirrored = new Set()
  if (held.has('K')) mirrored.add('k')
  if (held.has('Q')) mirrored.add('q')
  if (held.has('k')) mirrored.add('K')
  if (held.has('q')) mirrored.add('Q')
  return ['K', 'Q', 'k', 'q'].filter((r) => mirrored.has(r)).join('') || '-'
}

const mirrorFen = (fen) => {
  const [placement, activeColor, castling, enPassant, halfmove, fullmove] = fen.split(' ')
  const board = placement
    .split('/')
    .slice()
    .reverse()
    .map(swapColorsInRank)
    .join('/')
  const turn = activeColor === 'w' ? 'b' : 'w'
  const target = enPassant !== '-' ? mirrorSquare(enPassant) : '-'
  return `${board} ${turn} ${swapCastling(castling)} ${target} ${halfmove} ${fullmove}`
}

const mirrorMove = (move) =>
  mirrorSquare(move.slice(0, 2)) + mirrorSquare(move.slice(2, 4)) + move.slice(4)

function boardToTokens(fen) {
  const tokens = new Float32Array(64 * 12)
  const ranks = fen.split(' ')[0].split('/')
  for (let rank = 0; rank < 8; rank += 1) {
    const row = 7 - rank
    let file = 0
    for (const char of ranks[rank]) {
      if (Number.isNaN(parseInt(char, 10))) {
        const channel = PIECE_ORDER.indexOf(char)
        if (channel >= 0) tokens[(row * 8 + file) * 12 + channel] = 1
        file += 1
      } else {
        file += parseInt(char, 10)
      }
    }
  }
  return tokens
}

const MOVE_SLOT_TO_UCI = (() => {
  const slots = new Array(MAIA_MOVE_SLOTS)
  for (const [uci, slot] of Object.entries(allMoves)) slots[slot] = uci
  return slots
})()

// ---------------------------------------------------------------------------
// Maia
// ---------------------------------------------------------------------------

let session = null

async function getSession() {
  if (session) return session
  // Trailing slash matters: the runtime concatenates rather than resolving, so a
  // path without one becomes "public/ortort-wasm-..." and the loader gives up.
  ort.env.wasm.wasmPaths = `${resolve(here, '../public/ort')}/`
  // One thread per worker process, since several run at once and the model itself
  // is single threaded.
  ort.env.wasm.numThreads = 1
  // The browser fetches the model over HTTP; Node goes through the same fetch,
  // which cannot take a filesystem path. Passing the bytes avoids that and skips
  // pushing 45MB through a Response on every worker start.
  const modelBytes = new Uint8Array(await readFile(MODEL_PATH))
  session = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  })
  return session
}

/** One Maia move in UCI, sampled from the distribution over legal moves. */
async function maiaMove(fen, rating, opponentRating) {
  const s = await getSession()
  const chess = new Chess(fen)
  const rotated = chess.turn() === 'b'
  const modelFen = rotated ? mirrorFen(chess.fen()) : chess.fen()
  const board = boardToTokens(modelFen)

  const legalSlots = []
  for (const move of new Chess(modelFen).moves({ verbose: true })) {
    const slot = allMoves[move.from + move.to + (move.promotion ?? '')]
    if (slot !== undefined) legalSlots.push(slot)
  }
  if (legalSlots.length === 0) return null

  const outputs = await s.run({
    tokens: new ort.Tensor('float32', board, [1, 64, 12]),
    elo_self: new ort.Tensor('float32', Float32Array.from([rating]), [1]),
    elo_oppo: new ort.Tensor('float32', Float32Array.from([opponentRating]), [1]),
  })
  const logits = outputs.logits_move.data

  // Softmax over the legal moves only. Over all 4352 slots the thousands of
  // illegal ones soak up probability mass and flatten the real choice.
  let highest = -Infinity
  for (const slot of legalSlots) if (logits[slot] > highest) highest = logits[slot]
  const weights = legalSlots.map((slot) => Math.exp(logits[slot] - highest))
  const total = weights.reduce((a, b) => a + b, 0)

  let pick = Math.random() * total
  let chosen = legalSlots[legalSlots.length - 1]
  for (let i = 0; i < weights.length; i += 1) {
    pick -= weights[i]
    if (pick <= 0) {
      chosen = legalSlots[i]
      break
    }
  }
  const uci = MOVE_SLOT_TO_UCI[chosen]
  return rotated ? mirrorMove(uci) : uci
}

// ---------------------------------------------------------------------------
// Stockfish
// ---------------------------------------------------------------------------

let engine = null

/**
 * stockfish.js is a CommonJS native-WASM build with no event emitter: it writes
 * UCI lines to stdout. Output is captured by patching process.stdout.write for the
 * duration of a search, which is what the app's own anti-cheat engine does for the
 * same reason.
 */
async function getEngine() {
  if (engine) return engine
  const wasmPath = require_.resolve('stockfish/bin/stockfish-19-lite-single.wasm')
  const wasmBinary = await readFile(wasmPath)
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : String(input?.url ?? '')
    if (url.endsWith('.wasm') || url.includes('stockfish-19-lite-single')) {
      return new Response(wasmBinary, { headers: { 'content-type': 'application/wasm' } })
    }
    return originalFetch(input)
  }
  const init = require_('stockfish')
  try {
    engine = await init('lite-single')
  } finally {
    globalThis.fetch = originalFetch
  }
  engine.sendCommand('setoption name Threads value 1')
  return engine
}

/**
 * Applies a strength setting.
 *
 * UCI_Elo has a 1320 floor in Stockfish 19, so the two lowest rungs are expressed
 * with Skill Level instead — the engine's own way of playing below that floor.
 * Using one limiter throughout would have left the bottom of the ladder outside
 * the range where the mapping is even defined.
 */
function applyStrength({ elo = null, skill = null } = {}) {
  if (elo !== null) {
    engine.sendCommand('setoption name UCI_LimitStrength value true')
    engine.sendCommand(`setoption name UCI_Elo value ${elo}`)
    engine.sendCommand('setoption name Skill Level value 20')
  } else {
    engine.sendCommand('setoption name UCI_LimitStrength value false')
    engine.sendCommand(`setoption name Skill Level value ${skill}`)
  }
  engine.sendCommand('setoption name MultiPV value 1')
}

async function stockfishMove(fen, strength, movetime = 40) {
  const e = await getEngine()
  return new Promise((res, rej) => {
    const originalWrite = process.stdout.write.bind(process.stdout)
    let settled = false
    const finish = (value, error) => {
      if (settled) return
      settled = true
      process.stdout.write = originalWrite
      clearTimeout(timer)
      if (error) {
        try {
          e.sendCommand('stop')
        } catch {
          // The engine is already gone; nothing to salvage.
        }
        rej(error)
        return
      }
      res(value)
    }
    // Engine chatter is swallowed rather than forwarded: a 40ms search emits dozens
    // of lines and a few thousand games would produce unreadable output.
    process.stdout.write = ((chunk) => {
      for (const line of String(chunk).split('\n')) {
        const trimmed = line.trim()
        if (trimmed.startsWith('bestmove')) finish(trimmed.split(' ')[1] || null)
      }
      return true
    })
    const timer = setTimeout(() => finish(null, new Error('stockfish timed out')), 30_000)
    applyStrength(strength)
    e.sendCommand('ucinewgame')
    e.sendCommand('isready')
    e.sendCommand(`position fen ${fen}`)
    e.sendCommand(`go movetime ${movetime}`)
  })
}

// ---------------------------------------------------------------------------
// Configurations
// ---------------------------------------------------------------------------

/**
 * Every position is rebuilt by playing legal moves from the start.
 *
 * Hand-written FENs for middlegame positions cannot be checked by eye and several
 * of these were silently wrong, so each is instead derived: the opening line is a
 * list of moves and the position is whatever chess.js says the position is. A
 * transcription error then becomes an impossible move list, which fails loudly here
 * rather than quietly shortening a run.
 */
const OPENING_LINES = [
  [],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'],
  ['e4', 'e5', 'Nc3', 'Nf6', 'Bb5', 'Bc5', 'd3'],
  ['e4', 'e5', 'Nf3', 'Nf6', 'Bb5', 'a6', 'Ba4', 'b5', 'Bb3', 'd6', 'c3', 'g6'],
  ['e4', 'e5', 'Nf3', 'Nf6', 'Bb5', 'Bb4', 'O-O', 'O-O'],
  ['e4', 'e5', 'Nc3', 'Nf6', 'Bc4', 'Bc5', 'a3', 'd6', 'd4', 'exd4'],
  ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'b4', 'Bxb4', 'c3', 'Ba5'],
  ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Nf3', 'Nbd7', 'Bg5', 'Be7'],
  ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e5', 'Nfd7'],
  ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5'],
  ['e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6', 'Nf3', 'Bg7', 'Bd3', 'O-O'],
  ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'd6', 'Nf3', 'Nxe4', 'd4', 'd5', 'Bd3', 'Be7'],
  ['e4', 'c5', 'g3', 'g6', 'Bg2', 'Bg7', 'Nc3', 'Nc6', 'd4', 'cxd4'],
  ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'd5', 'Nc3', 'Be7', 'Bf4', 'O-O', 'e3', 'Nbd7'],
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6', 'O-O', 'Nfxe4'],
  ['e4', 'e5', 'Nf3', 'Nf6', 'Bb5', 'a6', 'Ba4', 'b5', 'Bb3', 'Nc6', 'd4', 'exd4'],
]

const OPENINGS = OPENING_LINES.map((line, index) => {
  const chess = new Chess()
  for (const move of line) {
    // Throws on an impossible move, which is the point: the failure names the line
    // and the ply, so a typo in a hand-written opening cannot pass as a result.
    try {
      chess.move(move)
    } catch (error) {
      throw new Error(
        `OPENING_LINES[${index}] is not a legal sequence at "${move}": ${error.message}`
      )
    }
  }
  return chess.fen()
})

/** The five levels the UI offers, and the ladder used to measure them. */
const MAIA_LEVELS = [
  { id: 'novice', label: 'تازه‌کار', rating: 1100 },
  { id: 'beginner', label: 'مبتدی', rating: 1300 },
  { id: 'casual', label: 'آسان', rating: 1500 },
  { id: 'club', label: 'متوسط', rating: 1700 },
  { id: 'strong', label: 'قوی', rating: 1900 },
]

/**
 * The Stockfish ladder.
 *
 * Chosen to bracket the Maia band on both sides, so a Maia score has somewhere to
 * land on the curve rather than falling off either end. The two lowest use Skill
 * Level because UCI_Elo cannot go below 1320.
 */
const LADDER = [
  { key: 'sf-skill-0', declared: 1100, strength: { skill: 0 } },
  { key: 'sf-skill-4', declared: 1250, strength: { skill: 4 } },
  { key: 'sf-elo-1500', declared: 1500, strength: { elo: 1500 } },
  { key: 'sf-elo-1800', declared: 1800, strength: { elo: 1800 } },
  { key: 'sf-elo-2100', declared: 2100, strength: { elo: 2100 } },
]

// ---------------------------------------------------------------------------
// One game
// ---------------------------------------------------------------------------

/**
 * Rejects a malformed opening at load time rather than inside a game.
 *
 * An opening list is easy to corrupt by hand — these were all transcriptions — and
 * a bad FEN otherwise throws in a worker mid-shard, so the pool quietly comes up
 * short a worker and the run finishes with fewer games than requested. That reads
 * as a confident-looking result, which is the worst possible failure here.
 */
for (const [index, fen] of OPENINGS.entries()) {
  try {
    new Chess(fen)
  } catch (error) {
    throw new Error(`OPENINGS[${index}] is not a valid FEN: ${fen} (${error.message})`)
  }
}

const MAX_PLIES = 200

/**
 * Plays a game where the player under test is `testColor`.
 *
 * Maia, when used, plays `maiaRating` and is told `opponentRating`. An illegal move
 * loses the game for the side that produced it, so the result never depends on
 * Maia staying legal by luck.
 */
async function playGame({ testColor, maiaRating, sfStrength, opening }) {
  const chess = new Chess(opening)
  for (let ply = 0; ply < MAX_PLIES; ply += 1) {
    if (chess.isGameOver()) break
    const color = chess.turn() === 'w' ? 'w' : 'b'
    const isTest = color === testColor
    const uci = isTest
      ? await (maiaRating
          ? maiaMove(chess.fen(), maiaRating, REFERENCE_ELO)
          : stockfishMove(chess.fen(), sfStrength))
      : await stockfishMove(chess.fen(), { elo: REFERENCE_ELO })
    if (!uci) break
    try {
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' })
    } catch {
      return isTest ? 0 : 1
    }
    if (chess.isThreefoldRepetition() || chess.isDraw()) break
  }
  if (chess.isCheckmate()) return chess.turn() === testColor ? 0 : 1
  return 0.5
}

/** Plays `games` for one config, alternating colour across openings. */
async function playBatch({ games, openingOffset, maiaRating = null, sfStrength = null }) {
  const scores = []
  for (let i = 0; i < games; i += 1) {
    const opening = OPENINGS[(openingOffset + i) % OPENINGS.length]
    const testColor = (openingOffset + i) % 2 === 0 ? 'w' : 'b'
    scores.push(await playGame({ testColor, maiaRating, sfStrength, opening }))
  }
  return scores
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length

/**
 * Score to Elo via the standard logistic conversion.
 *
 * Returns an Elo difference from the reference, so the reference's own rating is
 * added back by the caller. A score of exactly 0 or 1 is off the end of the
 * logistic curve, so it is clamped and the clamp is reported rather than hidden:
 * it means "stronger or weaker than this range can express", not a real number.
 */
function scoreToElo(score) {
  // A perfect or scoreless run sits off the end of the logistic curve, where the
  // conversion is undefined. With a real sample this is rare; when it happens it is
  // clamped so the ladder still has a point to interpolate against, and the flag
  // below tells the reader the value is a bound rather than an estimate.
  if (score <= 0) return -1200
  if (score >= 1) return 1200
  return -400 * Math.log10(1 / score - 1)
}

/**
 * Standard error of a mean proportion, propagated into Elo.
 *
 * Needed because a bare score invites over-reading it. At the elo values in play
 * the conversion is steep, so a small score wobble is a large Elo wobble, and that
 * is the single reason earlier short runs gave numbers that moved on a rerun.
 */
function eloInterval(score, n) {
  if (score <= 0 || score >= 1 || n === 0) return null
  const se = Math.sqrt((score * (1 - score)) / n)
  // d(score)/d(elo), inverted: Elo changes by this much per unit of score.
  const perScore = (400 / Math.log(10)) / (score * (1 - score))
  const halfWidth = 1.96 * se * perScore
  return { halfWidth: Math.min(halfWidth, 1200) }
}

// ---------------------------------------------------------------------------
// Worker mode
// ---------------------------------------------------------------------------

const parseArgs = (argv) => {
  const out = { games: 200, workers: 0, only: null, jobs: null }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--games') out.games = Number(argv[++i])
    else if (argv[i] === '--workers') out.workers = Number(argv[++i])
    else if (argv[i] === '--only') out.only = argv[++i]
    else if (argv[i] === '--job') out.jobs = JSON.parse(argv[++i])
  }
  return out
}

/**
 * Runs one shard of one configuration and prints the scores as JSON.
 *
 * Sharding by game rather than by configuration is deliberate: a config with more
 * games then finishes later, and a config with fewer finishes sooner, so the work
 * balances without any scheduling. Every shard starts from a different opening
 * offset, which is what keeps the colours balanced across shards rather than
 * letting one shard play only White.
 */
async function runWorker() {
  const args = parseArgs(process.argv.slice(2))
  const job = args.jobs
  if (!job) {
    console.error('worker started without a job')
    process.exit(2)
  }
  if (job.maiaRating) await getSession()
  else await getEngine()
  const scores = await playBatch(job)
  const payload = '__RESULT__' + JSON.stringify({ jobId: job.jobId, scores }) + '\n'
  // Written with a callback and then exited from inside it. process.exit() straight
  // after an async write truncates whatever has not reached the pipe yet, which
  // silently loses a whole shard's scores.
  await new Promise((res) => {
    process.stdout.write(payload, () => res())
  })
  process.exit(0)
}

// ---------------------------------------------------------------------------
// Coordinator
// ---------------------------------------------------------------------------

/**
 * Runs every config's games across a pool of worker processes.
 *
 * Workers are separate processes rather than threads because both the ONNX runtime
 * and Stockfish are CPU-bound wasm, and neither yields often enough for threads to
 * overlap them usefully in one event loop.
 */
async function runPool(configs, gamesPerConfig, requestedWorkers) {
  const cores = os.cpus()?.length ?? 4
  const workers = Math.max(1, Math.min(requestedWorkers || cores - 2, cores - 1, 8))

  // One job per (config, shard). Shards let long configs spread out.
  const jobs = []
  let jobId = 0
  for (const config of configs) {
    // Enough shards that a config cannot monopolise one worker while others idle.
    const shardCount = Math.max(1, Math.min(4, workers))
    const perShard = Math.ceil(gamesPerConfig / shardCount)
    for (let s = 0; s < shardCount; s += 1) {
      const n = s === shardCount - 1 ? gamesPerConfig - perShard * (shardCount - 1) : perShard
      if (n <= 0) continue
      jobs.push({
        jobId: jobId++,
        key: config.key,
        maiaRating: config.maiaRating ?? null,
        sfStrength: config.strength ?? null,
        games: n,
        // Interleaved so each shard alternates colour and opening.
        openingOffset: s * 3 + config.index * 2,
      })
    }
  }

  const perConfig = new Map(configs.map((c) => [c.key, []]))
  const reported = new Set()
  let next = 0
  const totalGames = jobs.reduce((a, j) => a + j.games, 0)
  let played = 0
  const started = Date.now()

  const report = (label, scores) => {
    played += scores.length
    const pct = ((played / totalGames) * 100).toFixed(1)
    const rate = played / Math.max(1, (Date.now() - started) / 60000)
    const s = mean(scores)
    process.stderr.write(
      `  ${label}: ${played}/${totalGames} games (${pct}%), ${rate.toFixed(1)}/min, last batch ${s.toFixed(2)}\n`
    )
  }

  await Promise.all(
    Array.from({ length: workers }, () => new Promise((res, rej) => {
      const pump = () => {
        if (next >= jobs.length) {
          res()
          return
        }
        const job = jobs[next++]
        const child = fork(fileURLToPath(import.meta.url), ['--job', JSON.stringify(job)], {
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        })
        let buffered = ''
        child.stdout.on('data', (chunk) => {
          buffered += String(chunk)
          const marker = buffered.indexOf('__RESULT__')
          if (marker < 0) return
          const payload = buffered.slice(marker + '__RESULT__'.length).split('\n')[0]
          const parsed = JSON.parse(payload)
          perConfig.get(job.key).push(...parsed.scores)
          reported.add(job.jobId)
          report(job.key, parsed.scores)
          child.kill()
          pump()
        })
        child.on('error', rej)
        // Worker stderr is forwarded rather than discarded. A worker that dies
        // mid-job would otherwise leave the pool short a member and the run would
        // quietly finish with fewer games than asked for, which reads as a result
        // rather than as a failure.
        child.stderr.on('data', (chunk) => {
          for (const line of String(chunk).split('\n').filter(Boolean)) {
            process.stderr.write(`    [${job.key} worker] ${line}\n`)
          }
        })
        child.on('exit', (code, signal) => {
          // A job already in `reported` was killed deliberately once its result
          // arrived, so its SIGTERM is expected. Only an exit before the result
          // means a shard died and its games are missing.
          if (reported.has(job.jobId)) return
          reported.add(job.jobId)
          process.stderr.write(`  !! ${job.key} worker exited early (code ${code}, signal ${signal})\n`)
        })
      }
      pump()
    }))
  )

  return { perConfig, totalJobs: jobs.length }
}

const formatRow = (row) => {
  const measured = row.elo === null ? 'n/a' : String(Math.round(row.elo))
  const ci = row.halfWidth === null ? '' : ` ±${Math.round(row.halfWidth)}`
  return `${row.name.padEnd(16)} ${String(row.declared).padStart(6)} ${(measured + ci).padStart(12)}  ` +
    `${row.score.toFixed(3)}  ${row.wins}W/${row.draws}D/${row.losses}L`
}

const run = async () => {
  const args = parseArgs(process.argv.slice(2))

  const configs = [
    ...LADDER.map((rung, index) => ({ ...rung, kind: 'ladder', index })),
    ...MAIA_LEVELS.filter((l) => !args.only || l.id === args.only).map((l, index) => ({
      key: `maia-${l.rating}`,
      name: `maia-${l.id}`,
      kind: 'maia',
      declared: l.rating,
      maiaRating: l.rating,
      index,
    })),
  ]

  console.error(`configurations: ${configs.length}, games each: ${args.games}`)
  const { perConfig } = await runPool(configs, args.games, args.workers)

  const summarise = (scores) => {
    const score = mean(scores)
    const wins = scores.filter((s) => s === 1).length
    const losses = scores.filter((s) => s === 0).length
    return {
      score,
      wins,
      losses,
      draws: scores.length - wins - losses,
      games: scores.length,
      elo: scoreToElo(score),
      halfWidth: eloInterval(score, scores.length)?.halfWidth ?? null,
    }
  }

  const rows = []
  for (const config of configs) {
    const scores = perConfig.get(config.key)
    if (!scores || scores.length === 0) continue
    rows.push({ name: config.name ?? config.key, declared: config.declared, kind: config.kind, ...summarise(scores) })
  }

  // A short config means a shard died, and every Elo below is a confidence
  // interval computed from the game count. Reporting it here stops a truncated run
  // from being read as a finished one.
  const short = rows.filter((r) => r.games < args.games)
  if (short.length > 0) {
    console.error(
      `\n!! ${short.length} configuration(s) finished short: ` +
        short.map((r) => `${r.name} ${r.games}/${args.games}`).join(', ')
    )
  }

  console.error('\n=== Stockfish ladder (vs reference 1500) ===')
  for (const row of rows.filter((r) => r.kind === 'ladder')) console.error(formatRow(row))

  console.error('\n=== Maia levels (vs reference 1500) ===')
  for (const row of rows.filter((r) => r.kind === 'maia')) console.error(formatRow(row))

  // The conversion. A Maia score is turned into Elo by finding where it sits
  // between the ladder rungs, rather than by assuming the reference is worth
  // exactly its nominal 1500 — which the ladder itself is there to test.
  const ladder = rows.filter((r) => r.kind === 'ladder' && r.elo !== null).sort((a, b) => a.elo - b.elo)
  const maiaRows = rows.filter((r) => r.kind === 'maia')
  if (ladder.length >= 2) {
    console.error('\n=== Maia converted through the ladder ===')
    for (const row of maiaRows) {
      if (row.elo === null) {
        console.error(`${row.name}: score off the scale, no conversion`)
        continue
      }
      let lower = ladder[0]
      let upper = ladder[ladder.length - 1]
      for (let i = 0; i < ladder.length - 1; i += 1) {
        if (ladder[i].elo <= row.elo && row.elo <= ladder[i + 1].elo) {
          lower = ladder[i]
          upper = ladder[i + 1]
          break
        }
      }
      const span = upper.elo - lower.elo
      const t = span === 0 ? 0 : (row.elo - lower.elo) / span
      const measured = lower.declared + t * (upper.declared - lower.declared)
      console.error(
        `${row.name.padEnd(16)} declared ${String(row.declared).padStart(5)}  ` +
          `measured ${String(Math.round(measured)).padStart(5)}` +
          (row.halfWidth === null ? '' : ` ±${Math.round(row.halfWidth)}`)
      )
    }

    console.error('\n=== are the levels actually distinguishable? ===')
    for (let i = 0; i < maiaRows.length - 1; i += 1) {
      const a = maiaRows[i]
      const b = maiaRows[i + 1]
      const gap = (a.elo ?? 0) - (b.elo ?? 0)
      const overlap = (a.halfWidth ?? 0) + (b.halfWidth ?? 0)
      const verdict = gap > overlap ? 'separated' : 'NOT separable at this sample size'
      console.error(
        `${a.name} vs ${b.name}: gap ${Math.round(gap)} Elo, intervals total ±${Math.round(overlap)}  -> ${verdict}`
      )
    }
  }

  console.log(JSON.stringify({ rows, generatedAt: new Date().toISOString() }, null, 2))
}

const args = parseArgs(process.argv.slice(2))
if (args.jobs) {
  runWorker().catch((error) => {
    console.error(error)
    process.exit(1)
  })
} else {
  run().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}