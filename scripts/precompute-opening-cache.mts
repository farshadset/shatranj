/**
 * Warm the shared engine-answer cache with the opening positions the book knows.
 *
 * The first review of a common opening pays the engine for positions thousands of
 * later games will ask about again. This script searches them once, on the machine it
 * is run from (a laptop's CPU is free to the server), and writes the answers to the
 * shared `engine_answers` table, so the first visitor reads them instead of paying.
 *
 * It writes what the review would have written: same engine variant, same answer
 * version, same depth key. `--depth 12` also serves depth eight, because a deeper
 * answer is served for a shallower request.
 *
 *   npx tsx scripts/precompute-opening-cache.mts --limit 200 --depth 12
 *   npx tsx scripts/precompute-opening-cache.mts --env .env.local --limit 20 --depth 8
 *
 * The engine's own seconds are charged to whatever project the env file points at,
 * so a hosted run adds its search time to that day's engine_budget. Keep the limit
 * modest; this is a warm-up, not a full analysis of every opening.
 */
import fs from 'node:fs'

function loadEnv(path: string): void {
  if (!fs.existsSync(path)) throw new Error(`env file not found: ${path}`)
  for (const line of fs.readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const separator = trimmed.indexOf('=')
    if (separator < 0) continue
    const key = trimmed.slice(0, separator).trim()
    let value = trimmed.slice(separator + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (!(key in process.env)) process.env[key] = value
  }
}

function numericArg(name: string, fallback: number): number {
  const index = process.argv.indexOf(`--${name}`)
  if (index < 0) return fallback
  const value = Number(process.argv[index + 1])
  return Number.isFinite(value) && value > 0 ? Math.round(value) : fallback
}

function textArg(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`)
  return index < 0 ? fallback : (process.argv[index + 1] ?? fallback)
}

loadEnv(textArg('env', '.env.local.hosted'))
// This run is bounded by the limit below, not by the site's day: the guard exists so
// a production request can never run away, and here the budget counter is the cost.
process.env.ENGINE_DAILY_BUDGET_SECONDS ??= '1000000'
process.env.ENGINE_FREE_DAILY_BUDGET_SECONDS ??= '1000000'

const limit = numericArg('limit', 200)
const depth = numericArg('depth', 12)

const { Chess } = await import('chess.js')
const { default: OPENING_BOOK_SOURCE } = await import(
  '../src/lib/chess/anti-cheat/opening-book-data'
)
const { analysePositions, ENGINE_VARIANT_NAME } = await import(
  '../src/lib/chess/anti-cheat/engine'
)
const { ANSWER_VERSION, writeCachedAnswer } = await import(
  '../src/lib/chess/analysis/engine-answer-store'
)
type EngineResult = Awaited<ReturnType<typeof analysePositions>>[number]
type EngineAnswer = Parameters<typeof writeCachedAnswer>[1]

function storedAnswer(fen: string, answer: EngineResult): EngineAnswer {
  const sanOf = (uci: string): string => {
    try {
      return new Chess(fen).move(uci)?.san ?? uci
    } catch {
      return uci
    }
  }
  return {
    san: sanOf(answer.uci),
    uci: answer.uci,
    cp: answer.cp,
    topMoves: answer.topMoves.map((entry) => ({
      san: sanOf(entry.uci),
      uci: entry.uci,
      cp: entry.cp,
    })),
  }
}

const positions: string[] = []
const seen = new Set<string>()
for (const line of OPENING_BOOK_SOURCE.split('\n')) {
  const separator = line.indexOf('|')
  if (separator < 0) continue
  const fen = `${line.slice(0, separator)} 0 1`
  if (seen.has(fen)) continue
  seen.add(fen)
  positions.push(fen)
  if (positions.length >= limit) break
}

console.info(`searching ${positions.length} opening positions at depth ${depth}`)
let cached = 0
for (const fen of positions) {
  const [answer] = await analysePositions([fen], depth)
  if (!answer) continue
  await writeCachedAnswer(fen, storedAnswer(fen, answer), {
    engineDepth: depth,
    engineVariant: ENGINE_VARIANT_NAME,
    answerVersion: ANSWER_VERSION,
  })
  cached += 1
  if (cached % 10 === 0) console.info(`cached ${cached}/${positions.length}`)
}
console.info(`done: ${cached} positions cached at depth ${depth}`)
