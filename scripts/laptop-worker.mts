/**
 * The laptop worker: does the anti-cheat audit while the manager's machine is on.
 *
 * The switch is the one in the admin panel (`/admin/anti-cheat` -> ماشین مدیر).
 * While it is on and the connection is good, this script takes one game at a
 * time from the same weighted sample the server would use, analyses it locally
 * with the native engine, and records the result with attribution. It never
 * opens a port: all of its work is outbound to the database, so a laptop on a
 * home connection is not part of the site's attack surface.
 *
 * The connection check runs before every claim. A weak, unstable or dead link
 * means no work - the panel shows the last heartbeat and its quality, and the
 * server's 02:00 pass stays the safety net.
 *
 *   npx tsx scripts/laptop-worker.mts --once
 *   npx tsx scripts/laptop-worker.mts
 *   npx tsx scripts/laptop-worker.mts --env .env.local.hosted --depth 12
 */
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { resolve } from 'node:path'

interface Args {
  envFile: string
  depth: number
  runner: string
  once: boolean
  dryRun: boolean
  idleSeconds: number
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    envFile: '.env.local',
    depth: 12,
    runner: `owner-${hostname()}`,
    once: false,
    dryRun: false,
    idleSeconds: 60,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    const next = argv[index + 1]
    if (flag === '--env' && next) {
      args.envFile = next
      index += 1
    } else if (flag === '--depth' && next) {
      args.depth = Math.max(1, Number(next) || 12)
      index += 1
    } else if (flag === '--runner' && next) {
      args.runner = next
      index += 1
    } else if (flag === '--idle' && next) {
      args.idleSeconds = Math.max(10, Number(next) || 60)
      index += 1
    } else if (flag === '--once') {
      args.once = true
    } else if (flag === '--dry-run') {
      args.dryRun = true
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
} else {
  console.warn(`[worker] env file ${args.envFile} not found; using the current environment`)
}

// Native engine first: the engine name is fixed at import time.
const nativeMac = resolve(process.cwd(), 'engine-native', 'stockfish-macos')
if (fs.existsSync(nativeMac)) {
  process.env.ENGINE_NATIVE = '1'
  process.env.STOCKFISH_NATIVE_PATH = nativeMac
  process.env.STOCKFISH_NATIVE_VARIANT ??= 'sf19-macos'
}

const { networkQuality } = await import('../src/lib/chess/anti-cheat/network-quality')
const { readLaptopWorkerState, heartbeatLaptopWorker } = await import(
  '../src/lib/chess/anti-cheat/laptop-worker'
)
const { planLaptopAudit, recordAuditGame } = await import('../src/lib/chess/anti-cheat/audit')
const { analyseRoom } = await import('../src/lib/chess/anti-cheat/worker')
const { claimLaptopJob, runBotStarJob } = await import('../src/lib/chess/anti-cheat/laptop-jobs')
const { engineVariantName } = await import('../src/lib/chess/anti-cheat/engine')

const supabaseUrl = (process.env.SUPABASE_URL ?? '').replace(/\/+$/, '')
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
if (!supabaseUrl || !serviceKey) {
  console.error('[worker] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are missing')
  process.exit(1)
}

/**
 * Three round trips to the database's REST endpoint, timed.
 *
 * Small and honest: this measures the path the worker actually uses (the
 * manager's uplink to Supabase) rather than a generic internet speed test, and
 * a failure is kept as a null sample instead of being hidden.
 */
async function measureNetwork(): Promise<Awaited<ReturnType<typeof networkQuality>>> {
  const samples: Array<number | null> = []
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const started = Date.now()
    try {
      const response = await fetch(`${supabaseUrl}/rest/v1/`, {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
        signal: AbortSignal.timeout(8_000),
      })
      samples.push(response.ok ? Date.now() - started : null)
    } catch {
      samples.push(null)
    }
  }
  return networkQuality(samples)
}

function engineSha256(): string | null {
  const path = process.env.STOCKFISH_NATIVE_PATH
  if (!path || !fs.existsSync(path)) return null
  return createHash('sha256').update(fs.readFileSync(path)).digest('hex')
}

const engineSha = engineSha256()
let stopping = false
process.on('SIGINT', () => {
  stopping = true
  console.log('\n[worker] stopping after this game…')
})

async function cycle(): Promise<boolean> {
  const quality = await measureNetwork()
  console.log(
    `[worker] network ${quality.state}` +
      (quality.medianMs !== null ? ` · ${quality.medianMs}ms · نوسان ${quality.jitterMs}ms` : ''),
  )
  const state = await heartbeatLaptopWorker({ runner: args.runner, quality })
  if (args.dryRun) return false
  if (!state.enabled) {
    console.log('[worker] the switch is off in the panel')
    return false
  }
  if (quality.state !== 'good') {
    console.log('[worker] connection is not good enough; not taking work')
    return false
  }

  // A star review first: a player is waiting on that one, while the audit is
  // background work.
  const job = await claimLaptopJob(args.runner)
  if (job) {
    console.log(`[worker] star job ${job.roomId}`)
    const award = await runBotStarJob(job, 'laptop')
    console.log(
      `[worker] star job ${job.roomId} ${award ? `done: ${award.stars} stars, accuracy ${Math.round(award.accuracy)}` : 'no award'}`,
    )
    return true
  }

  const plan = await planLaptopAudit(new Date(), 1)
  if (plan.rooms.length === 0) {
    console.log(`[worker] nothing to do (${plan.reason})`)
    return false
  }

  const roomId = plan.rooms[0]
  const started = Date.now()
  try {
    const outcome = await analyseRoom(roomId, { engineDepth: args.depth })
    await recordAuditGame({
      roomId,
      auditDay: plan.auditDay,
      source: 'laptop',
      runner: args.runner,
      engineVariant: engineVariantName(),
      engineSha256: engineSha,
      engineDepth: args.depth,
    })
    console.log(
      `[worker] ${roomId} analysed=${outcome.analysed} warned=${outcome.warned.length} ` +
        `in ${((Date.now() - started) / 1000).toFixed(1)}s`,
    )
    return true
  } catch (error) {
    console.warn(`[worker] ${roomId} failed:`, error instanceof Error ? error.message : error)
    return false
  }
}

if (args.once) {
  await cycle()
  process.exit(0)
}

while (!stopping) {
  let didWork = false
  try {
    didWork = await cycle()
  } catch (error) {
    console.warn('[worker] cycle failed:', error instanceof Error ? error.message : error)
  }
  if (!didWork) await new Promise((resolvePromise) => setTimeout(resolvePromise, args.idleSeconds * 1000))
}
process.exit(0)
