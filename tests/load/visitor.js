import http from 'k6/http'
import { sleep } from 'k6'
import { Counter, Trend } from 'k6/metrics'

/**
 * Anonymous visitor, no game:
 *
 *   home -> another player's profile -> club ranking -> leave
 *
 * The pages on this site are client components, so a plain HTTP GET only
 * receives the shell. The data work happens in the API calls the page makes
 * after hydration; those are requested explicitly here, otherwise this test
 * would measure HTML rendering and almost no database load.
 *
 * No POST is sent. In particular /api/profile/views is only fired by a
 * signed-in viewer, so an anonymous visitor does not write a view row.
 */

const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '')
const PROFILE_LIST = (__ENV.PROFILE_USERNAMES || '')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean)
const PROFILE_USERNAME = (__ENV.PROFILE_USERNAME || '').trim() || PROFILE_LIST[0] || ''
const PROFILE_TARGETS =
  PROFILE_LIST.length > 0 ? PROFILE_LIST : PROFILE_USERNAME ? [PROFILE_USERNAME] : []
const BODY_CHECKS = __ENV.BODY_CHECKS === '1'
const TARGET_RPS = Number(__ENV.TARGET_RPS || 10)
const DURATION = __ENV.DURATION || '2m'
const REPORT_DIR = (__ENV.REPORT_DIR || 'tests/load/reports').replace(/\/+$/, '')
const ALLOW_NON_LOCAL = __ENV.ALLOW_NON_LOCAL === '1'
const BODY_CHECK_FAILED = new Counter('body_check_failed')

// home, profile page, profile overview, profile rating, leaderboard page, leaderboard API
const REQUESTS_PER_ITERATION = 6
const STEP_METRIC_NAMES = {
  home: 'step_home_duration',
  profile: 'step_profile_duration',
  'profile-overview': 'step_profile_overview_duration',
  'profile-rating': 'step_profile_rating_duration',
  leaderboard: 'step_leaderboard_duration',
  'leaderboard-api': 'step_leaderboard_api_duration',
}
const STEP_METRICS = {}
for (const [step, name] of Object.entries(STEP_METRIC_NAMES)) {
  STEP_METRICS[step] = new Trend(name, true)
}
const ITERATIONS_PER_MINUTE = Math.round((TARGET_RPS * 60) / REQUESTS_PER_ITERATION)
const ITERATION_RATE = ITERATIONS_PER_MINUTE / 60
const ACTUAL_RPS = (ITERATIONS_PER_MINUTE * REQUESTS_PER_ITERATION) / 60

// Each iteration holds a VU for five 2-5s think times. The 26s budget covers
// the slow end of that range plus request time, so constant-arrival-rate does
// not silently drop arrivals for lack of a free VU.
const PRE_ALLOCATED_VUS = Math.max(20, Math.ceil(ITERATION_RATE * 26) + 10)
const MAX_VUS = Math.max(100, PRE_ALLOCATED_VUS * 2)

const DURATION_SECONDS = (() => {
  const parts = String(DURATION).match(/(\d+(?:\.\d+)?)(ms|s|m|h)/g) ?? []
  const seconds = parts.reduce((total, part) => {
    const match = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(part)
    if (!match) return total
    const value = Number(match[1])
    const unit = match[2]
    return total + (unit === 'ms' ? value / 1000 : unit === 's' ? value : unit === 'm' ? value * 60 : value * 3600)
  }, 0)
  return seconds > 0 ? seconds : 120
})()

function targetHost() {
  const match = /^https?:\/\/([^/?#]+)/i.exec(BASE_URL)
  if (!match) {
    throw new Error(`BASE_URL must start with http:// or https://: ${BASE_URL}`)
  }
  const authority = match[1]
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']')
    if (end < 0) throw new Error(`BASE_URL has an invalid IPv6 host: ${BASE_URL}`)
    return authority.slice(1, end).toLowerCase()
  }
  return authority.split(':')[0].toLowerCase()
}

