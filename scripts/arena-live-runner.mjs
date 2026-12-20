#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { chooseScriptedBotMove, scriptedProfileFor } from '../src/lib/chess/scripted-bot.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_BASE = 'http://127.0.0.1:3001'
const DEFAULT_STOCKFISH_LEVELS = [0, 3, 6, 9, 12, 15, 18, 20]

function defaultStockfishPath() {
  return path.join(ROOT, 'engine-native', process.platform === 'darwin' ? 'stockfish-macos' : 'stockfish')
}

function parseStockfishLevels(raw) {
  if (!raw) return [...DEFAULT_STOCKFISH_LEVELS]
  const levels = String(raw)
    .split(',')
    .map((value) => Number(value.trim()))
  if (!levels.length || levels.some((level) => !Number.isInteger(level) || level < 0 || level > 20)) {
    throw new Error('--stockfish-levels must be a comma-separated list of integers from 0 to 20')
  }
  return levels
}

function levelForBot(index, count, levels) {
  if (levels.length === count) return levels[index]
  if (count <= 1) return levels[0]
  const position = Math.round((index * (levels.length - 1)) / (count - 1))
  return levels[position]
}

function stockfishMovetimeFor(skill) {
  return Math.round(100 + (skill / 20) * 600)
}

class StockfishEngine {
  constructor({ binaryPath, skill, movetimeMs, name }) {
    this.binaryPath = binaryPath
    this.skill = skill
    this.movetimeMs = movetimeMs
    this.name = name
    this.child = null
    this.reader = null
    this.listener = null
    this.failure = null
    this.closed = false
  }

  async start() {
    if (!fs.existsSync(this.binaryPath)) {
      throw new Error(`Stockfish binary not found: ${this.binaryPath}`)
    }
    const child = spawn(this.binaryPath, [], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] })
    this.child = child
    this.reader = createInterface({ input: child.stdout })
    this.reader.on('line', (line) => this.listener?.(line))
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString().trim()
      if (text) console.warn(`[stockfish:${this.name}] ${text}`)
    })
    child.on('error', (error) => {
      if (!this.failure) this.failure = error
    })
    child.on('exit', (code, signal) => {
      this.closed = true
      if (!this.failure) {
        this.failure = new Error(`stockfish exited (code ${code ?? 'null'}, signal ${signal ?? 'none'})`)
      }
    })
    child.stdin.on('error', (error) => {
      if (!this.failure) this.failure = error
    })
    await this.waitForLine((line) => line.trim() === 'uciok', ['uci'], 15000)
    await this.waitForLine(
      (line) => line.trim() === 'readyok',
      [
        'setoption name Threads value 1',
        'setoption name Hash value 16',
        `setoption name Skill Level value ${this.skill}`,
        'isready',
      ],
      15000,
    )
  }

  send(command) {
    if (this.failure) throw this.failure
    if (!this.child) throw new Error('Stockfish engine is not started')
    this.child.stdin.write(`${command}
`)
  }

  waitForLine(predicate, commands, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (this.failure) {
        reject(this.failure)
        return
      }
      let settled = false
      const listener = (line) => {
        if (settled || !predicate(line)) return
        settled = true
        clearTimeout(timer)
        if (this.listener === listener) this.listener = null
        resolve(line)
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        if (this.listener === listener) this.listener = null
        reject(new Error(`Stockfish did not answer within ${timeoutMs}ms`))
      }, timeoutMs)
      this.listener = listener
      try {
        for (const command of commands) this.send(command)
      } catch (error) {
        clearTimeout(timer)
        if (this.listener === listener) this.listener = null
        reject(error)
      }
    })
  }

  async chooseMove(fen) {
    if (this.failure) throw this.failure
    const line = await this.waitForLine(
      (entry) => entry.startsWith('bestmove '),
      [`position fen ${fen}`, `go movetime ${this.movetimeMs}`],
      this.movetimeMs + 15000,
    )
    const uci = line.trim().split(/\s+/)[1]
    if (!uci || uci === '(none)') return null
    return uci
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.listener = null
    const child = this.child
    if (!child) return
    try {
      this.reader?.close()
    } catch {}
    try {
      child.kill('SIGTERM')
    } catch {}
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {}
    }, 1000)
    if (typeof timer.unref === 'function') timer.unref()
  }
}

const NUMERIC_OPTIONS = new Set([
  'timeControlMs',
  'incrementMs',
  'minRating',
  'durationSeconds',
  'startDelaySeconds',
  'bots',
  'pollMs',
  'thinkMs',
  'statusIntervalMs',
  'finalizeTimeoutSeconds',
])

const DEFAULTS = {
  create: false,
  arenaId: '',
  title: 'آرنای زندهٔ بولت ۳+۰',
  category: 'bullet',
  timeControlMs: 180000,
  incrementMs: 0,
  minRating: 500,
  durationSeconds: 900,
  startDelaySeconds: 2,
  bots: 8,
  botPrefix: 'ArenaBot',
  botNames: '',
  botPassword: '',
  engine: 'stockfish',
  stockfishPath: '',
  stockfishLevels: '',
  pollMs: 450,
  thinkMs: 0,
  statusIntervalMs: 10000,
  finalizeTimeoutSeconds: 30,
  baseUrl: DEFAULT_BASE,
  logDir: path.join(ROOT, '.arena-logs'),
  runLabel: '',
  serverLog: '/tmp/chillichess-dev.log',
  help: false,
}

function kebabToCamel(value) {
  return value.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
}

function parseArgs(argv) {
  const options = { ...DEFAULTS }
  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index]
    if (!raw.startsWith('--')) {
      throw new Error(`Unexpected argument: ${raw}`)
    }
    const key = kebabToCamel(raw.slice(2))
    if (key === 'create') {
      options.create = true
      continue
    }
    if (key === 'help') {
      options.help = true
      continue
    }
    if (!(key in options)) {
      throw new Error(`Unknown option: ${raw}`)
    }
    const next = argv[index + 1]
    if (next === undefined) {
      throw new Error(`Missing value for ${raw}`)
    }
    index += 1
    if (NUMERIC_OPTIONS.has(key)) {
      const parsed = Number(next)
      if (!Number.isFinite(parsed)) {
        throw new Error(`Invalid number for ${raw}: ${next}`)
      }
      options[key] = parsed
    } else {
      options[key] = next
    }
  }
  return options
}

function usage() {
  return `Usage:
  node --experimental-strip-types --no-warnings scripts/arena-live-runner.mjs --create
  node --experimental-strip-types --no-warnings scripts/arena-live-runner.mjs --arena-id <uuid>

Options:
  --create                    Create a published arena through the admin API
  --arena-id <uuid>           Run against an existing published arena
  --title <text>              Arena title when creating (default: ${DEFAULTS.title})
  --category <bullet|blitz|rapid>
  --time-control-ms <ms>      Default 180000 (3+0)
  --increment-ms <ms>         Default 0
  --min-rating <n>            Default 500
  --duration-seconds <n>      Default 900
  --start-delay-seconds <n>   Default 2
  --bots <n>                  Default 8
  --bot-prefix <text>         Default ArenaBot
  --bot-names <list>          Comma-separated usernames; overrides --bots and --bot-prefix
  --bot-password <text>       Default from ARENA_BOT_PASSWORD or local default
  --engine <stockfish|scripted> Bot move source (default: stockfish)
  --stockfish-path <file>     Stockfish binary (default: engine-native/stockfish-macos)
  --stockfish-levels <list>   Comma-separated Skill Levels (default: 0,3,6,9,12,15,18,20)
  --poll-ms <ms>              Default 450
  --think-ms <ms>             Override bot think delay; 0 uses scripted profile/engine timing
  --status-interval-ms <ms>   Default 10000
  --finalize-timeout-seconds <n> Default 30
  --base-url <url>            Default ${DEFAULT_BASE}
  --log-dir <dir>             Default <repo>/.arena-logs
  --run-label <text>          Optional label included in the run directory name
  --server-log <file>         Default /tmp/chillichess-dev.log
`
}

function readDotEnv(file) {
  const values = {}
  let content = ''
  try {
    content = fs.readFileSync(file, 'utf8')
  } catch {
    return values
  }
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (!match) continue
    let value = match[2].trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    values[match[1]] = value
  }
  return values
}

const dotEnv = readDotEnv(path.join(ROOT, '.env.local'))

function envValue(key) {
  return process.env[key] ?? dotEnv[key] ?? ''
}

