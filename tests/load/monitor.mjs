import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Samples the server and the database while k6 runs, so a latency number can be
 * read next to the resource it was produced under. Without this a fast run and a
 * saturated run look the same in the report.
 *
 * CPU is computed from `ps` cumulative cputime deltas: `%cpu` there is a
 * lifetime average and would flatten every spike.
 */

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '')
const REPORT_DIR = (process.env.REPORT_DIR || 'tests/load/reports').replace(/\/+$/, '')
const RATE = process.env.RATE || 'unknown'
const SAMPLE_MS = Number(process.env.SAMPLE_MS || 2000)
const DOCKER_EVERY_MS = Number(process.env.DOCKER_EVERY_MS || 10000)
const DB_URL = process.env.SUPABASE_DB_URL || ''
const MONITOR_DOCKER = process.env.MONITOR_DOCKER !== '0'

const startedAt = Date.now()
const nodeSamples = []
const dbSamples = []
const dockerSamples = []
let serverPids = []
let lastCpu = null
let lastDockerAt = 0
let timer = null
let stopping = false

function resolvePort() {
  const url = new URL(BASE_URL)
  if (url.port) return Number(url.port)
  return url.protocol === 'https:' ? 443 : 80
}

function listeningPids() {
  try {
    const output = execFileSync(
      'lsof',
      ['-nP', `-iTCP:${resolvePort()}`, '-sTCP:LISTEN', '-t'],
      { encoding: 'utf8' },
    )
    return [...new Set(output.split('\n').map((line) => line.trim()).filter(Boolean))]
  } catch {
    return []
  }
}

function parseCpuTime(value) {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(value.trim())
  if (!match) return null
  const days = Number(match[1] ?? 0)
  const hours = Number(match[2] ?? 0)
  const minutes = Number(match[3] ?? 0)
  const seconds = Number(match[4] ?? 0)
  return days * 86400 + hours * 3600 + minutes * 60 + seconds
}

function sampleNode() {
  if (serverPids.length === 0) serverPids = listeningPids()
  if (serverPids.length === 0) return
  try {
    const output = execFileSync(
      'ps',
      ['-o', 'time=', '-o', 'rss=', '-p', serverPids.join(',')],
      { encoding: 'utf8' },
    )
    let cpuSeconds = 0
    let rssKb = 0
    let rows = 0
    for (const line of output.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const [time, rss] = trimmed.split(/\s+/)
      const parsed = parseCpuTime(time)
      if (parsed === null) continue
      cpuSeconds += parsed
      rssKb += Number(rss || 0)
      rows += 1
    }
    if (rows === 0) return
    const at = Date.now()
    const sample = { at, cpuSeconds, rssMb: rssKb / 1024 }
    if (lastCpu) {
      const wallSeconds = (at - lastCpu.at) / 1000
      if (wallSeconds > 0) {
        sample.cpuPct = ((cpuSeconds - lastCpu.cpuSeconds) / wallSeconds) * 100
      }
    }
    lastCpu = sample
    nodeSamples.push(sample)
  } catch {
    // The process may have exited between discovery and sampling; keep the rest.
  }
}

function sampleDb() {
  if (!DB_URL) return
  const sql =
    "select count(*) filter (where state='active' and pid <> pg_backend_pid())," +
    " count(*) filter (where state='idle' and pid <> pg_backend_pid())," +
    " count(*) filter (where state='active' and wait_event_type is not null and pid <> pg_backend_pid())," +
    ' count(*) filter (where pid <> pg_backend_pid())' +
    " from pg_stat_activity where datname = current_database()"
  try {
    const output = execFileSync(
      'psql',
      [DB_URL, '-At', '-F', '|', '-c', sql],
      { encoding: 'utf8', timeout: 5000 },
    ).trim()
    const [active, idle, waiting, total] = output.split('|').map(Number)
    if ([active, idle, waiting, total].every(Number.isFinite)) {
      dbSamples.push({ at: Date.now(), active, idle, waiting, total })
    }
  } catch {
    // A connection error is worth skipping a sample for, not stopping the run.
  }
}

function dockerNames() {
  if (!MONITOR_DOCKER) return []
  try {
    const output = execFileSync('docker', ['ps', '--format', '{{.Names}}'], {
      encoding: 'utf8',
      timeout: 5000,
    })
    return output
      .split('\n')
      .map((line) => line.trim())
      .filter((name) => /^supabase_(db|rest)_/.test(name))
  } catch {
    return []
  }
}