function assertSafeTarget() {
  const host = targetHost()
  const productionHosts = new Set([
    'chillichess.ir',
    'www.chillichess.ir',
    '193.176.243.70',
  ])

  if (productionHosts.has(host) || host.endsWith('.chillichess.ir')) {
    throw new Error(
      `Refusing to load-test production (${host}). Use a staging or local URL.`,
    )
  }

  const isLocal =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local')
  const isPrivate =
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)

  if (!isLocal && !isPrivate && !ALLOW_NON_LOCAL) {
    throw new Error(
      `Refusing non-local target ${host}. Set ALLOW_NON_LOCAL=1 only for a staging host.`,
    )
  }
}

function checkSetup(name, url) {
  const response = http.get(url, {
    headers: { 'User-Agent': 'chillichess-loadtest/1.0 (staging)' },
    tags: { phase: 'setup' },
  })
  if (response.status !== 200) {
    throw new Error(`Setup check ${name} failed: HTTP ${response.status} from ${url}`)
  }
  return response
}

export function setup() {
  assertSafeTarget()

  if (PROFILE_TARGETS.length === 0) {
    throw new Error('PROFILE_USERNAME or PROFILE_USERNAMES is required; run tests/load/seed.sh first.')
  }
  if (!Number.isFinite(TARGET_RPS) || TARGET_RPS <= 0) {
    throw new Error(`TARGET_RPS must be a positive number, got ${__ENV.TARGET_RPS}`)
  }

  const first = encodeURIComponent(PROFILE_TARGETS[0])
  const home = `${BASE_URL}/`
  const profilePage = `${BASE_URL}/profile/${first}`
  const overview = `${BASE_URL}/api/profile?action=friends&username=${first}&viewer=loadtest_visitor`
  const rating = `${BASE_URL}/api/profile/rating?username=${first}`
  const leaderboardPage = `${BASE_URL}/clubs`
  const leaderboardApi = `${BASE_URL}/api/clubs`

  checkSetup('home', home)
  checkSetup('profile page', profilePage)
  checkSetup('profile overview', overview)
  checkSetup('leaderboard page', leaderboardPage)
  checkSetup('leaderboard API', leaderboardApi)

  // Every target is checked once: a profile that was never seeded returns no
  // rating, and the rating route then does no category work at all. Without this
  // loop a partially seeded list would silently make the test cheaper.
  for (const target of PROFILE_TARGETS) {
    const response = checkSetup(
      `profile rating ${target}`,
      `${BASE_URL}/api/profile/rating?username=${encodeURIComponent(target)}`,
    )
    const payload = response.json()
    if (!payload || typeof payload.rating !== 'number') {
      throw new Error(
        `Profile ${target} is not seeded with a rating. Run tests/load/seed.sh.`,
      )
    }
    if (BODY_CHECKS && (!Array.isArray(payload.categories) || payload.categories.length === 0)) {
      throw new Error(
        `Profile ${target} has no category history. Run tests/load/seed.sh.`,
      )
    }
  }

  return {
    baseUrl: BASE_URL,
    profile: PROFILE_USERNAME,
    profiles: PROFILE_TARGETS.length,
    bodyChecks: BODY_CHECKS,
    targetRps: TARGET_RPS,
    actualRps: ACTUAL_RPS,
    startedAt: new Date().toISOString(),
  }
}

export const options = {
  // Setup reads the profile-rating body to prove the target is seeded. The
  // load loop opts out per request with responseType: 'none' instead.
  discardResponseBodies: false,
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    [`visitor_${TARGET_RPS}rps`]: {
      executor: 'constant-arrival-rate',
      rate: ITERATIONS_PER_MINUTE,
      timeUnit: '1m',
      duration: DURATION,
      preAllocatedVUs: PRE_ALLOCATED_VUS,
      maxVUs: MAX_VUS,
      gracefulStop: '30s',
      tags: { scenario: `visitor_${TARGET_RPS}rps` },
    },
  },
  thresholds: {
    'http_req_duration{phase:load}': ['p(95)<500', 'p(99)<1000'],
    'http_req_failed{phase:load}': ['rate<0.01'],
    ...(BODY_CHECKS ? { body_check_failed: ['count<1'] } : {}),
  },
}