function timestampForDir(date) {
  return date.toISOString().replace(/[:.]/g, '-')
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))
}

function jitter(maxMs) {
  return Math.floor(Math.random() * Math.max(1, maxMs))
}

function serializeError(error) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack ?? null,
    }
  }
  if (error && typeof error === 'object') {
    const record = error
    let message = 'Unknown error'
    if (typeof record.message === 'string' && record.message.trim()) {
      message = record.message
    } else if (typeof record.code === 'string' && record.code.trim()) {
      message = record.code
    } else {
      try {
        const encoded = JSON.stringify(record)
        if (encoded && encoded !== '{}') message = encoded
      } catch {}
    }
    return {
      name: typeof record.name === 'string' ? record.name : 'Error',
      message,
      code: record.code ?? null,
      details: record.details ?? null,
      hint: record.hint ?? null,
    }
  }
  return { message: String(error) }
}

function extractCookie(headers, name) {
  const list =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : [headers.get('set-cookie')].filter(Boolean)
  for (const raw of list) {
    const first = String(raw).split(';')[0]
    if (first.startsWith(`${name}=`)) return first
  }
  return null
}

class RunLogger {
  constructor(runDir) {
    this.runDir = runDir
    fs.mkdirSync(runDir, { recursive: true })
    this.eventsPath = path.join(runDir, 'events.jsonl')
    this.humanPath = path.join(runDir, 'runner.log')
    this.httpErrorsPath = path.join(runDir, 'http-errors.jsonl')
    this.serverErrorsPath = path.join(runDir, 'server-errors.jsonl')
    this.serverLogPath = path.join(runDir, 'dev-server.log')
    this.statusPath = path.join(runDir, 'status.json')
    fs.writeFileSync(this.eventsPath, '')
    fs.writeFileSync(this.humanPath, '')
    fs.writeFileSync(this.httpErrorsPath, '')
    fs.writeFileSync(this.serverErrorsPath, '')
    fs.writeFileSync(this.serverLogPath, '')
    this.httpErrors = []
    this.runnerErrors = []
    this.serverErrors = new Map()
    this.throttles = new Map()
  }

  now() {
    return new Date().toISOString()
  }

  event(type, data = {}) {
    try {
      fs.appendFileSync(this.eventsPath, `${JSON.stringify({ ts: this.now(), type, ...data })}\n`)
    } catch {}
  }

  line(level, message, data) {
    const suffix = data && Object.keys(data).length > 0 ? ` ${JSON.stringify(data)}` : ''
    const text = `[${this.now()}] ${level} ${message}${suffix}`
    try {
      fs.appendFileSync(this.humanPath, `${text}\n`)
    } catch {}
    if (level === 'ERROR') console.error(text)
    else if (level === 'WARN') console.warn(text)
    else console.log(text)
  }

  info(message, data) {
    this.line('INFO', message, data)
  }

  warn(message, data) {
    this.line('WARN', message, data)
  }

  error(scope, error, data = {}) {
    const serialized = serializeError(error)
    const entry = { ts: this.now(), scope, ...serialized, ...data }
    this.runnerErrors.push(entry)
    this.event('runner_error', entry)
    this.line('ERROR', `${scope}: ${serialized.message}`, data)
    return serialized
  }

  warnThrottled(key, message, data, intervalMs = 5000) {
    const now = Date.now()
    const last = this.throttles.get(key) ?? 0
    if (now - last < intervalMs) return
    this.throttles.set(key, now)
    this.warn(message, data)
  }
}

function countLogLines(lines) {
  const counts = new Map()
  for (const line of lines) {
    counts.set(line, (counts.get(line) ?? 0) + 1)
  }
  return counts
}

class DevLogWatcher {
  constructor({ logger, file, intervalMs = 1500, maxBytes = 8 * 1024 * 1024 }) {
    this.logger = logger
    this.file = file
    this.intervalMs = intervalMs
    this.maxBytes = maxBytes
    this.timer = null
    this.lastSize = 0
    this.previousCounts = new Map()
    this.prime()
  }

  readSnapshot() {
    let stat
    try {
      stat = fs.statSync(this.file)
    } catch {
      return null
    }
    const start = Math.max(0, stat.size - this.maxBytes)
    const length = stat.size - start
    if (length <= 0) return { size: stat.size, lines: [] }
    const buffer = Buffer.alloc(length)
    let fd
    try {
      fd = fs.openSync(this.file, 'r')
      fs.readSync(fd, buffer, 0, length, start)
    } catch (error) {
      this.logger.error('dev_log_read', error, { file: this.file })
      return null
    } finally {
      if (fd !== undefined) fs.closeSync(fd)
    }
    const text = buffer.toString('utf8').replace(/\0+/g, '\n')
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    return { size: stat.size, lines }
  }

  prime() {
    const snapshot = this.readSnapshot()
    if (!snapshot) return
    this.lastSize = snapshot.size
    this.previousCounts = countLogLines(snapshot.lines)
  }

  start() {
    this.timer = setInterval(() => this.tick(), this.intervalMs)
    if (typeof this.timer.unref === 'function') this.timer.unref()
  }

  tick() {
    const snapshot = this.readSnapshot()
    if (!snapshot) return
    if (snapshot.size < this.lastSize) {
      this.logger.event('dev_log_rotated', { previousSize: this.lastSize, nextSize: snapshot.size })
    }
    this.lastSize = snapshot.size
    const currentCounts = countLogLines(snapshot.lines)
    const remaining = new Map()
    for (const [line, count] of currentCounts) {
      const delta = count - (this.previousCounts.get(line) ?? 0)
      if (delta > 0) remaining.set(line, delta)
    }
    this.previousCounts = currentCounts
    if (remaining.size === 0) return
    const added = []
    for (const line of snapshot.lines) {
      const left = remaining.get(line) ?? 0
      if (left <= 0) continue
      added.push(line)
      remaining.set(line, left - 1)
    }
    if (added.length === 0) return
    try {
      fs.appendFileSync(this.logger.serverLogPath, `${added.join('\n')}\n`)
    } catch {}
    for (const line of added) {
      if (!isServerErrorLine(line)) continue
      const existing = this.logger.serverErrors.get(line)
      if (existing) {
        existing.count += 1
        existing.lastTs = this.logger.now()
      } else {
        const entry = { line, count: 1, firstTs: this.logger.now(), lastTs: this.logger.now() }
        this.logger.serverErrors.set(line, entry)
        try {
          fs.appendFileSync(this.logger.serverErrorsPath, `${JSON.stringify(entry)}\n`)
        } catch {}
        this.logger.event('server_log_error', { line })
      }
    }
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.tick()
  }
}

function isServerErrorLine(line) {
  if (/\[arena\]|\[admin\/arena\]|\[live-room\]|\[admin\/guard\]/.test(line)) return true
  if (/(?:^|\s)(?:GET|POST|PUT|PATCH|DELETE)\s+\S+\s+5\d\d\s+in\s+/.test(line)) return true
  if (/\b(?:TypeError|ReferenceError|SyntaxError|RangeError|Unhandled|uncaught|unhandledRejection)\b/.test(line)) {
    return true
  }
  if (/\bError:\s/.test(line)) return true
  if (/⨯/.test(line)) return true
  if (/PGRST\d+/.test(line)) return true
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND/.test(line)) return true
  return false
}

class HttpSession {
  constructor({ baseUrl, logger }) {
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.logger = logger
  }

