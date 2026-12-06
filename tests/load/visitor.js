import http from 'k6/http'
import { sleep } from 'k6'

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
const PROFILE_USERNAME = (__ENV.PROFILE_USERNAME || '').trim()
const TARGET_RPS = Number(__ENV.TARGET_RPS || 10)
const DURATION = __ENV.DURATION || '2m'
const REPORT_DIR = (__ENV.REPORT_DIR || 'tests/load/reports').replace(/\/+$/, '')
const ALLOW_NON_LOCAL = __ENV.ALLOW_NON_LOCAL === '1'

// home, profile page, profile overview, profile rating, leaderboard page, leaderboard API
const REQUESTS_PER_ITERATION = 6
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

  if (!PROFILE_USERNAME) {
    throw new Error('PROFILE_USERNAME is required; run tests/load/seed.sh first.')
  }
  if (!Number.isFinite(TARGET_RPS) || TARGET_RPS <= 0) {
    throw new Error(`TARGET_RPS must be a positive number, got ${__ENV.TARGET_RPS}`)
  }

  const profile = encodeURIComponent(PROFILE_USERNAME)
  const home = `${BASE_URL}/`
  const profilePage = `${BASE_URL}/profile/${profile}`
  const overview = `${BASE_URL}/api/profile?action=friends&username=${profile}&viewer=loadtest_visitor`
  const rating = `${BASE_URL}/api/profile/rating?username=${profile}`
  const leaderboardPage = `${BASE_URL}/clubs`
  const leaderboardApi = `${BASE_URL}/api/clubs`

  checkSetup('home', home)
  checkSetup('profile page', profilePage)
  checkSetup('profile overview', overview)
  const ratingResponse = checkSetup('profile rating', rating)
  checkSetup('leaderboard page', leaderboardPage)
  checkSetup('leaderboard API', leaderboardApi)

  const payload = ratingResponse.json()
  if (!payload || typeof payload.rating !== 'number') {
    throw new Error(
      `Profile ${PROFILE_USERNAME} is not seeded with a rating. Run tests/load/seed.sh.`,
    )
  }

  return {
    baseUrl: BASE_URL,
    profile: PROFILE_USERNAME,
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
    http_req_duration: ['p(95)<500', 'p(99)<1000'],
    http_req_failed: ['rate<0.01'],
  },
}

const HEADERS = {
  'User-Agent': 'chillichess-loadtest/1.0 (staging)',
  Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
}

function think() {
  sleep(2 + Math.random() * 3)
}

export default function () {
  const profile = encodeURIComponent(PROFILE_USERNAME)

  http.get(`${BASE_URL}/`, {
    headers: HEADERS,
    responseType: 'none',
    tags: { step: 'home', kind: 'page' },
  })
  think()

  http.get(`${BASE_URL}/profile/${profile}`, {
    headers: HEADERS,
    responseType: 'none',
    tags: { step: 'profile', kind: 'page' },
  })
  think()

  http.get(
    `${BASE_URL}/api/profile?action=friends&username=${profile}&viewer=loadtest_visitor`,
    { headers: HEADERS, responseType: 'none', tags: { step: 'profile-overview', kind: 'api' } },
  )
  think()

  http.get(`${BASE_URL}/api/profile/rating?username=${profile}`, {
    headers: HEADERS,
    responseType: 'none',
    tags: { step: 'profile-rating', kind: 'api' },
  })
  think()

  http.get(`${BASE_URL}/clubs`, {
    headers: HEADERS,
    responseType: 'none',
    tags: { step: 'leaderboard', kind: 'page' },
  })
  think()

  http.get(`${BASE_URL}/api/clubs`, {
    headers: HEADERS,
    responseType: 'none',
    tags: { step: 'leaderboard-api', kind: 'api' },
  })
}

function formatMs(value) {
  return typeof value === 'number' ? `${value.toFixed(0)}ms` : 'n/a'
}

function thresholdOk(metric, key) {
  return metric?.thresholds?.[key]?.ok === true
}

export function handleSummary(data) {
  const duration = data.metrics.http_req_duration?.values ?? {}
  const failed = data.metrics.http_req_failed?.values ?? {}
  const requests = data.metrics.http_reqs?.values ?? {}
  const iterations = data.metrics.iterations?.values ?? {}
  const durationMetric = data.metrics.http_req_duration
  const failedMetric = data.metrics.http_req_failed

  const scenarioIterations = iterations.count ?? 0
  const noIterations = scenarioIterations === 0
  const scenarioRequests = noIterations
    ? 0
    : Math.max(0, (requests.count ?? 0) - REQUESTS_PER_ITERATION)
  const actualRequestRate = scenarioRequests / DURATION_SECONDS

  const p95Ok = !noIterations && thresholdOk(durationMetric, 'p(95)<500')
  const p99Ok = !noIterations && thresholdOk(durationMetric, 'p(99)<1000')
  const errorsOk = !noIterations && thresholdOk(failedMetric, 'rate<0.01')
  const passed = p95Ok && p99Ok && errorsOk

  const summary = {
    targetRps: TARGET_RPS,
    actualRps: ACTUAL_RPS,
    duration: DURATION,
    baseUrl: BASE_URL,
    profile: PROFILE_USERNAME,
    requestsPerIteration: REQUESTS_PER_ITERATION,
    iterationsPerMinute: ITERATIONS_PER_MINUTE,
    durationSeconds: DURATION_SECONDS,
    iterations: scenarioIterations,
    requests: scenarioRequests,
    totalRequestsIncludingSetup: requests.count ?? 0,
    actualRequestRate,
    measuredRequestRate: requests.rate ?? 0,
    errorRate: failed.rate ?? 0,
    latencyMs: {
      avg: duration.avg ?? null,
      p90: duration['p(90)'] ?? null,
      p95: duration['p(95)'] ?? null,
      p99: duration['p(99)'] ?? null,
      max: duration.max ?? null,
    },
    thresholds: {
      'p(95)<500': p95Ok,
      'p(99)<1000': p99Ok,
      'rate<0.01': errorsOk,
    },
    passed,
    note: noIterations ? 'no iterations executed; setup failed or every arrival was dropped' : null,
    startedAt: new Date().toISOString(),
  }

  const lines = [
    '',
    `visitor load test: ${TARGET_RPS} HTTP req/s for ${DURATION} against ${BASE_URL}`,
    `profile: ${PROFILE_USERNAME}  requests/visit: ${REQUESTS_PER_ITERATION}  actual: ${ACTUAL_RPS.toFixed(2)} req/s`,
    `requests: ${summary.requests} scenario, ${summary.totalRequestsIncludingSetup} total incl. setup (${summary.actualRequestRate.toFixed(2)}/s during the ${DURATION_SECONDS}s window)`,
    `p95: ${formatMs(duration['p(95)'])}  ${p95Ok ? 'PASS' : 'FAIL'} (target < 500ms)`,
    `p99: ${formatMs(duration['p(99)'])}  ${p99Ok ? 'PASS' : 'FAIL'} (target < 1000ms)`,
    `errors: ${(summary.errorRate * 100).toFixed(2)}%  ${errorsOk ? 'PASS' : 'FAIL'} (target < 1%)`,
    `overall: ${passed ? 'PASS' : 'FAIL'}`,
    '',
  ]

  return {
    [`${REPORT_DIR}/${TARGET_RPS}rps-summary.json`]: JSON.stringify(summary, null, 2),
    stdout: lines.join('\n'),
  }
}