const HEADERS = {
  'User-Agent': 'chillichess-loadtest/1.0 (staging)',
  Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
}

function visit(step, url, kind, validate) {
  const response = http.get(url, {
    headers: HEADERS,
    // Body checks are a correctness mode, not a load mode: reading 12k JSON
    // bodies in the k6 process would measure k6's parser as much as the server.
    ...(BODY_CHECKS ? {} : { responseType: 'none' }),
    tags: { step, kind, phase: 'load' },
  })
  STEP_METRICS[step].add(response.timings.duration)

  if (!BODY_CHECKS) return
  let ok = response.status === 200
  if (ok && validate) {
    try {
      ok = validate(response.json()) === true
    } catch {
      ok = false
    }
  }
  if (!ok) BODY_CHECK_FAILED.add(1, { step })
}

function think() {
  sleep(2 + Math.random() * 3)
}

export default function () {
  const target = PROFILE_TARGETS[Math.floor(Math.random() * PROFILE_TARGETS.length)]
  const profile = encodeURIComponent(target)

  visit('home', `${BASE_URL}/`, 'page')
  think()

  visit('profile', `${BASE_URL}/profile/${profile}`, 'page')
  think()

  visit(
    'profile-overview',
    `${BASE_URL}/api/profile?action=friends&username=${profile}&viewer=loadtest_visitor`,
    'api',
    (body) => typeof body?.username === 'string',
  )
  think()

  visit(
    'profile-rating',
    `${BASE_URL}/api/profile/rating?username=${profile}`,
    'api',
    (body) =>
      typeof body?.rating === 'number' &&
      Array.isArray(body?.categories) &&
      body.categories.length > 0,
  )
  think()

  visit('leaderboard', `${BASE_URL}/clubs`, 'page')
  think()

  visit(
    'leaderboard-api',
    `${BASE_URL}/api/clubs`,
    'api',
    (body) => Array.isArray(body?.clubs),
  )
}

function formatMs(value) {
  return typeof value === 'number' ? `${value.toFixed(0)}ms` : 'n/a'
}

function thresholdOk(metric, key) {
  return metric?.thresholds?.[key]?.ok === true
}

