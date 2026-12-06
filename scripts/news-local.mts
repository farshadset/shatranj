/**
 * The laptop's news scrape, writing drafts to the hosted database.
 *
 * The live server can reach ChessBase but not the Guardian. The laptop, with the VPN on,
 * can reach both. This runs the same batch the desk uses and keeps the service key on the
 * laptop instead of shipping it to Arvan. Nothing is published: every row goes in as a
 * draft, and the desk decides what readers see.
 *
 * The desk can also ask the bridge (`npm run deepseek:bridge`) to run these batches, so a
 * scrape started from `/admin/news` stays on the laptop. This CLI is for when the bridge
 * is not running, for a fresh terminal, or for a future local scheduler. The bridge also
 * drives DeepSeek Chrome for rewrites; together, scraping, rewriting and publishing are
 * all driven from the laptop.
 *
 * Run with: npm run news:local
 *
 * The hosted values come from `.env.local.hosted` by default. A local database is refused
 * unless `NEWS_LOCAL_ALLOW_LOCAL=1` is set for a test; `NEWS_LOCAL_ENV` can point at
 * another env file for that test.
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const DEFAULT_ENV_FILE = '.env.local.hosted'
const RATE_LIMIT_WAIT_MS = 75_000
const MAX_RATE_LIMIT_WAITS = 4

function loadEnvFile(file: string): void {
  const text = readFileSync(file, 'utf8')
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const separator = line.indexOf('=')
    if (separator <= 0) continue
    const key = line.slice(0, separator).trim()
    if (!key || process.env[key] !== undefined) continue
    let value = line.slice(separator + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    process.env[key] = value
  }
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

function isLoopback(hostname: string): boolean {
  return ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(hostname)
}

function sourceLine(
  sources: Array<{ label: string; items: number; error: string | null }>,
): string {
  return sources
    .map((source) =>
      source.error
        ? `${source.label}: ${source.error}`
        : `${source.label}: ${source.items}`,
    )
    .join(' | ')
}

async function main(): Promise<void> {
  const envFile = process.env.NEWS_LOCAL_ENV?.trim() || DEFAULT_ENV_FILE
  const envPath = path.resolve(envFile)
  if (!existsSync(envPath)) {
    throw new Error(
      `${envFile} not found; copy the hosted values there or set NEWS_LOCAL_ENV`,
    )
  }
  loadEnvFile(envPath)

  const supabaseUrl = process.env.SUPABASE_URL?.trim()
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!supabaseUrl || !serviceKey) {
    throw new Error(
      `SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are missing in ${envFile}`,
    )
  }

  let target: URL
  try {
    target = new URL(supabaseUrl)
  } catch {
    throw new Error('SUPABASE_URL is not a valid URL')
  }
  if (isLoopback(target.hostname) && process.env.NEWS_LOCAL_ALLOW_LOCAL !== '1') {
    throw new Error(
      'refusing to scrape into the local database; set NEWS_LOCAL_ALLOW_LOCAL=1 only for a test',
    )
  }
  if (target.protocol !== 'https:' && process.env.NEWS_LOCAL_ALLOW_LOCAL !== '1') {
    throw new Error('refusing to send the service key over a non-HTTPS connection')
  }

  // The store must be the database, not the disk fallback: a file written here would be
  // invisible to the public site.
  process.env.NEWS_STORE = 'supabase'
  process.env.SUPABASE_URL = supabaseUrl
  process.env.SUPABASE_SERVICE_ROLE_KEY = serviceKey

  // Imported after the environment is in place: the store reads these at module load.
  const { backfillNewsBatch } = await import('../src/lib/news/backfill-batch')

  console.log(`[news:local] drafts go to ${target.host} (${envFile})`)
  console.log('[news:local] sources: Chess.com, ChessBase, FIDE, Guardian')
  console.log('[news:local] nothing is published; the desk approves drafts\n')

  let page = 1
  let rounds = 0
  let totalStored = 0
  let totalSkipped = 0
  let rateLimitWaits = 0
  let lastSources: Array<{ label: string; items: number; error: string | null }> = []

  for (;;) {
    const outcome = await backfillNewsBatch({ fideStartPage: page })
    page = outcome.nextFidePage
    totalStored += outcome.stored
    totalSkipped += outcome.skipped
    lastSources = outcome.sources
    rounds += 1

    console.log(
      `[news:local] page ${page}: +${outcome.stored} stored, ${outcome.processed} processed, ${outcome.remaining} remaining${outcome.fideHasMore ? ', more FIDE' : ''}`,
    )
    console.log(`             ${sourceLine(outcome.sources)}`)

    if (outcome.rateLimited) {
      if (rateLimitWaits >= MAX_RATE_LIMIT_WAITS) {
        console.warn(
          '[news:local] translator is still refusing; stopping. The stored rows are safe; run again later.',
        )
        break
      }
      rateLimitWaits += 1
      console.warn(
        `[news:local] translator is refusing; waiting ${RATE_LIMIT_WAIT_MS / 1000}s (${rateLimitWaits}/${MAX_RATE_LIMIT_WAITS})`,
      )
      await sleep(RATE_LIMIT_WAIT_MS)
      continue
    }
    rateLimitWaits = 0

    if (outcome.processed === 0 && outcome.remaining > 0) {
      console.warn(
        '[news:local] the walk made no progress; stopping. Run again to retry the failed source.',
      )
      break
    }
    if (outcome.remaining <= 0 && !outcome.fideHasMore) break
    if (rounds > 200) {
      console.warn('[news:local] stopping after 200 batches; run again to continue.')
      break
    }
  }

  console.log(
    `\n[news:local] done: ${totalStored} new drafts${totalSkipped > 0 ? `, ${totalSkipped} untranslatable skipped` : ''}`,
  )
  if (lastSources.some((source) => source.error)) {
    console.log('[news:local] last source status:')
    for (const source of lastSources) {
      console.log(
        `  ${source.label}: ${source.error ?? `${source.items} items`}`,
      )
    }
  }
}

main().catch((error) => {
  console.error(
    '[news:local] failed:',
    error instanceof Error ? error.message : error,
  )
  process.exit(1)
})