  async request({
    label,
    path: urlPath,
    method = 'GET',
    body,
    headers = {},
    cookie,
    botName,
    quiet = false,
    expectedCodes = [],
    timeoutMs = 15000,
  }) {
    const startedAt = Date.now()
    const requestHeaders = { ...headers }
    if (cookie) requestHeaders.cookie = cookie
    if (body !== undefined) requestHeaders['content-type'] = 'application/json'
    let response
    try {
      response = await fetch(`${this.baseUrl}${urlPath}`, {
        method,
        headers: requestHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      const durationMs = Date.now() - startedAt
      const wrapped = new Error(`${label} network failure: ${serializeError(error).message}`)
      this.logger.error('http_network', wrapped, {
        bot: botName ?? null,
        label,
        method,
        path: urlPath,
        durationMs,
      })
      throw wrapped
    }
    const durationMs = Date.now() - startedAt
    if (response.status === 304) {
      return {
        ok: true,
        status: 304,
        notModified: true,
        body: null,
        headers: response.headers,
        durationMs,
      }
    }
    let text = ''
    try {
      text = await response.text()
    } catch {
      text = ''
    }
    let parsed = null
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = null
    }
    if (!response.ok) {
      const code = parsed?.error?.code ?? 'HTTP_ERROR'
      const message = parsed?.error?.message ?? `HTTP ${response.status}`
      const expected = expectedCodes.includes(code) || expectedCodes.includes(response.status)
      const entry = {
        ts: this.logger.now(),
        bot: botName ?? null,
        label,
        method,
        path: urlPath,
        status: response.status,
        code,
        message,
        expected,
        durationMs,
      }
      this.logger.httpErrors.push(entry)
      try {
        fs.appendFileSync(this.logger.httpErrorsPath, `${JSON.stringify(entry)}\n`)
      } catch {}
      this.logger.event('http_error', entry)
      if (!quiet) {
        this.logger.line(
          expected ? 'WARN' : 'ERROR',
          `${label} failed`,
          {
            bot: botName ?? null,
            status: response.status,
            code,
            expected,
            durationMs,
          },
        )
      }
    }
    return {
      ok: response.ok,
      status: response.status,
      notModified: false,
      body: parsed,
      headers: response.headers,
      durationMs,
      text,
    }
  }
}

async function authenticateBot(http, logger, options, index, password, usernameOverride) {
  const username = usernameOverride ?? `${options.botPrefix}${String(index + 1).padStart(2, '0')}`
  let action = 'login'
  let response = await http.request({
    label: 'profile_login',
    path: '/api/profile/login',
    method: 'POST',
    body: { username, password },
    botName: username,
    expectedCodes: ['INVALID_CREDENTIALS', 'USER_NOT_FOUND'],
  })
  let cookie = response.ok ? extractCookie(response.headers, 'chilli-player') : null
  if (!response.ok) {
    const loginCode = response.body?.error?.code ?? 'HTTP_ERROR'
    if (loginCode !== 'INVALID_CREDENTIALS' && loginCode !== 'USER_NOT_FOUND' && response.status !== 401) {
      throw new Error(`Bot login failed for ${username}: ${response.status} ${loginCode}`)
    }
    action = 'register'
    response = await http.request({
      label: 'profile_register',
      path: '/api/profile/register',
      method: 'POST',
      body: { username, password, confirmPassword: password },
      botName: username,
    })
    if (!response.ok) {
      const code = response.body?.error?.code ?? 'HTTP_ERROR'
      throw new Error(
        `Bot register failed for ${username}: ${response.status} ${code} ${response.body?.error?.message ?? ''}`,
      )
    }
    cookie = extractCookie(response.headers, 'chilli-player')
  }
  if (!cookie) {
    throw new Error(`No chilli-player cookie issued for ${username}`)
  }
  logger.event('bot_auth', { bot: username, action })
  logger.info(`bot ready: ${username} (${action})`)
  return { username, cookie, action }
}

async function adminLogin(http, logger) {
  const password = envValue('ADMIN_PASSWORD')
  if (!password) throw new Error('ADMIN_PASSWORD is not configured in .env.local')
  const response = await http.request({
    label: 'admin_login',
    path: '/api/admin/session',
    method: 'POST',
    body: { password },
    headers: { origin: http.baseUrl },
  })
  if (!response.ok) {
    const code = response.body?.error?.code ?? 'HTTP_ERROR'
    throw new Error(`Admin login failed: ${response.status} ${code}`)
  }
  const cookie = extractCookie(response.headers, 'chilli-admin')
  if (!cookie) throw new Error('No chilli-admin cookie issued')
  logger.event('admin_auth', { action: 'login' })
  return cookie
}

async function createArena(http, logger, options) {
  const cookie = await adminLogin(http, logger)
  const startsAt = new Date(Date.now() + options.startDelaySeconds * 1000)
  const endsAt = new Date(startsAt.getTime() + options.durationSeconds * 1000)
  const response = await http.request({
    label: 'admin_create_arena',
    path: '/api/admin/arena',
    method: 'POST',
    cookie,
    body: {
      title: options.title,
      category: options.category,
      timeControlMs: options.timeControlMs,
      incrementMs: options.incrementMs,
      minRating: options.minRating,
      maxRating: null,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      isPublished: true,
    },
  })
  if (!response.ok) {
    const code = response.body?.error?.code ?? 'HTTP_ERROR'
    throw new Error(`Arena creation failed: ${response.status} ${code} ${response.body?.error?.message ?? ''}`)
  }
  return response.body?.arena
}

async function fetchPublicArena(http, logger, arenaId) {
  const response = await http.request({
    label: 'arena_state_public',
    path: `/api/arena?arenaId=${encodeURIComponent(arenaId)}`,
    quiet: true,
  })
  if (!response.ok) {
    const code = response.body?.error?.code ?? 'HTTP_ERROR'
    throw new Error(`Could not read arena ${arenaId}: ${response.status} ${code}`)
  }
  const arena = response.body?.state?.selected?.arena ?? null
  if (!arena || arena.id !== arenaId) {
    throw new Error(`Arena ${arenaId} is not published or not visible`)
  }
  return arena
}

async function arenaState(http, logger, bot, arenaId, quiet = true) {
  return http.request({
    label: 'arena_state',
    path: `/api/arena?arenaId=${encodeURIComponent(arenaId)}`,
    cookie: bot.cookie,
    botName: bot.username,
    quiet,
    expectedCodes: ['ARENA_NOT_FOUND', 'ARENA_NOT_ACTIVE', 'ARENA_ENDED', 'ARENA_NOT_STARTED'],
  })
}

function updateStandingsCache(bot, state) {
  const standings = state?.selected?.standings
  if (Array.isArray(standings)) {
    bot.lastStandings = standings.map((row) => ({
      username: row.username,
      points: row.points,
      gamesPlayed: row.gamesPlayed,
      wins: row.wins,
      draws: row.draws,
      losses: row.losses,
      place: row.place,
    }))
  }
}

function adoptArenaResponse(bot, response, logger, options, allowClear = true) {
  const state = response.body?.state ?? null
  const room = response.body?.room ?? null
  const myMatch = state?.myMatch ?? null
  updateStandingsCache(bot, state)

  if (room) {
    const color = room.session?.color ?? myMatch?.color ?? 'white'
    const opponent = myMatch?.opponentUsername ?? bot.match?.opponent ?? '?'
    if (!bot.match || bot.match.matchId !== room.matchId) {
      bot.match = {
        matchId: room.matchId,
        roomId: room.roomId,
        color,
        opponent,
        session: room.session,
        snapshotVersion: null,
        moves: 0,
        claimFailures: 0,
        startedAt: Date.now(),
      }
      bot.phase = 'matched'
      logger.event('match_found', {
        bot: bot.username,
        matchId: room.matchId,
        roomId: room.roomId,
        color,
        opponent,
        source: 'room_handoff',
      })
      logger.info(`${bot.username} matched as ${color} vs ${opponent} (${room.matchId})`)
    } else {
      bot.match.roomId = room.roomId
      bot.match.session = bot.match.session ?? room.session
      bot.match.color = bot.match.color ?? color
      bot.match.opponent = opponent
    }
  }

  if (myMatch) {
    if (!bot.match || bot.match.matchId !== myMatch.matchId) {
      bot.match = {
        matchId: myMatch.matchId,
        roomId: myMatch.roomId,
        color: myMatch.color,
        opponent: myMatch.opponentUsername,
        session: null,
        snapshotVersion: null,
        moves: 0,
        claimFailures: 0,
        startedAt: Date.now(),
      }
      bot.phase = 'matched'
      logger.event('match_found', {
        bot: bot.username,
        matchId: myMatch.matchId,
        roomId: myMatch.roomId,
        color: myMatch.color,
        opponent: myMatch.opponentUsername,
        source: 'state',
      })
      logger.info(`${bot.username} matched as ${myMatch.color} vs ${myMatch.opponentUsername} (${myMatch.matchId})`)
    } else {
      if (myMatch.roomId) bot.match.roomId = myMatch.roomId
      if (myMatch.color) bot.match.color = myMatch.color
      if (myMatch.opponentUsername) bot.match.opponent = myMatch.opponentUsername
    }
  } else if (!room && allowClear && bot.match && (bot.phase === 'matched' || bot.phase === 'waiting_room')) {
    logger.event('stale_match_cleared', {
      bot: bot.username,
      matchId: bot.match.matchId,
      phase: bot.phase,
    })
    bot.match = null
    bot.snapshotVersion = null
    bot.phase = 'idle'
  }

  if (!bot.match) {
    const queued = Boolean(state?.myQueues?.some((queue) => queue.arenaId === options.arenaIdForRun))
    bot.phase = queued ? 'queued' : 'idle'
  }
  return { state, room, myMatch }
}

async function idleStep(ctx, bot) {
  const { http, logger, options, arenaId, runState } = ctx
  bot.phase = 'arena_state'
  const response = await arenaState(http, logger, bot, arenaId)
  if (!response.ok) {
    if (Date.now() >= runState.stopAt || runState.interrupted) return
    bot.phase = 'idle'
    await sleep(600 + jitter(200))
    return
  }
  const info = adoptArenaResponse(bot, response, logger, options)
  if (bot.match) return
  if (info.state?.myQueues?.some((queue) => queue.arenaId === arenaId)) {
    bot.phase = 'queued'
    await sleep(options.pollMs + jitter(150))
    return
  }
  if (info.state?.selected?.arena?.status && info.state.selected.arena.status !== 'active') {
    bot.phase = 'waiting_arena'
    await sleep(800 + jitter(200))
    return
  }
  bot.phase = 'joining'
  const joined = await http.request({
    label: 'arena_join',
    path: '/api/arena/queue',
    method: 'POST',
    body: { arenaId },
    cookie: bot.cookie,
    botName: bot.username,
    quiet: true,
    expectedCodes: [
      'ALREADY_IN_ARENA_MATCH',
      'ALREADY_IN_GAME',
      'ARENA_ENDED',
      'ARENA_NOT_ACTIVE',
      'ARENA_NOT_STARTED',
    ],
  })
  if (joined.ok) {
    const adopted = adoptArenaResponse(bot, joined, logger, options)
    logger.event('queue_join_result', {
      bot: bot.username,
      matched: Boolean(adopted.myMatch),
      queued: Boolean(adopted.state?.myQueues?.some((queue) => queue.arenaId === arenaId)),
    })
  } else {
    const code = joined.body?.error?.code ?? 'HTTP_ERROR'
    logger.warnThrottled(
      `join:${bot.username}:${code}`,
      `${bot.username} join refused`,
      { bot: bot.username, code, status: joined.status },
      4000,
    )
    if (code === 'ALREADY_IN_GAME') await sleep(1500)
    else await sleep(350)
    return
  }
  await sleep(180 + jitter(160))
}

async function claimBlackRoom(ctx, bot, match) {
  const { http, logger, options, arenaId } = ctx
  bot.phase = 'claiming'
  const claimed = await http.request({
    label: 'arena_claim_room',
    path: `/api/arena/matches/${encodeURIComponent(match.matchId)}/room`,
    method: 'POST',
    cookie: bot.cookie,
    botName: bot.username,
    quiet: true,
    expectedCodes: ['MATCH_NOT_OPEN', 'MATCH_CANCELLED', 'ARENA_ENDED', 'NOT_A_PARTICIPANT', 'MATCH_NOT_FOUND'],
  })
  if (claimed.ok && claimed.body?.session) {
    match.session = claimed.body.session
    match.roomId = claimed.body.roomId
    match.snapshotVersion = null
    bot.phase = 'matched'
    logger.event('session_ready', {
      bot: bot.username,
      matchId: match.matchId,
      roomId: match.roomId,
      color: match.color,
      via: 'claim',
    })
    logger.info(`${bot.username} took the black seat in ${match.roomId}`)
    return
  }
  const code = claimed.body?.error?.code ?? 'HTTP_ERROR'
  if (['MATCH_CANCELLED', 'ARENA_ENDED', 'NOT_A_PARTICIPANT', 'MATCH_NOT_FOUND'].includes(code)) {
    logger.event('match_abandoned_claim', {
      bot: bot.username,
      matchId: match.matchId,
      code,
      status: claimed.status,
    })
    bot.match = null
    bot.snapshotVersion = null
    bot.phase = 'idle'
    await sleep(250 + jitter(100))
    return
  }
  match.claimFailures = (match.claimFailures ?? 0) + 1
  logger.warnThrottled(
    `claim:${bot.username}:${match.matchId}:${code}`,
    `${bot.username} could not claim room yet`,
    { bot: bot.username, matchId: match.matchId, roomId: match.roomId, code, attempt: match.claimFailures },
    3000,
  )
  if (match.claimFailures >= 4) {
    const stateResponse = await arenaState(http, logger, bot, arenaId)
    if (stateResponse.ok) {
      adoptArenaResponse(bot, stateResponse, logger, options)
      if (bot.match) bot.match.claimFailures = 0
    }
  }
  await sleep(450 + jitter(200))
}

async function matchStep(ctx, bot) {
  const { http, logger, options, arenaId } = ctx
  const match = bot.match
  if (!match) return
  if (match.session) {
    await playGame(ctx, bot, match)
    return
  }
  if (match.color === 'black') {
    if (!match.roomId) {
      bot.phase = 'waiting_room'
      const response = await arenaState(http, logger, bot, arenaId)
      if (response.ok) adoptArenaResponse(bot, response, logger, options)
      await sleep(350 + jitter(200))
      return
    }
    await claimBlackRoom(ctx, bot, match)
    return
  }
  bot.phase = match.roomId ? 'waiting_session' : 'waiting_room'
  const response = await arenaState(http, logger, bot, arenaId)
  if (response.ok) adoptArenaResponse(bot, response, logger, options)
  await sleep(350 + jitter(200))
}

async function finishGame(ctx, bot, match, snapshot, logger) {
  const { http, arenaId } = ctx
  const reason = String(snapshot.drawReason ?? '')
  const aborted = reason.toLowerCase().startsWith('aborted')
  let outcome = 'draw'
  if (aborted) outcome = 'void'
  else if (snapshot.winner === match.color) outcome = 'win'
  else if (snapshot.winner && snapshot.winner !== match.color) outcome = 'loss'
  bot.stats.games += 1
  if (outcome === 'win') bot.stats.wins += 1
  else if (outcome === 'loss') bot.stats.losses += 1
  else if (outcome === 'draw') bot.stats.draws += 1
  else bot.stats.voids += 1

  const whiteName = snapshot.players?.white?.name ?? null
  const blackName = snapshot.players?.black?.name ?? null
  logger.event('game_finished', {
    bot: bot.username,
    matchId: match.matchId,
    roomId: match.roomId,
    opponent: match.opponent,
    color: match.color,
    outcome,
    status: snapshot.status,
    winner: snapshot.winner,
    drawReason: snapshot.drawReason ?? null,
    moveCount: snapshot.moves?.length ?? match.moves,
    whiteTimeMs: snapshot.whiteTimeMs ?? null,
    blackTimeMs: snapshot.blackTimeMs ?? null,
    whiteName,
    blackName,
    pgn: snapshot.pgn ?? null,
  })
  logger.info(
    `game finished: ${whiteName ?? '?'} vs ${blackName ?? '?'} -> ${snapshot.status}${snapshot.winner ? `, winner ${snapshot.winner}` : ''}${snapshot.drawReason ? ` (${snapshot.drawReason})` : ''}`,
    { bot: bot.username, matchId: match.matchId, roomId: match.roomId, outcome },
  )

  let settled = false
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let response
    try {
      response = await arenaState(http, logger, bot, arenaId)
    } catch (error) {
      logger.warnThrottled(
        `settle:${bot.username}:${match.matchId}`,
        `${bot.username} could not poll arena while settling`,
        { bot: bot.username, matchId: match.matchId, error: serializeError(error).message },
        4000,
      )
      await sleep(400)
      continue
    }
    if (response.ok) {
      const myMatch = response.body?.state?.myMatch
      if (!myMatch || myMatch.matchId !== match.matchId) {
        updateStandingsCache(bot, response.body?.state)
        const standing = response.body?.state?.selected?.standings?.find(
          (row) => row.username === bot.username,
        )
        logger.event('match_settled', {
          bot: bot.username,
          matchId: match.matchId,
          roomId: match.roomId,
          points: standing?.points ?? null,
          gamesPlayed: standing?.gamesPlayed ?? null,
          attempts: attempt + 1,
        })
        settled = true
        break
      }
    }
    await sleep(400)
  }
  if (!settled) {
    logger.warn('match did not settle after game ended', {
      bot: bot.username,
      matchId: match.matchId,
      roomId: match.roomId,
    })
  }
  bot.match = null
  bot.snapshotVersion = null
  bot.phase = 'idle'
  bot.lastSnapshotStatus = null
  await sleep(150 + jitter(150))
}