export function handleSummary(data) {
  const durationMetric =
    data.metrics['http_req_duration{phase:load}'] ?? data.metrics.http_req_duration
  const failedMetric =
    data.metrics['http_req_failed{phase:load}'] ?? data.metrics.http_req_failed
  const duration = durationMetric?.values ?? {}
  const failed = failedMetric?.values ?? {}
  const requests = data.metrics.http_reqs?.values ?? {}
  const iterations = data.metrics.iterations?.values ?? {}

  const scenarioIterations = iterations.count ?? 0
  const noIterations = scenarioIterations === 0
  const scenarioRequests = noIterations
    ? 0
    : Math.max(0, (requests.count ?? 0) - REQUESTS_PER_ITERATION)
  const actualRequestRate = scenarioRequests / DURATION_SECONDS

  const stepLatency = {}
  for (const [step, name] of Object.entries(STEP_METRIC_NAMES)) {
    const values = data.metrics[name]?.values ?? {}
    stepLatency[step] = {
      p95: values['p(95)'] ?? null,
      p99: values['p(99)'] ?? null,
      max: values.max ?? null,
    }
  }
  const slowestStep = Object.entries(stepLatency).sort(
    (a, b) => (b[1].p99 ?? 0) - (a[1].p99 ?? 0),
  )[0]

  const p95Ok = !noIterations && thresholdOk(durationMetric, 'p(95)<500')
  const p99Ok = !noIterations && thresholdOk(durationMetric, 'p(99)<1000')
  const errorsOk = !noIterations && thresholdOk(failedMetric, 'rate<0.01')
  const bodyFailures = data.metrics.body_check_failed?.values?.count ?? 0
  const bodyOk = !BODY_CHECKS || (!noIterations && bodyFailures === 0)
  const passed = p95Ok && p99Ok && errorsOk && bodyOk

  const summary = {
    targetRps: TARGET_RPS,
    actualRps: ACTUAL_RPS,
    duration: DURATION,
    baseUrl: BASE_URL,
    profile: PROFILE_USERNAME,
    profiles: PROFILE_TARGETS.length,
    requestsPerIteration: REQUESTS_PER_ITERATION,
    iterationsPerMinute: ITERATIONS_PER_MINUTE,
    durationSeconds: DURATION_SECONDS,
    iterations: scenarioIterations,
    requests: scenarioRequests,
    totalRequestsIncludingSetup: requests.count ?? 0,
    actualRequestRate,
    // k6's own rate covers the whole run including gracefulStop, so it is always
    // lower than the requested rate. actualRequestRate above is the load window.
    k6MeasuredRateIncludingGracefulStop: requests.rate ?? 0,
    errorRate: failed.rate ?? 0,
    bodyChecks: {
      enabled: BODY_CHECKS,
      failures: bodyFailures,
    },
    latencyMs: {
      avg: duration.avg ?? null,
      p90: duration['p(90)'] ?? null,
      p95: duration['p(95)'] ?? null,
      p99: duration['p(99)'] ?? null,
      max: duration.max ?? null,
    },
    stepLatencyMs: stepLatency,
    thresholds: {
      'p(95)<500': p95Ok,
      'p(99)<1000': p99Ok,
      'rate<0.01': errorsOk,
      ...(BODY_CHECKS ? { 'body checks': bodyOk } : {}),
    },
    passed,
    note: noIterations ? 'no iterations executed; setup failed or every arrival was dropped' : null,
    startedAt: new Date().toISOString(),
  }

  const lines = [
    '',
    `visitor load test: ${TARGET_RPS} HTTP req/s for ${DURATION} against ${BASE_URL}`,
    `profiles: ${PROFILE_TARGETS.length}  requests/visit: ${REQUESTS_PER_ITERATION}  actual: ${ACTUAL_RPS.toFixed(2)} req/s`,
    `requests: ${summary.requests} scenario, ${summary.totalRequestsIncludingSetup} total incl. setup (${summary.actualRequestRate.toFixed(2)}/s during the ${DURATION_SECONDS}s window)`,
    `p95: ${formatMs(duration['p(95)'])}  ${p95Ok ? 'PASS' : 'FAIL'} (target < 500ms)`,
    `p99: ${formatMs(duration['p(99)'])}  ${p99Ok ? 'PASS' : 'FAIL'} (target < 1000ms)`,
    `errors: ${(summary.errorRate * 100).toFixed(2)}%  ${errorsOk ? 'PASS' : 'FAIL'} (target < 1%)`,
    ...(BODY_CHECKS
      ? [
          `body checks: ${bodyFailures} failed  ${bodyOk ? 'PASS' : 'FAIL'} (target 0)`,
        ]
      : []),
    `slowest step: ${slowestStep?.[0] ?? 'n/a'} p99 ${formatMs(slowestStep?.[1]?.p99)}`,
    `step p99: ${Object.entries(stepLatency)
      .map(([step, values]) => `${step} ${formatMs(values.p99)}`)
      .join('  ')}`,
    `overall: ${passed ? 'PASS' : 'FAIL'}`,
    '',
  ]

  return {
    [`${REPORT_DIR}/${TARGET_RPS}rps-summary.json`]: JSON.stringify(summary, null, 2),
    stdout: lines.join('\n'),
  }
}
