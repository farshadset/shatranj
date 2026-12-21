/**
 * Analyse one game from outside this site with the site's own engine pass and
 * write the result as a JSON payload the `/test-analysis` page can read.
 *
 * Uses the same pipeline the history analysis route runs — `analyseGame` at the
 * review depth, `buildReview` and `buildWireAnalysis` — with the native Stockfish
 * binary on macOS when it is present.
 *
 *   npx tsx scripts/analyze-chesscom-game.mts
 *   npx tsx scripts/analyze-chesscom-game.mts --depth 19 --game-id 190320508082
 */
import fs from 'node:fs'
import { resolve } from 'node:path'

interface Args {
  envFile: string
  depth: number
  gameId: string
  username: string
  playedAt: string
  archive: string
  out: string
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    envFile: '.env.local',
    depth: 16,
    gameId: '190320508082',
    username: 'farshadset',
    playedAt: '2026-12-21',
    archive: '/tmp/cc_2026_12.json',
    out: 'data/analysis-test/chesscom-190320508082.json',
  }
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    const next = argv[index + 1]
    if (flag === '--env' && next) {
      args.envFile = next
      index += 1
    } else if (flag === '--depth' && next) {
      args.depth = Math.max(1, Number(next) || 16)
      index += 1
    } else if (flag === '--game-id' && next) {
      args.gameId = next
      index += 1
    } else if (flag === '--username' && next) {
      args.username = next
      index += 1
    } else if (flag === '--played-at' && next) {
      args.playedAt = next
      index += 1
    } else if (flag === '--archive' && next) {
      args.archive = next
      index += 1
    } else if (flag === '--out' && next) {
      args.out = next
      index += 1
    }
  }
  return args
}

const args = parseArgs(process.argv.slice(2))

if (fs.existsSync(args.envFile)) {
  for (const line of fs.readFileSync(args.envFile, 'utf8').split('\n')) {
    const match = line.match(/^(\w+)=(.*)$/)
    if (match && !process.env[match[1]]) {
      process.env[match[1]] = match[2].replace(/^"|"$/g, '')
    }
  }
}

process.env.ENGINE_DAILY_BUDGET_SECONDS = '36000'
const nativeMac = resolve(process.cwd(), 'engine-native', 'stockfish-macos')
if (fs.existsSync(nativeMac)) {
  process.env.ENGINE_NATIVE = '1'
  process.env.STOCKFISH_NATIVE_PATH = nativeMac
  process.env.STOCKFISH_NATIVE_VARIANT ??= 'sf19-macos'
} else {
  console.warn('[analyze] no native macOS engine; using the WASM engine')
}

const { Chess } = await import('chess.js')
const { parsePgn, loadGame } = await import('../src/lib/history/game-loader')
const { analyseGame } = await import('../src/lib/chess/anti-cheat/replay')
const { buildReview } = await import('../src/lib/chess/anti-cheat/review')
const { buildWireAnalysis } = await import('../src/lib/chess/analysis/review-mapping')
const { engineVariantName } = await import('../src/lib/chess/anti-cheat/engine')

const STANDARD_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

interface ArchiveGame {
  url?: string
  pgn?: string
  time_control?: string
  time_class?: string
  rated?: boolean
  eco?: string
  end_time?: number
  white?: { username?: string; rating?: number; result?: string }
  black?: { username?: string; rating?: number; result?: string }
  tcn?: string
  uuid?: string
}

function loadArchiveGame(): ArchiveGame | null {
  if (!fs.existsSync(args.archive)) return null
  const parsed = JSON.parse(fs.readFileSync(args.archive, 'utf8')) as { games?: ArchiveGame[] }
  return (parsed.games ?? []).find((game) => (game.url ?? '').includes(`/${args.gameId}`)) ?? null
}

const archiveGame = loadArchiveGame()

// Fallback path: when the archive file is unavailable, the site's own loader fetches
// the month from chess.com; re-serialise the moves into a PGN so the rest of the
// script has one shape to read.
let pgn = archiveGame?.pgn ?? ''
if (!pgn) {
  console.warn(`[analyze] archive ${args.archive} missing or without the game; fetching from chess.com`)
  const fetched = await loadGame('chesscom', {
    gameId: args.gameId,
    username: args.username,
    playedAt: args.playedAt,
  })
  const chess = new Chess(fetched.startFen)
  for (const move of fetched.moves) chess.move(move.san)
  chess.setHeader('White', fetched.header.white ?? '')
  chess.setHeader('Black', fetched.header.black ?? '')
  chess.setHeader('WhiteElo', fetched.header.whiteElo === null ? '' : String(fetched.header.whiteElo))
  chess.setHeader('BlackElo', fetched.header.blackElo === null ? '' : String(fetched.header.blackElo))
  chess.setHeader('Result', fetched.header.result ?? '*')
  chess.setHeader('TimeControl', fetched.header.timeControl ?? '')
  chess.setHeader('ECO', fetched.header.eco ?? '')
  chess.setHeader('Date', (fetched.header.date ?? args.playedAt).replace(/-/g, '.'))
  chess.setHeader('Termination', fetched.header.termination ?? '')
  pgn = chess.pgn({ maxWidth: 80, newline: '\n' })
}

const { startFen, moves: parsedMoves } = parsePgn(pgn, 'chess.com')
const header = (name: string): string | null => {
  const value = new RegExp(`\\[${name}\\s+"([^"]*)"\\]`).exec(pgn)?.[1]?.trim()
  return value ? value : null
}