async function playGame(ctx, bot, match) {
  const { http, logger, options, arenaId, runState } = ctx
  const engine = bot.engine ?? null
  const baseProfile = engine ? null : scriptedProfileFor(1200)
  const profile =
    engine
      ? null
      : options.thinkMs > 0
        ? { ...baseProfile, thinkTimeMs: options.thinkMs }
        : baseProfile
  const stopLimit = () => runState.stopAt ?? Number.POSITIVE_INFINITY
  let lastStatus = null
  let waitingSince = Date.now()
  let successfulMovesForTurn = 0

  logger.event('game_play_start', {
    bot: bot.username,
    matchId: match.matchId,
    roomId: match.roomId,
    color: match.color,
    opponent: match.opponent,
  })

  while (Date.now() < stopLimit() && !runState.interrupted && bot.match === match) {
    const versionQuery = match.snapshotVersion ? `?version=${match.snapshotVersion}` : ''
    const snapshotResponse = await http.request({
      label: 'room_snapshot',
      path: `/api/chess/rooms/${encodeURIComponent(match.roomId)}${versionQuery}`,
      headers: { 'x-room-token': match.session.token },
      cookie: bot.cookie,
      botName: bot.username,
      quiet: true,
    })
    if (snapshotResponse.notModified) {
      await sleep(options.pollMs + jitter(120))
      continue
    }
    if (!snapshotResponse.ok) {
      const code = snapshotResponse.body?.error?.code ?? 'HTTP_ERROR'
      logger.warnThrottled(
        `snapshot:${bot.username}:${match.matchId}:${code}`,
        `${bot.username} room poll failed`,
        {
          bot: bot.username,
          matchId: match.matchId,
          roomId: match.roomId,
          status: snapshotResponse.status,
          code,
        },
        5000,
      )
      if (code === 'ROOM_NOT_FOUND' || code === 'UNAUTHORIZED' || code === 'FORBIDDEN') {
        await sleep(800 + jitter(200))
        if (Date.now() >= stopLimit() || runState.interrupted) break
        const stateResponse = await arenaState(http, logger, bot, arenaId)
        if (stateResponse.ok) {
          const state = stateResponse.body?.state
          const myMatch = state?.myMatch
          const selectedStatus = state?.selected?.arena?.status
          updateStandingsCache(bot, state)
          if (
            !myMatch ||
            myMatch.matchId !== match.matchId ||
            selectedStatus === 'finished' ||
            selectedStatus === 'cancelled'
          ) {
            logger.event('room_lost', {
              bot: bot.username,
              matchId: match.matchId,
              roomId: match.roomId,
              code,
              selectedStatus: selectedStatus ?? null,
              myMatchId: myMatch?.matchId ?? null,
            })
            bot.match = null
            bot.snapshotVersion = null
            bot.phase = 'idle'
            bot.lastSnapshotStatus = null
            return
          }
        }
      } else {
        await sleep(options.pollMs + jitter(120))
      }
      continue
    }

    const snapshot = snapshotResponse.body?.snapshot
    if (!snapshot) {
      await sleep(options.pollMs)
      continue
    }
    if (snapshot.version) match.snapshotVersion = snapshot.version
    bot.lastSnapshotStatus = snapshot.status

    if (snapshot.status !== lastStatus) {
      lastStatus = snapshot.status
      logger.event('room_status', {
        bot: bot.username,
        matchId: match.matchId,
        roomId: match.roomId,
        status: snapshot.status,
        turn: snapshot.turn,
        moves: snapshot.moves?.length ?? 0,
      })
      if (lastStatus === 'waiting') {
        logger.info(`${bot.username} waiting for the opponent seat (${match.roomId})`)
      } else if (lastStatus === 'active') {
        logger.info(
          `${bot.username} game active vs ${match.opponent} as ${match.color} (${match.roomId})`,
        )
      }
    }

    if (snapshot.status === 'waiting') {
      if (Date.now() - waitingSince > 2500) {
        waitingSince = Date.now()
        const stateResponse = await arenaState(http, logger, bot, arenaId)
        if (stateResponse.ok) {
          const selectedStatus = stateResponse.body?.state?.selected?.arena?.status
          const myMatch = stateResponse.body?.state?.myMatch
          if (selectedStatus === 'finished' || selectedStatus === 'cancelled' || !myMatch) {
            logger.event('waiting_match_gone', {
              bot: bot.username,
              matchId: match.matchId,
              selectedStatus: selectedStatus ?? null,
              myMatchId: myMatch?.matchId ?? null,
            })
            bot.match = null
            bot.snapshotVersion = null
            bot.phase = 'idle'
            bot.lastSnapshotStatus = null
            return
          }
        }
      }
      await sleep(options.pollMs + jitter(120))
      continue
    }

    if (snapshot.status === 'active') {
      waitingSince = Date.now()
      if (snapshot.turn !== match.color) {
        successfulMovesForTurn = 0
        await sleep(options.pollMs + jitter(120))
        continue
      }
      if (!engine) {
        const thinkDelay = Math.max(60, Math.min(profile.thinkTimeMs, 700)) + jitter(90)
        await sleep(Math.min(thinkDelay, Math.max(0, stopLimit() - Date.now())))
        if (Date.now() >= stopLimit() || runState.interrupted || bot.match !== match) break
      }

      let uci
      if (engine) {
        try {
          uci = await engine.chooseMove(snapshot.fen)
        } catch (error) {
          logger.error('bot_move', error, {
            bot: bot.username,
            matchId: match.matchId,
            roomId: match.roomId,
            fen: snapshot.fen,
            skill: bot.level ?? null,
          })
          await sleep(500)
          continue
        }
        if (Date.now() >= stopLimit() || runState.interrupted || bot.match !== match) break
      } else {
        uci = chooseScriptedBotMove(snapshot.fen, profile)
      }
      if (!uci) {
        logger.error('bot_move', new Error('No legal move while game is active'), {
          bot: bot.username,
          matchId: match.matchId,
          roomId: match.roomId,
          fen: snapshot.fen,
        })
        await sleep(500)
        continue
      }
      const from = uci.slice(0, 2)
      const to = uci.slice(2, 4)
      const promotion = uci.length > 4 ? uci[4] : undefined
      bot.phase = 'moving'
      let moveResponse
      try {
        moveResponse = await http.request({
          label: 'move',
          path: `/api/chess/rooms/${encodeURIComponent(match.roomId)}/move`,
          method: 'POST',
          cookie: bot.cookie,
          botName: bot.username,
          quiet: true,
          body: {
            token: match.session.token,
            from,
            to,
            ...(promotion ? { promotion } : {}),
          },
          expectedCodes: ['NOT_YOUR_TURN', 'GAME_ABORTED', 'GAME_OVER', 'GAME_FINISHED', 'TIMEOUT', 'INVALID_MOVE'],
        })
      } catch (error) {
        match.snapshotVersion = null
        bot.phase = 'playing'
        throw error
      }
      bot.phase = 'playing'
      const moveSnapshot = moveResponse.body?.snapshot ?? null
      if (moveResponse.ok && moveSnapshot) {
        if (moveSnapshot.version) match.snapshotVersion = moveSnapshot.version
        match.moves += 1
        successfulMovesForTurn += 1
        bot.lastSnapshotStatus = moveSnapshot.status
        logger.event('move', {
          bot: bot.username,
          matchId: match.matchId,
          roomId: match.roomId,
          color: match.color,
          uci,
          san: moveSnapshot.lastMove?.san ?? null,
          ply: moveSnapshot.moves?.length ?? null,
          fen: moveSnapshot.fen,
          whiteTimeMs: moveSnapshot.whiteTimeMs,
          blackTimeMs: moveSnapshot.blackTimeMs,
          status: moveSnapshot.status,
        })
        if (moveSnapshot.status !== 'active') {
          await finishGame(ctx, bot, match, moveSnapshot, logger)
          return
        }
        await sleep(70 + jitter(60))
        continue
      }

      const moveCode = moveResponse.body?.error?.code ?? 'HTTP_ERROR'
      if (moveSnapshot) {
        bot.lastSnapshotStatus = moveSnapshot.status
        if (moveSnapshot.status !== 'active') {
          await finishGame(ctx, bot, match, moveSnapshot, logger)
          return
        }
        if (moveCode === 'NOT_YOUR_TURN') {
          if (moveSnapshot.version) match.snapshotVersion = moveSnapshot.version
          await sleep(options.pollMs)
          continue
        }
      }
      match.snapshotVersion = null
      logger.warnThrottled(
        `move:${bot.username}:${match.matchId}:${moveCode}`,
        `${bot.username} move refused`,
        {
          bot: bot.username,
          matchId: match.matchId,
          code: moveCode,
          status: moveResponse.status,
          uci,
          successfulMovesForTurn,
        },
        3000,
      )
      await sleep(options.pollMs + jitter(120))
      continue
    }

    await finishGame(ctx, bot, match, snapshot, logger)
    return
  }

  if (Date.now() >= stopLimit() || runState.interrupted) {
    logger.event('game_interrupted_at_arena_end', {
      bot: bot.username,
      matchId: match.matchId,
      roomId: match.roomId,
      color: match.color,
      lastStatus,
      lastSnapshotStatus: bot.lastSnapshotStatus ?? null,
      moves: match.moves,
    })
    bot.phase = 'stopped'
  }
}

