import { readdirSync, readFileSync } from 'node:fs'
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

const rows = files
  .map((name) => {
    const report = JSON.parse(readFileSync(join(reportDir, name), 'utf8'))
    return { name, ...report }
  })
  .sort((left, right) => left.targetRps - right.targetRps)

const ms = (value) => (typeof value === 'number' ? `${value.toFixed(0)}ms` : 'n/a')
const pct = (value) => `${(Number(value) * 100).toFixed(2)}%`
const mark = (value) => (value ? 'PASS' : 'FAIL')

console.log('')
console.log('| Target RPS | Requests | Actual RPS | p95 | p99 | Error rate | p95<500 | p99<1000 | errors<1% | Overall |')
console.log('|---:|---:|---:|---:|---:|---:|:---:|:---:|:---:|:---:|')
for (const row of rows) {
  console.log(
    `| ${row.targetRps} | ${row.requests} | ${Number(row.actualRequestRate).toFixed(2)} | ` +
      `${ms(row.latencyMs.p95)} | ${ms(row.latencyMs.p99)} | ${pct(row.errorRate)} | ` +
      `${mark(row.thresholds['p(95)<500'])} | ${mark(row.thresholds['p(99)<1000'])} | ` +
      `${mark(row.thresholds['rate<0.01'])} | ${mark(row.passed)} |`,
  )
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
