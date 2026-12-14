/**
 * The owner's laptop side of the anti-cheat audit.
 *
 * Reads the same weighted sample the server would, analyses it locally with the
 * native engine (the M5 runs a full Stockfish 19 build), and records each game
 * with attribution: runner, engine variant, binary hash, depth and time. The
 * server's 02:00 pass sees those rows and stays out of the way when the minimum
 * is covered.
 *
 *   npx tsx scripts/audit-games.mts --dry-run
 *   npx tsx scripts/audit-games.mts --env .env.local.hosted --yes
 *   npx tsx scripts/audit-games.mts --limit 10 --depth 16 --yes
 *
 * Writes to whichever database the env file points at, so it is dry-run unless
 * `--yes` is passed.
 */
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { resolve } from 'node:path'

interface Args {
  envFile: string
  limit?: number
  depth: number
  runner: string
  dryRun: boolean
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    envFile: '.env.local',
    depth: 12,
    runner: `owner-${hostname()}`,
    dryRun: true,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    const next = argv[index + 1]
    if (flag === '--env' && next) {
      args.envFile = next
      index += 1
    } else if (flag === '--limit' && next) {
      args.limit = Math.max(1, Number(next) || 1)
      index += 1
    } else if (flag === '--depth' && next) {
      args.depth = Math.max(1, Number(next) || 12)
      index += 1
    } else if (flag === '--runner' && next) {
      args.runner = next
      index += 1
    } else if (flag === '--yes') {
      args.dryRun = false
    } else if (flag === '--dry-run') {
      args.dryRun = true
    }
  }
  return args
}

const args = parseArgs(process.argv.slice(2))

// tsx does not read `.env.local` the way `next dev` does, so the file is loaded
// by hand before any module that opens a client is imported.
if (fs.existsSync(args.envFile)) {
  for (const line of fs.readFileSync(args.envFile, 'utf8').split('\n')) {
    const match = line.match(/^(\w+)=(.*)$/)
    if (match && !process.env[match[1]]) {
      process.env[match[1]] = match[2].replace(/^"|"$/g, '')
    }
  }
} else {
  console.warn(`[audit] env file ${args.envFile} not found; using the current environment`)
}

// The native engine has to be chosen before the engine module is loaded: the
// variant it answers under is fixed at import time. The macOS build lives in
// engine-native/ (gitignored) beside the Linux one the server image uses.
const nativeMac = resolve(process.cwd(), 'engine-native', 'stockfish-macos')
if (fs.existsSync(nativeMac)) {
  process.env.ENGINE_NATIVE = '1'
  process.env.STOCKFISH_NATIVE_PATH = nativeMac
  process.env.STOCKFISH_NATIVE_VARIANT ??= 'sf19-macos'
} else {
  console.warn('[audit] no native macOS engine at engine-native/stockfish-macos; using the WASM engine')
}

const { planLaptopAudit, recordAuditGame } = await import('../src/lib/chess/anti-cheat/audit')
const { analyseRoom } = await import('../src/lib/chess/anti-cheat/worker')
const { engineVariantName } = await import('../src/lib/chess/anti-cheat/engine')

function engineSha256(): string | null {
  const path = process.env.STOCKFISH_NATIVE_PATH
  if (!path || !fs.existsSync(path)) return null
  return createHash('sha256').update(fs.readFileSync(path)).digest('hex')
}

const plan = await planLaptopAudit(new Date(), args.limit)
console.log(
  `[audit] day ${plan.auditDay} · ${plan.reason} · variant ${engineVariantName()} · depth ${args.depth}`,
)
for (const roomId of plan.rooms) console.log(`  ${roomId}`)

if (args.dryRun) {
  console.log('[audit] dry run; pass --yes to analyse and record these games')
  process.exit(0)
}

const sha = engineSha256()
let done = 0
for (const roomId of plan.rooms) {
  const started = Date.now()
  try {
    const outcome = await analyseRoom(roomId, { engineDepth: args.depth })
    await recordAuditGame({
      roomId,
      auditDay: plan.auditDay,
      source: 'laptop',
      runner: args.runner,
      engineVariant: engineVariantName(),
      engineSha256: sha,
      engineDepth: args.depth,
    })
    done += 1
    console.log(
      `[audit] ${roomId} analysed=${outcome.analysed} warned=${outcome.warned.length} ` +
        `in ${((Date.now() - started) / 1000).toFixed(1)}s`,
    )
  } catch (error) {
    console.warn(`[audit] ${roomId} failed:`, error instanceof Error ? error.message : error)
  }
}
console.log(`[audit] ${done}/${plan.rooms.length} games analysed and recorded`)
process.exit(0)