async function runBot(ctx, bot) {
  const { logger, runState } = ctx
  let errorStreak = 0
  while (Date.now() < (runState.stopAt ?? Number.POSITIVE_INFINITY) && !runState.interrupted) {
    try {
      if (!bot.match) await idleStep(ctx, bot)
      else await matchStep(ctx, bot)
      errorStreak = 0
    } catch (error) {
      errorStreak += 1
      bot.lastError = serializeError(error).message
      if (bot.match) bot.match.snapshotVersion = null
      bot.phase = 'error'
      logger.error('bot_loop', error, {
        bot: bot.username,
        streak: errorStreak,
        matchId: bot.match?.matchId ?? null,
        roomId: bot.match?.roomId ?? null,
      })
      await sleep(Math.min(5000, 500 * 2 ** Math.min(errorStreak, 4)))
    }
  }
  if (bot.phase !== 'stopped') bot.phase = 'stopped'
  logger.event('bot_stopped', {
    bot: bot.username,
    phase: bot.phase,
    stats: bot.stats,
    matchId: bot.match?.matchId ?? null,
    roomId: bot.match?.roomId ?? null,
  })
}

function buildStatusSnapshot(ctx) {
  const { bots, arena, startAt, stopAt } = ctx
  const now = Date.now()
  const phase = now < startAt ? 'waiting' : now < stopAt ? 'active' : 'finalizing'
  const counts = {
    idle: 0,
    queued: 0,
    matched: 0,
    waiting: 0,
    playing: 0,
    moving: 0,
    claiming: 0,
    joining: 0,
    stopped: 0,
    error: 0,
    other: 0,
  }
  for (const bot of bots) {
    const botPhase = bot.phase ?? 'idle'
    if (botPhase === 'playing' || botPhase === 'moving') counts.playing += 1
    else if (botPhase === 'queued') counts.queued += 1
    else if (botPhase === 'matched' || botPhase === 'waiting_room' || botPhase === 'waiting_session' || botPhase === 'claiming') counts.matched += 1
    else if (botPhase === 'idle' || botPhase === 'arena_state' || botPhase === 'waiting_arena') counts.idle += 1
    else if (botPhase === 'stopped') counts.stopped += 1
    else if (botPhase === 'error') counts.error += 1
    else if (botPhase === 'joining') counts.joining += 1
    else counts.other += 1
  }
  const leaderBoard = bots[0]?.lastStandings ?? []
  return {
    ts: new Date(now).toISOString(),
    runId: ctx.runId,
    arenaId: arena.id,
    title: arena.title,
    startAt: new Date(startAt).toISOString(),
    endsAt: new Date(stopAt).toISOString(),
    elapsedSec: Math.max(0, Math.round((Math.min(now, stopAt) - startAt) / 1000)),
    remainingSec: Math.max(0, Math.round((stopAt - now) / 1000)),
    phase,
    arenaStatus: arena.status ?? null,
    counts,
    standings: leaderBoard,
    bots: bots.map((bot) => ({
      username: bot.username,
      skill: bot.level ?? null,
      phase: bot.phase ?? 'idle',
      matchId: bot.match?.matchId ?? null,
      roomId: bot.match?.roomId ?? null,
      color: bot.match?.color ?? null,
      opponent: bot.match?.opponent ?? null,
      moves: bot.match?.moves ?? 0,
      snapshotStatus: bot.lastSnapshotStatus ?? null,
      stats: bot.stats,
      lastError: bot.lastError ?? null,
    })),
  }
}

