import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const reportDir = process.argv[2] || 'tests/load/reports'

let files
try {
  files = readdirSync(reportDir).filter((name) => /^\d+rps-summary\.json$/.test(name))
} catch {
  console.error(`No report directory at ${reportDir}. Run tests/load/run.sh first.`)
  process.exit(1)
}

if (files.length === 0) {
  console.error(`No *-summary.json files in ${reportDir}. Run tests/load/run.sh first.`)
  process.exit(1)
}

function readResources(targetRps) {
  const path = join(reportDir, `${targetRps}rps-resources.json`)
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')).summary ?? null
  } catch {
    return null
  }
}

const rows = files
  .map((name) => {
    const report = JSON.parse(readFileSync(join(reportDir, name), 'utf8'))
    return { name, ...report, resources: readResources(report.targetRps) }
  })
  .sort((left, right) => left.targetRps - right.targetRps)

const ms = (value) => (typeof value === 'number' ? `${value.toFixed(0)}ms` : 'n/a')
const pct = (value) => `${(Number(value) * 100).toFixed(2)}%`
const mark = (value) => (value ? 'PASS' : 'FAIL')
const num = (value, suffix = '') =>
  typeof value === 'number' ? `${Number(value).toFixed(1)}${suffix}` : 'n/a'
const dockerCpu = (resources, prefix) => {
  if (!resources?.docker) return null
  const entry = Object.entries(resources.docker).find(([name]) => name.includes(prefix))
  return entry?.[1]?.cpuPctPeak ?? null
}

console.log('')
console.log(
  '| Target RPS | Requests | Actual RPS | p95 | p99 | Error rate | CPU peak | RSS peak | PG active | DB CPU | REST CPU | p95<500 | p99<1000 | errors<1% | Overall |',
)
console.log(
  '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|:---:|:---:|:---:|',
)
for (const row of rows) {
  const resources = row.resources
  console.log(
    `| ${row.targetRps} | ${row.requests} | ${Number(row.actualRequestRate).toFixed(2)} | ` +
      `${ms(row.latencyMs.p95)} | ${ms(row.latencyMs.p99)} | ${pct(row.errorRate)} | ` +
      `${num(resources?.server?.cpuPctPeak, '%')} | ${num(resources?.server?.rssMbPeak, 'MB')} | ` +
      `${resources?.postgres?.activePeak ?? 'n/a'} | ${num(dockerCpu(resources, 'supabase_db_'), '%')} | ` +
      `${num(dockerCpu(resources, 'supabase_rest_'), '%')} | ` +
      `${mark(row.thresholds['p(95)<500'])} | ${mark(row.thresholds['p(99)<1000'])} | ` +
      `${mark(row.thresholds['rate<0.01'])} | ${mark(row.passed)} |`,
  )
}

const bodyChecked = rows.filter((row) => row.bodyChecks?.enabled)
if (bodyChecked.length > 0) {
  console.log('')
  for (const row of bodyChecked) {
    console.log(
      `${row.targetRps} RPS body checks: ${row.bodyChecks.failures} failed of ${row.requests} requests`,
    )
  }
}

const notes = rows.filter((row) => row.note)
if (notes.length > 0) {
  console.log('')
  for (const row of notes) {
    console.log(`${row.targetRps} RPS: ${row.note}`)
  }
}

const failed = rows.filter((row) => !row.passed)
if (failed.length > 0) {
  console.log('')
  console.log(`Threshold failures: ${failed.map((row) => `${row.targetRps} RPS`).join(', ')}`)
  process.exit(1)
}

console.log('')
console.log('All threshold checks passed.')
