/**
 * The laptop half of the news desk.
 *
 * The live site cannot reach the administrator's Chrome, the feeds the laptop's VPN can
 * reach, or the laptop's network. The browser, its DeepSeek login and the service key live
 * on the laptop, while the site lives on Arvan. This bridge is the one thing that spans
 * the two. It listens on loopback only, accepts requests from the live admin page, drives
 * the debug Chrome for rewrites, and runs one news-backfill batch for scraping. The server
 * never gets a browser and never gets the service key.
 *
 * `POST /backfill` takes `{ fideStartPage }` and returns the same outcome as the hosted
 * route; it requires the bridge token even from a browser, because it writes rows.
 *
 * Run with: npm run deepseek:bridge
 */

import { timingSafeEqual, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import path from 'node:path'

const DEFAULT_PORT = 9223
const DEFAULT_SITE = 'https://chillichess.ir'
const TOKEN_FILE = path.resolve('.deepseek-bridge-token')
const MAX_BODY_BYTES = 64 * 1024

function loadEnvFile(file: string): void {
  if (!existsSync(file)) return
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

function readToken(): string {
  const configured = process.env.DEEPSEEK_BRIDGE_TOKEN?.trim()
  if (configured) return configured

  if (existsSync(TOKEN_FILE)) {
    const stored = readFileSync(TOKEN_FILE, 'utf8').trim()
    if (stored) return stored
  }

  const token = randomBytes(32).toString('hex')
  writeFileSync(TOKEN_FILE, `${token}\n`, { mode: 0o600 })
  chmodSync(TOKEN_FILE, 0o600)
  return token
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

function applyCors(req: IncomingMessage, res: ServerResponse, allowed: Set<string>): boolean {
  const origin = req.headers.origin
  if (!origin) return true
  if (!allowed.has(origin)) return false

  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Vary', 'Origin')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'content-type,x-deepseek-token')
  res.setHeader('Access-Control-Allow-Private-Network', 'true')
  res.setHeader('Access-Control-Max-Age', '600')
  return true
}

function tokenMatches(req: IncomingMessage, token: string): boolean {
  const raw = req.headers['x-deepseek-token']
  const supplied = Array.isArray(raw) ? raw[0] : raw
  if (!supplied) return false
  const expected = Buffer.from(token)
  const actual = Buffer.from(supplied)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY_BYTES) throw new Error('request body is too large')
    chunks.push(buffer)
  }
  if (size === 0) return {}
  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('request body must be a JSON object')
  }
  return parsed as Record<string, unknown>
}

function keysFrom(body: Record<string, unknown>): string[] {
  if (!Array.isArray(body.keys)) return []
  return body.keys
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .map((entry) => entry.trim())
}