async function collectStatus(ctx) {
  const { http, logger, arenaId, bots, arena, runState } = ctx
  if (!bots.length) return
  const response = await arenaState(http, logger, bots[0], arenaId)
  if (response.ok) {
    const state = response.body?.state
    const selected = state?.selected
    if (selected?.arena) {
      arena.status = selected.arena.status
      arena.participantCount = selected.arena.participantCount
      arena.queueCount = selected.arena.queueCount
    }
    for (const bot of bots) updateStandingsCache(bot, state)
  }
  const status = buildStatusSnapshot(ctx)
  try {
    fs.writeFileSync(logger.statusPath, `${JSON.stringify(status, null, 2)}\n`)
  } catch (error) {
    logger.error('status_write', error)
  }
  const top = status.standings
    .slice(0, 5)
    .map((row) => `${row.place}.${row.username}:${row.points}`)
    .join(', ')
  const phase = status.phase
  logger.event('status', {
    elapsedSec: status.elapsedSec,
    remainingSec: status.remainingSec,
    phase,
    arenaStatus: status.arenaStatus,
    participantCount: arena.participantCount ?? null,
    queueCount: arena.queueCount ?? null,
    counts: status.counts,
    leaderboard: status.standings,
    bots: status.bots.map((bot) => ({
      username: bot.username,
      skill: bot.skill,
      phase: bot.phase,
      matchId: bot.matchId,
      roomId: bot.roomId,
      moves: bot.moves,
      stats: bot.stats,
      lastError: bot.lastError,
    })),
  })
  logger.info(`status ${phase}`, {
    elapsedSec: status.elapsedSec,
    remainingSec: status.remainingSec,
    arenaStatus: status.arenaStatus,
    participants: arena.participantCount ?? null,
    queues: arena.queueCount ?? null,
    playing: status.counts.playing,
    queued: status.counts.queued,
    top: top || null,
  })
  if (runState.statusInFlight) runState.statusInFlight = false
}