const whiteName = archiveGame?.white?.username ?? header('White') ?? 'White'
const blackName = archiveGame?.black?.username ?? header('Black') ?? 'Black'
const whiteRating = archiveGame?.white?.rating ?? Number(header('WhiteElo')) ?? null
const blackRating = archiveGame?.black?.rating ?? Number(header('BlackElo')) ?? null
const result = header('Result') ?? '0-1'
const winner = result === '1-0' ? 'white' : result === '0-1' ? 'black' : null

const rawControl = archiveGame?.time_control ?? header('TimeControl') ?? ''
const baseSeconds = Number(rawControl.split('+')[0]) || 180
const timeControlMs = (baseSeconds > 90 ? baseSeconds : baseSeconds * 60) * 1000

const replay = new Chess(startFen)
let whiteClockMs = timeControlMs
let blackClockMs = timeControlMs
const storedMoves = parsedMoves.map((move, index) => {
  const replayed = replay.move(move.san)
  if (!replayed) {
    throw new Error(`ply ${index + 1}: ${move.san} is not legal from the replayed position`)
  }
  if (replayed.color === 'w') {
    if (move.whiteTimeMs !== null) whiteClockMs = move.whiteTimeMs
  } else if (move.blackTimeMs !== null) {
    blackClockMs = move.blackTimeMs
  }
  return {
    ply: index + 1,
    san: move.san,
    fromSquare: replayed.from,
    toSquare: replayed.to,
    color: replayed.color === 'w' ? ('white' as const) : ('black' as const),
    createdAt: new Date(`${header('UTCDate') ?? args.playedAt}T${header('UTCTime') ?? '00:00:00'}Z`),
    whiteTimeMs: whiteClockMs,
    blackTimeMs: blackClockMs,
  }
})

console.log(
  `[analyze] ${whiteName} (${whiteRating}) vs ${blackName} (${blackRating}) · ` +
    `${storedMoves.length} plies · ${result} · depth ${args.depth} · engine ${engineVariantName()}`
)

const analysisGame = {
  roomId: `game2:chesscom:${args.gameId}`,
  startFen,
  moves: storedMoves.map(({ createdAt, ...move }) => ({ ...move, createdAt })),
  whiteKey: null,
  blackKey: null,
  whiteName,
  blackName,
  opponentIsBot: false,
  timeControlMs,
  incrementMs: 0,
}

const startedAt = Date.now()
const measured = await analyseGame(analysisGame, {
  skipOpeningPlies: 0,
  minPlies: 1,
  engineDepth: args.depth,
  priority: 'high',
  engineBudgetSeconds: 36000,
})
const elapsedMs = Date.now() - startedAt
console.log(
  `[analyze] engine pass finished in ${(elapsedMs / 1000).toFixed(1)}s · ` +
    `usable=${measured.usable}${measured.skippedReason ? ` · ${measured.skippedReason}` : ''}`
)

const review = buildReview(
  measured,
  startFen,
  storedMoves.map((move) => ({
    san: move.san,
    fromSquare: move.fromSquare,
    toSquare: move.toSquare,
  })),
  { white: whiteName, black: blackName },
  { whiteRating, blackRating }
)

const wire = buildWireAnalysis(
  analysisGame.roomId,
  { status: 'checkmate', winner },
  measured,
  review,
  storedMoves.length,
  {
    white: { name: whiteName, playerId: null, rating: whiteRating, isBot: false, botRating: null },
    black: { name: blackName, playerId: null, rating: blackRating, isBot: false, botRating: null },
  }
)

console.log(
  `[analyze] review available=${wire.available} · reviewed ${wire.reviewedPlies}/${wire.totalPlies} · ` +
    `arc ${wire.arc.length} points`
)
for (const side of [wire.white, wire.black]) {
  console.log(
    `[analyze] ${side.color}: accuracy ${side.accuracy === null ? '—' : side.accuracy.toFixed(1)} · ` +
      `est Elo ${side.estimatedElo ?? '—'} · ` +
      Object.entries(side.counts)
        .filter(([, count]) => count > 0)
        .map(([cls, count]) => `${cls}=${count}`)
        .join(' ')
  )
}
if (!wire.available) {
  console.error(`[analyze] engine produced no usable review: ${wire.unavailableReason}`)
  process.exit(1)
}
const sample = wire.whiteMoves[0] ?? wire.blackMoves[0]
console.log('[analyze] first move sample:', JSON.stringify(sample))

const payload = {
  meta: {
    source: 'chesscom',
    gameId: args.gameId,
    url: archiveGame?.url ?? `https://www.chess.com/game/live/${args.gameId}`,
    analysedAt: new Date().toISOString(),
    elapsedMs,
    engineVariant: engineVariantName(),
    engineDepth: args.depth,
    timeControl: rawControl || `${Math.round(timeControlMs / 1000)}`,
    timeClass: archiveGame?.time_class ?? null,
    rated: archiveGame?.rated ?? null,
    eco: archiveGame?.eco ?? header('ECO'),
    opening: null,
    result,
    termination: header('Termination'),
    white: { name: whiteName, rating: whiteRating },
    black: { name: blackName, rating: blackRating },
    moveCount: storedMoves.length,
    finalFen: replay.fen(),
  },
  game: {
    startFen,
    result,
    moves: storedMoves.map(({ createdAt, ...move }) => {
      void createdAt
      return move
    }),
  },
  analysis: wire,
}

fs.mkdirSync(resolve(args.out, '..'), { recursive: true })
fs.writeFileSync(args.out, JSON.stringify(payload, null, 2))
console.log(`[analyze] wrote ${args.out} (${(fs.statSync(args.out).size / 1024).toFixed(1)} KB)`)
process.exit(0)
