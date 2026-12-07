/**
 * Rewrites the whole news archive through the laptop bridge, batch by batch.
 *
 * The bridge caps one job at a hundred articles, and a job lives in the bridge's
 * process, so "rewrite everything" is a walk: ask the database for the newest articles
 * that have no rewrite yet, hand them to the bridge, wait, repeat. Articles that fail
 * are remembered here and not asked for again in this run - they stay unrewritten in
 * the database, so the next run retries them, but this one does not loop on them.
 *
 * A job that stops because DeepSeek blocked or logged out ends the walk: that will not
 * fix itself on the next batch.
 *
 * Run it with the bridge already up:  npm run news:rewrite:all
 * Progress goes to stdout; run it under nohup for a long walk.
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

function loadEnvFile(file: string): void {
  if (!existsSync(file)) return
  for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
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

loadEnvFile(path.resolve('.env.local.hosted'))
loadEnvFile(path.resolve('.env.production'))

const BRIDGE = process.env.DEEPSEEK_BRIDGE_URL?.trim() || 'http://127.0.0.1:9223'
const TOKEN =
  process.env.DEEPSEEK_BRIDGE_TOKEN?.trim() ||
  readFileSync(path.resolve('.deepseek-bridge-token'), 'utf8').trim()
const BATCH = 100
const POLL_MS = 15_000

interface JobResult {
  key: string
  title: string
  ok: boolean
  error?: string
}

interface Job {
  id: string
  status: 'running' | 'done' | 'error'
  total: number
  done: number
  failed: number
  step: string
  results: JobResult[]
  error: string | null
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function log(message: string): void {
  console.log(`[${new Date().toISOString()}] ${message}`)
}

function database(): { url: string; headers: Record<string, string> } {
  const url = process.env.SUPABASE_URL?.trim() ?? ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? ''
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are missing.')
  return { url, headers: { apikey: key, Authorization: `Bearer ${key}` } }
}

async function nextKeys(attempted: Set<string>): Promise<string[]> {
  const { url, headers } = database()
  const limit = Math.min(BATCH + attempted.size, 1000)
  const rows = (await (
    await fetch(
      `${url}/rest/v1/news_articles?select=key&rewritten_at=is.null&order=published_at.desc.nullslast&limit=${limit}`,
      { headers },
    )
  ).json()) as Array<{ key: string }>
  return rows.map((row) => row.key).filter((key) => !attempted.has(key)).slice(0, BATCH)
}

async function startJob(keys: string[]): Promise<Job> {
  const response = await fetch(`${BRIDGE}/rewrite`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-DeepSeek-Token': TOKEN },
    body: JSON.stringify({ keys }),
  })
  const payload = (await response.json().catch(() => null)) as
    | { job?: Job; error?: { message?: string } }
    | null
  if (!response.ok || !payload?.job) {
    throw new Error(payload?.error?.message ?? `bridge answered ${response.status}`)
  }
  return payload.job
}

async function jobStatus(id: string): Promise<Job | null> {
  const response = await fetch(`${BRIDGE}/rewrite/status?jobId=${id}`, {
    headers: { 'X-DeepSeek-Token': TOKEN },
  })
  if (!response.ok) throw new Error(`bridge status answered ${response.status}`)
  return ((await response.json()) as { job: Job | null }).job
}

async function main(): Promise<void> {
  const attempted = new Set<string>()
  let rounds = 0
  let rewritten = 0
  let failed = 0

  for (;;) {
    const keys = await nextKeys(attempted)
    if (keys.length === 0) break

    rounds += 1
    log(`round ${rounds}: ${keys.length} articles`)
    const job = await startJob(keys)

    let current = job
    while (current && current.status === 'running') {
      await sleep(POLL_MS)
      current = await jobStatus(job.id)
    }
    if (!current) throw new Error(`job ${job.id} disappeared`)

    for (const result of current.results) {
      if (result.ok) {
        rewritten += 1
      } else {
        failed += 1
        attempted.add(result.key)
        log(`  failed: ${result.key} - ${result.error ?? 'unknown'}`)
      }
    }
    log(
      `round ${rounds} finished (${current.status}): ${current.done}/${current.total}, ` +
        `${current.failed} failed. Total rewritten ${rewritten}, failed ${failed}.`,
    )

    if (current.status === 'error') {
      log(`stopping: ${current.error ?? 'the job stopped'}`)
      break
    }
    await sleep(5_000)
  }

  log(`done. rewritten ${rewritten}, failed ${failed}.`)
}

main().catch((error) => {
  log(`[news:rewrite:all] failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