function getSupabaseClient() {
  const url = envValue('SUPABASE_URL') || envValue('NEXT_PUBLIC_SUPABASE_URL')
  const key = envValue('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for the final report')
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

async function loadArenaDb(supabase, arenaId) {
  const [eventRes, participantsRes, matchesRes] = await Promise.all([
    supabase.from('arena_events').select('*').eq('id', arenaId).maybeSingle(),
    supabase
      .from('arena_participants')
      .select('*')
      .eq('arena_id', arenaId)
      .order('points', { ascending: false })
      .order('wins', { ascending: false })
      .order('joined_at', { ascending: true }),
    supabase
      .from('arena_matches')
      .select('*')
      .eq('arena_id', arenaId)
      .order('created_at', { ascending: true }),
  ])
  for (const result of [eventRes, participantsRes, matchesRes]) {
    if (result.error) throw result.error
  }
  return {
    event: eventRes.data,
    participants: participantsRes.data ?? [],
    matches: matchesRes.data ?? [],
  }
}

function summarizeTotals(db) {
  const byResult = { white: 0, black: 0, draw: 0 }
  let finished = 0
  let cancelled = 0
  let open = 0
  for (const match of db.matches) {
    if (match.status === 'finished') {
      finished += 1
      if (match.result && match.result in byResult) byResult[match.result] += 1
    } else if (match.status === 'cancelled') cancelled += 1
    else if (match.status === 'matched' || match.status === 'playing') open += 1
  }
  const participantTotals = db.participants.reduce(
    (acc, row) => {
      acc.points += Number(row.points ?? 0)
      acc.gamesPlayed += Number(row.games_played ?? 0)
      acc.wins += Number(row.wins ?? 0)
      acc.draws += Number(row.draws ?? 0)
      acc.losses += Number(row.losses ?? 0)
      return acc
    },
    { points: 0, gamesPlayed: 0, wins: 0, draws: 0, losses: 0 },
  )
  return {
    totalMatches: db.matches.length,
    finished,
    cancelled,
    open,
    byResult,
    participantTotals,
  }
}

function aggregateHttpErrors(httpErrors) {
  const counts = {}
  for (const entry of httpErrors) {
    const key = `${entry.label}:${entry.status}:${entry.code}:${entry.expected ? 'expected' : 'unexpected'}`
    if (!counts[key]) counts[key] = { label: entry.label, status: entry.status, code: entry.code, expected: entry.expected, count: 0 }
    counts[key].count += 1
  }
  return Object.values(counts).sort((a, b) => b.count - a.count)
}

function renderSummaryText(summary) {
  const lines = []
  lines.push('Arena live run summary')
  lines.push(`Run: ${summary.runId}`)
  lines.push(`Arena: ${summary.arena.title} (${summary.arena.id})`)
  lines.push(`Category: ${summary.arena.category}, time control ${summary.arena.timeControlMs}ms + ${summary.arena.incrementMs}ms`)
  lines.push(`Started: ${summary.schedule.startsAt}`)
  lines.push(`Ended:   ${summary.schedule.endsAt}`)
  lines.push(`Finalized: ${summary.schedule.finalizedAt ?? 'NO'}`)
  lines.push(`Duration: ${summary.schedule.durationSec}s, bots: ${summary.botCount}`)
  lines.push('')
  lines.push(
    `Matches: ${summary.totals.totalMatches} total, ${summary.totals.finished} finished, ${summary.totals.cancelled} cancelled, ${summary.totals.open} open`,
  )
  lines.push(
    `Results: white ${summary.totals.byResult.white}, black ${summary.totals.byResult.black}, draw ${summary.totals.byResult.draw}`,
  )
  lines.push('')
  lines.push('Standings:')
  for (const row of summary.standings) {
    lines.push(
      `${row.place}. ${row.username} - ${row.points} pts (${row.gamesPlayed}g, ${row.wins}W ${row.draws}D ${row.losses}L)`,
    )
  }
  lines.push('')
  lines.push(`Runner errors: ${summary.errors.runner.length}`)
  lines.push(`HTTP errors: ${summary.httpErrors.length} total, ${summary.errors.unexpectedHttpCount} unexpected`)
  lines.push(`Server log error patterns: ${summary.errors.serverLogPatterns.length}`)
  lines.push(`Logs: ${summary.logs.runDir}`)
  lines.push(`Events: ${summary.logs.events}`)
  lines.push(`Runner log: ${summary.logs.human}`)
  lines.push(`HTTP errors: ${summary.logs.httpErrors}`)
  lines.push(`Server log: ${summary.logs.devServer}`)
  lines.push(`Server error patterns: ${summary.logs.serverErrors}`)
  lines.push(`Status: ${summary.logs.status}`)
  lines.push(`Summary JSON: ${summary.logs.summaryJson}`)
  return `${lines.join('\n')}\n`
}

async function finalizeRun(ctx, logger, dbWatcher) {
  const { http, bots, arenaId, arena, runId } = ctx
  const supabase = getSupabaseClient()
  let finalizedAt = null
  const deadline = Date.now() + ctx.options.finalizeTimeoutSeconds * 1000
  let lastError = null
  while (Date.now() <= deadline) {
    const stateResponse = await arenaState(http, logger, bots[0], arenaId)
    if (stateResponse.ok) {
      const selected = stateResponse.body?.state?.selected
      if (selected?.arena?.status) arena.status = selected.arena.status
    }
    try {
      const result = await supabase
        .from('arena_events')
        .select('finalized_at')
        .eq('id', arenaId)
        .maybeSingle()
      if (result.error) throw result.error
      if (result.data?.finalized_at) {
        finalizedAt = result.data.finalized_at
        break
      }
    } catch (error) {
      lastError = error
      logger.error('finalize_poll', error, { arenaId })
    }
    await sleep(1000)
  }
  if (!finalizedAt) {
    logger.warn('arena was not finalized before timeout', {
      arenaId,
      timeoutSec: ctx.options.finalizeTimeoutSeconds,
      lastError: lastError ? serializeError(lastError).message : null,
    })
  } else {
    logger.info('arena finalized', { arenaId, finalizedAt })
  }
  await sleep(300)
  dbWatcher.stop()
  const db = await loadArenaDb(supabase, arenaId)
  const totals = summarizeTotals(db)
  const standings = db.participants.map((row, index) => ({
    place: index + 1,
    profileId: row.profile_id,
    username: row.username,
    points: Number(row.points),
    gamesPlayed: Number(row.games_played),
    wins: Number(row.wins),
    draws: Number(row.draws),
    losses: Number(row.losses),
  }))
  const matches = db.matches.map((row) => ({
    id: row.id,
    whiteUsername: row.white_username,
    blackUsername: row.black_username,
    whiteRating: Number(row.white_rating),
    blackRating: Number(row.black_rating),
    status: row.status,
    result: row.result,
    whiteScore: Number(row.white_score),
    blackScore: Number(row.black_score),
    roomId: row.room_id,
    createdAt: row.created_at,
    startedAt: row.started_at,
    settledAt: row.settled_at,
    cancelledAt: row.cancelled_at,
    cancelReason: row.cancel_reason,
  }))
  const serverLogPatterns = Array.from(logger.serverErrors.values()).sort((a, b) => b.count - a.count)
  const httpErrorSummary = aggregateHttpErrors(logger.httpErrors)
  const unexpectedHttp = logger.httpErrors.filter((entry) => !entry.expected)
  const event = db.event ?? {}
  const scheduleStartsAt = event.starts_at ?? arena.startsAt
  const scheduleEndsAt = event.ends_at ?? arena.endsAt
  const scheduleDurationMs = Date.parse(scheduleEndsAt) - Date.parse(scheduleStartsAt)
  const schedule = {
    startsAt: scheduleStartsAt,
    endsAt: scheduleEndsAt,
    finalizedAt: event.finalized_at ?? finalizedAt,
    durationSec: Number.isFinite(scheduleDurationMs) ? Math.max(0, Math.round(scheduleDurationMs / 1000)) : 0,
  }
  const summaryJsonPath = path.join(logger.runDir, 'summary.json')
  const summaryTxtPath = path.join(logger.runDir, 'summary.txt')
  const summary = {
    runId,
    generatedAt: new Date().toISOString(),
    arena: {
      id: arenaId,
      title: event.title ?? arena.title,
      category: event.category ?? arena.category,
      timeControlMs: Number(event.time_control_ms ?? arena.timeControlMs),
      incrementMs: Number(event.increment_ms ?? arena.incrementMs),
      minRating: Number(event.min_rating ?? arena.minRating),
      maxRating: event.max_rating ?? arena.maxRating ?? null,
      isPublished: event.is_published ?? arena.isPublished,
      cancelledAt: event.cancelled_at ?? null,
      finalizedAt: event.finalized_at ?? finalizedAt,
    },
    schedule,
    botCount: bots.length,
    bots: bots.map((bot) => ({
      username: bot.username,
      engine: bot.engine ? 'stockfish' : 'scripted',
      skill: bot.level ?? null,
      stats: bot.stats,
      lastError: bot.lastError ?? null,
    })),
    standings,
    matches,
    totals,
    errors: {
      runner: logger.runnerErrors,
      unexpectedHttpCount: unexpectedHttp.length,
      httpErrorSummary,
      serverLogPatterns,
    },
    httpErrors: unexpectedHttp,
    logs: {
      runDir: logger.runDir,
      events: logger.eventsPath,
      human: logger.humanPath,
      httpErrors: logger.httpErrorsPath,
      devServer: logger.serverLogPath,
      serverErrors: logger.serverErrorsPath,
      status: logger.statusPath,
      summaryJson: summaryJsonPath,
      summaryText: summaryTxtPath,
    },
  }
  fs.writeFileSync(summaryJsonPath, `${JSON.stringify(summary, null, 2)}\n`)
  const summaryText = renderSummaryText(summary)
  fs.writeFileSync(summaryTxtPath, summaryText)
  logger.event('run_summary', {
    summaryJsonPath,
    summaryTextPath: summaryTxtPath,
    totals,
    finalizedAt: summary.schedule.finalizedAt,
    runnerErrorCount: logger.runnerErrors.length,
    unexpectedHttpCount: unexpectedHttp.length,
    serverLogPatternCount: serverLogPatterns.length,
  })
  const ok =
    Boolean(summary.schedule.finalizedAt) &&
    totals.open === 0 &&
    logger.runnerErrors.length === 0 &&
    unexpectedHttp.length === 0
  return { summary, summaryText, ok }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    process.stdout.write(usage())
    return
  }
  if (!options.create && !options.arenaId) {
    throw new Error('Provide --create or --arena-id <uuid>')
  }
  if (options.create && options.arenaId) {
    throw new Error('Use either --create or --arena-id, not both')
  }
  if (options.bots < 2) throw new Error('--bots must be at least 2')
  if (options.pollMs < 100) throw new Error('--poll-ms must be at least 100')
  if (options.engine !== 'stockfish' && options.engine !== 'scripted') {
    throw new Error('--engine must be either stockfish or scripted')
  }
  const botPassword = options.botPassword || envValue('ARENA_BOT_PASSWORD') || 'ArenaBot-local-2026'
  const botNames = String(options.botNames ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
  if (botNames.length > 0) options.bots = botNames.length
  options.arenaIdForRun = options.arenaId || ''

  const runStartedAt = Date.now()
  const stamp = timestampForDir(new Date(runStartedAt))
  const labelSuffix = options.runLabel ? `-${options.runLabel.replace(/[^a-zA-Z0-9_-]+/g, '-')}` : ''
  const runId = `${stamp}${labelSuffix}`
  const runDir = path.join(options.logDir, runId)
  const logger = new RunLogger(runDir)
  logger.event('run_start', {
    runId,
    create: options.create,
    requestedArenaId: options.arenaId || null,
    title: options.title,
    category: options.category,
    timeControlMs: options.timeControlMs,
    incrementMs: options.incrementMs,
    durationSeconds: options.durationSeconds,
    startDelaySeconds: options.startDelaySeconds,
    botCount: options.bots,
    botPrefix: options.botPrefix,
    botNames: botNames.length > 0 ? botNames : null,
    engine: options.engine,
    stockfishPath: options.engine === 'stockfish' ? (options.stockfishPath || defaultStockfishPath()) : null,
    pollMs: options.pollMs,
    thinkMs: options.thinkMs,
    statusIntervalMs: options.statusIntervalMs,
    baseUrl: options.baseUrl,
    serverLog: options.serverLog,
    logDir: runDir,
  })

  const dbWatcher = new DevLogWatcher({ logger, file: options.serverLog })
  dbWatcher.start()
  const http = new HttpSession({ baseUrl: options.baseUrl, logger })
  const runState = { stopAt: null, interrupted: false, statusInFlight: false }
  process.on('SIGINT', () => {
    if (runState.interrupted) return
    runState.interrupted = true
    logger.warn('SIGINT received; stopping bots')
    if (runState.stopAt === null || runState.stopAt > Date.now()) runState.stopAt = Date.now()
  })
  process.on('SIGTERM', () => {
    if (runState.interrupted) return
    runState.interrupted = true
    logger.warn('SIGTERM received; stopping bots')
    if (runState.stopAt === null || runState.stopAt > Date.now()) runState.stopAt = Date.now()
  })

  let statusTimer = null
  const engines = []
  try {
    const bots = []
    const stockfishLevels = options.engine === 'stockfish' ? parseStockfishLevels(options.stockfishLevels) : []
    const stockfishPath = options.stockfishPath || defaultStockfishPath()
    const levelOccurrences = new Map()
    for (let index = 0; index < options.bots; index += 1) {
      let username = botNames[index] ?? ''
      let skill = null
      let movetimeMs = null
      if (options.engine === 'stockfish') {
        skill = levelForBot(index, options.bots, stockfishLevels)
        const seen = (levelOccurrences.get(skill) ?? 0) + 1
        levelOccurrences.set(skill, seen)
        username = username || `${options.botPrefix}-L${skill}${seen > 1 ? `-${seen}` : ''}`
        movetimeMs = options.thinkMs > 0 ? options.thinkMs : stockfishMovetimeFor(skill)
      }
      const account = await authenticateBot(http, logger, options, index, botPassword, username || undefined)
      let engine = null
      if (options.engine === 'stockfish') {
        engine = new StockfishEngine({
          binaryPath: stockfishPath,
          skill,
          movetimeMs,
          name: account.username,
        })
        await engine.start()
        engines.push(engine)
        logger.event('bot_engine_ready', {
          bot: account.username,
          engine: 'stockfish',
          skill,
          movetimeMs,
          binaryPath: stockfishPath,
        })
        logger.info(`${account.username} stockfish ready (skill ${skill}, ${movetimeMs}ms)`)
      }
      bots.push({
        ...account,
        engine,
        level: skill,
        phase: 'idle',
        match: null,
        snapshotVersion: null,
        lastSnapshotStatus: null,
        lastStandings: [],
        lastError: null,
        stats: { games: 0, wins: 0, draws: 0, losses: 0, voids: 0 },
      })
    }

    let arena
    if (options.create) {
      arena = await createArena(http, logger, options)
    } else {
      arena = await fetchPublicArena(http, logger, options.arenaId)
    }
    if (!arena?.id) throw new Error('Arena payload did not include an id')
    const arenaId = arena.id
    options.arenaIdForRun = arenaId
    fs.writeFileSync(path.join(runDir, 'arena.json'), `${JSON.stringify(arena, null, 2)}\n`)
    logger.event('arena_ready', {
      arenaId,
      title: arena.title,
      category: arena.category,
      timeControlMs: arena.timeControlMs,
      incrementMs: arena.incrementMs,
      startsAt: arena.startsAt,
      endsAt: arena.endsAt,
      status: arena.status,
      isPublished: arena.isPublished,
    })
    logger.info(`arena ready: ${arena.title} (${arenaId})`, {
      startsAt: arena.startsAt,
      endsAt: arena.endsAt,
      status: arena.status,
    })

    if (arena.status === 'finished' || arena.status === 'cancelled') {
      throw new Error(`Arena ${arenaId} is already ${arena.status}`)
    }
    const startAt = Date.parse(arena.startsAt)
    let stopAt = Date.parse(arena.endsAt)
    runState.stopAt = stopAt
    if (!Number.isFinite(startAt) || !Number.isFinite(stopAt) || stopAt <= startAt) {
      throw new Error('Arena has an invalid schedule')
    }
    const ctx = {
      http,
      logger,
      options,
      arenaId,
      bots,
      arena: { ...arena, status: arena.status },
      startAt,
      stopAt,
      runStartedAt,
      runId,
      runState,
    }
    if (Date.now() < startAt) {
      logger.info('waiting for arena start', { startsAt: arena.startsAt, waitMs: startAt - Date.now() })
      while (Date.now() < startAt && !runState.interrupted) {
        await sleep(Math.min(250, startAt - Date.now()))
      }
    }
    if (runState.interrupted) throw new Error('Interrupted before arena start')
    await sleep(250)
    logger.event('arena_started', {
      arenaId,
      startedAt: new Date().toISOString(),
      scheduledStart: arena.startsAt,
      scheduledEnd: arena.endsAt,
    })
    logger.info('arena started; launching bots', { bots: bots.length, endsAt: arena.endsAt })

    statusTimer = setInterval(() => {
      if (runState.statusInFlight) return
      runState.statusInFlight = true
      collectStatus(ctx).catch((error) => {
        runState.statusInFlight = false
        logger.error('status_collect', error)
      })
    }, options.statusIntervalMs)
    if (typeof statusTimer.unref === 'function') statusTimer.unref()

    await collectStatus(ctx)
    await Promise.allSettled(bots.map((bot) => runBot(ctx, bot)))
    if (statusTimer) clearInterval(statusTimer)
    statusTimer = null
    runState.stopAt = stopAt
    logger.event('arena_end_reached', {
      arenaId,
      at: new Date().toISOString(),
      interrupted: runState.interrupted,
    })
    logger.info('arena end reached; finalizing and collecting summary', { arenaId })

    const { summary, summaryText, ok } = await finalizeRun(ctx, logger, dbWatcher)
    process.stdout.write(`\n${summaryText}`)
    if (!ok) {
      process.exitCode = 1
      return
    }
  } catch (error) {
    logger.error('run_fatal', error)
    dbWatcher.stop()
    throw error
  } finally {
    if (statusTimer) clearInterval(statusTimer)
    for (const engine of engines) engine.close()
  }
}

main().catch((error) => {
  console.error(serializeError(error).message)
  process.exit(1)
})