async function main(): Promise<void> {
  loadEnvFile(path.resolve('.env.local.hosted'))
  loadEnvFile(path.resolve('.env.production'))

  const databaseUrl = process.env.SUPABASE_URL?.trim() ?? ''
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? ''
  if (!databaseUrl || !serviceRoleKey) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are missing; put the hosted values in .env.local.hosted',
    )
  }
  if (/127\.0\.0\.1|localhost/.test(databaseUrl) && process.env.DEEPSEEK_BRIDGE_ALLOW_LOCAL !== '1') {
    throw new Error(
      'refusing to rewrite into the local database; set DEEPSEEK_BRIDGE_ALLOW_LOCAL=1 only for a test',
    )
  }

  process.env.DEEPSEEK_BROWSER = '1'

  const port = Number(process.env.DEEPSEEK_BRIDGE_PORT ?? DEFAULT_PORT)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('DEEPSEEK_BRIDGE_PORT is not a valid port')
  }

  const token = readToken()
  const site = process.env.DEEPSEEK_BRIDGE_SITE?.trim() || DEFAULT_SITE
  const allowed = new Set(
    (
      process.env.DEEPSEEK_BRIDGE_ORIGINS ??
      `${site},https://www.chillichess.ir,http://localhost:3001,http://127.0.0.1:3001`
    )
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  )

  // Imported after the environment is in place: the news store is created at module load,
  // and importing it first would bind it to whatever `.env.local` happened to say.
  const { getDeepSeekStatus, launchDeepSeekChrome } = await import(
    '../src/lib/news/deepseek/cdp'
  )
  const {
    RewriteJobBusyError,
    getActiveRewriteJob,
    getRewriteJob,
    startRewriteJob,
    undoNewsRewrite,
  } = await import('../src/lib/news/deepseek/job')
  const { backfillNewsBatch } = await import('../src/lib/news/backfill-batch')

  const server = createServer(async (req, res) => {
    try {
      if (!applyCors(req, res, allowed)) {
        if (req.method === 'OPTIONS') {
          res.writeHead(403).end()
          return
        }
        json(res, 403, { error: { code: 'ORIGIN_NOT_ALLOWED', message: 'origin not allowed' } })
        return
      }

      if (req.method === 'OPTIONS') {
        res.writeHead(204).end()
        return
      }

      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`)

      if (url.pathname === '/health' && req.method === 'GET') {
        json(res, 200, { ok: true, service: 'chillichess-deepseek-bridge', version: 1 })
        return
      }

      // The admin page is allowed to drive the bridge without a token: it has to be
      // able to open the debug browser on the first click, before the administrator
      // has ever seen a token. The CORS origin check above is the gate for browsers;
      // the token still guards curl and other non-browser clients (no Origin header).
      if (!req.headers.origin && !tokenMatches(req, token)) {
        json(res, 401, { error: { code: 'UNAUTHORISED', message: 'bridge token is missing or wrong' } })
        return
      }

      if (url.pathname === '/status' && req.method === 'GET') {
        json(res, 200, await getDeepSeekStatus())
        return
      }

      if (url.pathname === '/launch' && req.method === 'POST') {
        json(res, 200, await launchDeepSeekChrome())
        return
      }

      if (url.pathname === '/backfill' && req.method === 'POST') {
        // Unlike the rewrite controls, this one can write articles. Require the token
        // even when the request comes from a browser, so a form on another local page
        // cannot start a scrape with no header and no preflight.
        if (!tokenMatches(req, token)) {
          json(res, 401, {
            error: { code: 'UNAUTHORISED', message: 'bridge token is missing or wrong' },
          })
          return
        }
        const body = await readJson(req)
        const rawPage = body.fideStartPage
        const outcome = await backfillNewsBatch({
          fideStartPage: typeof rawPage === 'number' ? rawPage : undefined,
        })
        console.log(
          `[deepseek-bridge] backfill to page ${outcome.nextFidePage}: +${outcome.stored} stored, ${outcome.remaining} remaining`,
        )
        json(res, 200, outcome)
        return
      }

      if (url.pathname === '/rewrite' && req.method === 'POST') {
        const keys = keysFrom(await readJson(req))
        if (keys.length === 0) {
          json(res, 400, {
            error: { code: 'BAD_REQUEST', message: 'هیچ خبری برای بازنویسی انتخاب نشده است.' },
          })
          return
        }
        try {
          json(res, 202, { job: startRewriteJob(keys) })
        } catch (error) {
          if (error instanceof RewriteJobBusyError) {
            json(res, 409, {
              error: {
                code: 'REWRITE_JOB_BUSY',
                message: 'یک کار بازنویسی در حال اجراست؛ تا تمام شدن آن صبر کنید.',
              },
              job: error.job,
            })
            return
          }
          throw error
        }
        return
      }

      if (url.pathname === '/rewrite/status' && req.method === 'GET') {
        const jobId = url.searchParams.get('jobId')?.trim()
        const job = jobId ? getRewriteJob(jobId) : getActiveRewriteJob()
        if (jobId && !job) {
          json(res, 404, {
            error: { code: 'REWRITE_JOB_NOT_FOUND', message: 'کار بازنویسی پیدا نشد.' },
          })
          return
        }
        json(res, 200, { job })
        return
      }

      if (url.pathname === '/undo' && req.method === 'POST') {
        const body = await readJson(req)
        const key = typeof body.key === 'string' ? body.key.trim() : ''
        if (!key) {
          json(res, 400, {
            error: { code: 'BAD_REQUEST', message: 'خبری برای بازگردانی انتخاب نشده است.' },
          })
          return
        }
        const restored = await undoNewsRewrite(key)
        if (!restored) {
          json(res, 404, {
            error: { code: 'NOTHING_TO_UNDO', message: 'نسخهٔ قبلی برای این خبر ذخیره نشده است.' },
          })
          return
        }
        json(res, 200, { restored: true })
        return
      }

      json(res, 404, { error: { code: 'NOT_FOUND', message: 'not found' } })
    } catch (error) {
      console.warn('[deepseek-bridge] request failed', error)
      json(res, 500, {
        error: {
          code: 'BRIDGE_ERROR',
          message: error instanceof Error ? error.message : 'bridge request failed',
        },
      })
    }
  })

  server.listen(port, '127.0.0.1', () => {
    const bridgeUrl = `http://127.0.0.1:${port}`
    const params = new URLSearchParams({ 'deepseek-bridge': bridgeUrl, 'deepseek-token': token })
    console.log(`[deepseek-bridge] listening on ${bridgeUrl}`)
    console.log(`[deepseek-bridge] database: ${databaseUrl}`)
    console.log(`[deepseek-bridge] open this once: ${site}/admin/news#${params.toString()}`)
    console.log('[deepseek-bridge] first time: if Chrome asks for local network access, choose Allow')
    console.log('[deepseek-bridge] keep this terminal open; Ctrl+C stops the bridge')
  })
}

main().catch((error) => {
  console.error('[deepseek-bridge] could not start', error)
  process.exit(1)
})