let dockerTargets = null
function sampleDocker() {
  if (!MONITOR_DOCKER) return
  if (dockerTargets === null) dockerTargets = dockerNames()
  if (dockerTargets.length === 0) return
  try {
    const output = execFileSync(
      'docker',
      [
        'stats',
        '--no-stream',
        '--format',
        '{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}',
        ...dockerTargets,
      ],
      { encoding: 'utf8', timeout: 10000 },
    )
    for (const line of output.split('\n')) {
      const [name, cpuRaw, memRaw] = line.trim().split('|')
      if (!name) continue
      const cpuPct = Number((cpuRaw || '').replace('%', ''))
      const memMb = /^([\d.]+)([KMG]i?B)/i.exec(memRaw || '')
        ? (() => {
            const match = /^([\d.]+)([KMG]i?B)/i.exec(memRaw)
            const value = Number(match[1])
            const unit = match[2].toUpperCase()
            if (unit.startsWith('K')) return value / 1024
            if (unit.startsWith('G')) return value * 1024
            return value
          })()
        : null
      if (Number.isFinite(cpuPct) || memMb !== null) {
        dockerSamples.push({
          at: Date.now(),
          name,
          cpuPct: Number.isFinite(cpuPct) ? cpuPct : null,
          memMb,
        })
      }
    }
  } catch {
    // Docker may stop answering under load; missing samples are visible as such.
  }
}

function peak(values) {
  if (values.length === 0) return null
  return Math.max(...values)
}

function average(values) {
  if (values.length === 0) return null
  return values.reduce((total, value) => total + value, 0) / values.length
}

function round(value, digits = 2) {
  return value === null ? null : Number(value.toFixed(digits))
}

function summarizeDocker() {
  const per = {}
  for (const sample of dockerSamples) {
    if (!per[sample.name]) per[sample.name] = []
    per[sample.name].push(sample)
  }
  const result = {}
  for (const [name, samples] of Object.entries(per)) {
    result[name] = {
      cpuPctPeak: round(peak(samples.map((sample) => sample.cpuPct).filter(Number.isFinite))),
      cpuPctAvg: round(average(samples.map((sample) => sample.cpuPct).filter(Number.isFinite))),
      memMbPeak: round(peak(samples.map((sample) => sample.memMb).filter(Number.isFinite))),
      samples: samples.length,
    }
  }
  return result
}

function finish(exitCode = 0) {
  if (stopping) return
  stopping = true
  if (timer) clearInterval(timer)
  try {
    sampleNode()
  } catch {}
  const cpuValues = nodeSamples.map((sample) => sample.cpuPct).filter(Number.isFinite)
  const rssValues = nodeSamples.map((sample) => sample.rssMb).filter(Number.isFinite)
  const summary = {
    rate: RATE,
    baseUrl: BASE_URL,
    reportDir: REPORT_DIR,
    startedAt: new Date(startedAt).toISOString(),
    endedAt: new Date().toISOString(),
    durationSeconds: (Date.now() - startedAt) / 1000,
    serverPids: serverPids.map(Number),
    sampleIntervalMs: SAMPLE_MS,
    server: {
      cpuPctPeak: round(peak(cpuValues)),
      cpuPctAvg: round(average(cpuValues)),
      rssMbPeak: round(peak(rssValues)),
      rssMbAvg: round(average(rssValues)),
      samples: nodeSamples.length,
    },
    postgres: {
      activePeak: peak(dbSamples.map((sample) => sample.active)),
      totalPeak: peak(dbSamples.map((sample) => sample.total)),
      waitingPeak: peak(dbSamples.map((sample) => sample.waiting)),
      samples: dbSamples.length,
    },
    docker: summarizeDocker(),
    note:
      serverPids.length === 0
        ? 'server PID not found on the BASE_URL port; node CPU/RSS were not sampled'
        : null,
  }
  mkdirSync(REPORT_DIR, { recursive: true })
  const path = join(REPORT_DIR, `${RATE}rps-resources.json`)
  writeFileSync(
    path,
    JSON.stringify({ summary, nodeSamples, dbSamples, dockerSamples }, null, 2),
  )
  console.log(
    `resources ${RATE}rps: cpu peak ${summary.server.cpuPctPeak ?? 'n/a'}% ` +
      `avg ${summary.server.cpuPctAvg ?? 'n/a'}%, rss peak ${summary.server.rssMbPeak ?? 'n/a'}MB, ` +
      `pg active peak ${summary.postgres.activePeak ?? 'n/a'}, total ${summary.postgres.totalPeak ?? 'n/a'}`,
  )
  process.exit(exitCode)
}

process.on('SIGTERM', () => finish(0))
process.on('SIGINT', () => finish(0))

serverPids = listeningPids()
if (serverPids.length === 0) {
  console.warn(`monitor: no listener on ${BASE_URL}; waiting for one`)
}
sampleNode()
sampleDb()
sampleDocker()

timer = setInterval(() => {
  sampleNode()
  sampleDb()
  if (Date.now() - lastDockerAt >= DOCKER_EVERY_MS) {
    lastDockerAt = Date.now()
    sampleDocker()
  }
}, SAMPLE_MS)
