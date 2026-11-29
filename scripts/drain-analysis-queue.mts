/**
 * Drain the anti-cheat analysis queue from this machine.
 *
 * The server cron works the queue in batches of four; the laptop has spare CPU and a
 * Stockfish build in `node_modules`, so the same rows can be cleared here while the
 * server stays on the cheap batch. `claimQueuedAnalyses` locks the rows it hands out,
 * so this and the cron can run at the same time without analysing a game twice.
 *
 *   npx tsx scripts/drain-analysis-queue.mts
 *   npx tsx scripts/drain-analysis-queue.mts --env .env.local.hosted
 *   npx tsx scripts/drain-analysis-queue.mts --once --batch 8
 *   npx tsx scripts/drain-analysis-queue.mts --watch --interval 60
 */
import fs from 'node:fs'

interface Options {
  env: string
  batch: number
  once: boolean
  watch: boolean
  interval: number
  max: number
}

function parseOptions(): Options {
  const options: Options = {
    env: '.env.local',
    batch: 4,
    once: false,
    watch: false,
    interval: 60,
    max: 0,
  }
  const args = process.argv.slice(2)
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    const next = () => {
      const value = args[index + 1]
      if (!value || value.startsWith('--')) {
        throw new Error(`${arg} needs a value`)
      }
      index += 1
      return value
    }
    if (arg === '--env') options.env = next()
    else if (arg === '--batch') options.batch = positive(next(), '--batch')
    else if (arg === '--interval') options.interval = positive(next(), '--interval')
    else if (arg === '--max') options.max = positive(next(), '--max')
    else if (arg === '--once') options.once = true
    else if (arg === '--watch') options.watch = true
    else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: npx tsx scripts/drain-analysis-queue.mts [options]',
          '',
          '  --env <file>       environment file (default .env.local)',
          '  --batch <n>        rows claimed per batch (default 4)',
          '  --once             drain one batch and exit',
          '  --watch            keep polling after the queue empties',
          '  --interval <s>     seconds between polls in --watch (default 60)',
          '  --max <n>          stop after n rows in this run (default unlimited)',
        ].join('\n')
      )
      process.exit(0)
    } else {
      throw new Error(`unknown option: ${arg}`)
    }
  }
  if (options.once && options.watch) {
    throw new Error('--once and --watch cannot be combined')
  }
  return options
}

function positive(value: string, flag: string): number {
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${flag} must be a positive integer`)
  }
  return parsed
}

/**
 * tsx does not read `.env.local` the way `next dev` does, and the persistence layer
 * opens its client from those keys. Existing environment variables win, so a shell
 * export can override the file.
 */
function loadEnv(file: string): void {
  if (!fs.existsSync(file)) {
    throw new Error(`environment file not found: ${file}`)
  }
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^(\w+)=(.*)$/)
    if (match && !process.env[match[1]]) {
      process.env[match[1]] = match[2].replace(/^"|"$/g, '')
    }
  }
}

function targetHost(): string {
  const url = process.env.SUPABASE_URL?.trim()
  if (!url) throw new Error('SUPABASE_URL is not set; check the environment file')
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function main(): Promise<void> {
  const options = parseOptions()
  loadEnv(options.env)

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set; the queue is service-role only')
  }

  // Loaded after the environment: the store opens its client from those keys and the
  // engine resolves its Stockfish paths when the first game is analysed.
  const { drainAnalysisQueue } = await import('../src/lib/chess/anti-cheat/worker')

  console.log(
    `[drain] target ${targetHost()} · batch ${options.batch}` +
      (options.once ? ' · once' : options.watch ? ` · watching every ${options.interval}s` : ' · until empty')
  )

  let stopped = false
  const stop = () => {
    stopped = true
    console.log('\n[drain] stopping after the current game')
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)

  let total = 0
  for (;;) {
    const outcomes = await drainAnalysisQueue(options.batch)
    if (outcomes.length > 0) {
      total += outcomes.length
      for (const outcome of outcomes) {
        const result = outcome.analysed
          ? outcome.warned.length > 0
            ? `warned ${outcome.warned.join(', ')}`
            : 'clean'
          : outcome.reason ?? 'skipped'
        console.log(`[drain] ${outcome.roomId} — ${result}`)
      }
    }

    if (stopped || options.once) break
    if (options.max > 0 && total >= options.max) {
      console.log(`[drain] reached --max ${options.max}`)
      break
    }
    if (outcomes.length < options.batch) {
      if (!options.watch) break
      console.log(`[drain] queue empty after ${total}; next poll in ${options.interval}s`)
      await sleep(options.interval * 1000)
      continue
    }
  }

  console.log(`[drain] done — ${total} game${total === 1 ? '' : 's'} claimed`)
}

main().catch((error: unknown) => {
  console.error('[drain] failed:', error instanceof Error ? error.message : error)
  process.exit(1)
})
