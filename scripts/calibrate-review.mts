/**
 * Calibrate the move classification against real games from this site.
 *
 * There is no published ground truth for the labels, so the reference is the
 * site's own deeper search: each stored game is reviewed at depth eight (the free
 * ceiling) and at twelve, and every ply is compared. The agreement rate says how
 * much of a label at depth eight is the label and how much is the shallow search.
 *
 * The Supabase values are read by this script only and never put into the
 * process environment, so the engine's budget counter has no client and nothing
 * is written to the hosted project: this is a local, read-only run.
 *
 *   npx tsx scripts/calibrate-review.mts [count]
 */
import fs from 'node:fs'
import { Chess } from 'chess.js'
import { createClient } from '@supabase/supabase-js'
import { analyseGame } from '../src/lib/chess/anti-cheat/replay'
import {
  buildReview,
  CLASS_LABELS,
  CLASS_ORDER,
} from '../src/lib/chess/anti-cheat/review'
import type { GameForAnalysis } from '../src/lib/chess/anti-cheat/types'

function readEnv(path: string): Record<string, string> {
  const values: Record<string, string> = {}
  if (!fs.existsSync(path)) return values
  for (const line of fs.readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const separator = trimmed.indexOf('=')
    if (separator < 0) continue
    let value = trimmed.slice(separator + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    values[trimmed.slice(0, separator).trim()] = value
  }
  return values
}

const DEPTHS = [8, 12] as const
const SEAT_RATING = 1200
const count = Math.max(1, Number(process.argv[2]) || 4)

function gameFromPgn(pgn: string, index: number): GameForAnalysis | null {
  const chess = new Chess()
  try {
    chess.loadPgn(pgn)
  } catch {
    return null
  }
  const history = chess.history({ verbose: true })
  if (history.length < 16) return null
  return {
    roomId: `calibration-${index}`,
    startFen: new Chess().fen(),
    moves: history.map((move, ply) => ({
      ply: ply + 1,
      san: move.san,
      fromSquare: move.from,
      toSquare: move.to,
      createdAt: new Date(ply * 2000),
      whiteTimeMs: 600_000,
      blackTimeMs: 600_000,
    })),
    whiteKey: 'w',
    blackKey: 'b',
    whiteName: 'سفید',
    blackName: 'سیاه',
    opponentIsBot: false,
    timeControlMs: 600_000,
    incrementMs: 0,
  }
}

async function main() {
  const env = readEnv('.env.local.hosted')
  const url = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('the hosted Supabase values are missing')

  const client = createClient(url, key, { auth: { persistSession: false } })
  const { data, error } = await client
    .from('games')
    .select('room_id,pgn,move_count')
    .neq('status', 'active')
    .gte('move_count', 20)
    .lte('move_count', 60)
    .not('pgn', 'is', null)
    .order('move_count', { ascending: true })
    .limit(count * 3)
  if (error) throw new Error(error.message)

  console.log(`${(data ?? []).length} stored games matched the size window`)
  const games: GameForAnalysis[] = []
  for (const row of data ?? []) {
    if (games.length >= count) break
    const game = gameFromPgn(String(row.pgn ?? ''), games.length)
    if (game) games.push(game)
  }
  console.log(`${games.length} games loaded (read-only, nothing written to the project)`)

  let agree = 0
  let shared = 0
  const totals = new Map<number, Record<string, number>>(DEPTHS.map((depth) => [depth, {}]))

  for (const [index, game] of games.entries()) {
    const byDepth = new Map<number, Map<number, string>>()
    for (const depth of DEPTHS) {
      const analysis = await analyseGame(game, {
        engineDepth: depth,
        minPlies: 8,
        skipOpeningPlies: 6,
      })
      const review = buildReview(
        analysis,
        game.startFen,
        game.moves,
        { white: 'سفید', black: 'سیاه' },
        { whiteRating: SEAT_RATING, blackRating: SEAT_RATING },
      )
      const perPly = new Map<number, string>()
      for (const side of [review.white, review.black]) {
        for (const move of side.moves) {
          perPly.set(move.ply, move.class)
          const tally = totals.get(depth)!
          tally[move.class] = (tally[move.class] ?? 0) + 1
        }
      }
      byDepth.set(depth, perPly)
    }
    const shallow = byDepth.get(DEPTHS[0]) ?? new Map()
    const deep = byDepth.get(DEPTHS[DEPTHS.length - 1]) ?? new Map()
    const plies = [...shallow.keys()].filter((ply) => deep.has(ply))
    const matched = plies.filter((ply) => shallow.get(ply) === deep.get(ply)).length
    agree += matched
    shared += plies.length
    console.log(
      `game ${index + 1}: ${game.moves.length} plies, agreement ${matched}/${plies.length}`,
    )
  }

  for (const depth of DEPTHS) {
    const tally = totals.get(depth) ?? {}
    console.log(
      `depth ${depth}: ` +
        CLASS_ORDER.filter((c) => tally[c])
          .map((c) => `${CLASS_LABELS[c]}=${tally[c]}`)
          .join('  '),
    )
  }
  console.log(
    `overall agreement: ${agree}/${shared} (${Math.round((agree / Math.max(1, shared)) * 100)}%)`,
  )
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
