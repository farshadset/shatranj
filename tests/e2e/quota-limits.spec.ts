import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'

/**
 * The daily counters, against the local database.
 *
 * `consume_daily_usage` is the one place a quota is spent: the usage beacon, the
 * key route and the review routes all reach it, so the limit and the event
 * idempotency are tested here directly as well as through the route that a
 * browser actually calls. The prune is here because a counter that is never
 * pruned grows forever; the retention window is part of the same contract.
 *
 * These tests write counters, so they must never point at the hosted project.
 * `scripts/guard-local-database.sh` is the outer guard; the check in `beforeAll`
 * is the inner one for anyone who runs Playwright directly.
 */

const env = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    for (const line of readFileSync(resolve(process.cwd(), '.env.local'), 'utf8').split('\n')) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) return rest.join('=').trim().replace(/^["']|["']$/g, '')
    }
  } catch {
    // no .env.local
  }
  return ''
}

const rest = () => ({
  url: env('SUPABASE_URL'),
  key: env('SUPABASE_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY'),
})

interface ConsumeRow {
  allowed: boolean
  used: number
  max_allowed: number
  reset_at: string | null
}

const identities = new Set<string>()

const uniqueId = (label: string): string =>
  `quota-e2e-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

/** A direct `consume_daily_usage` identity. */
const directIdentity = (label: string): string => {
  const id = uniqueId(label)
  identities.add(id)
  return id
}

/** A browser identity: `resolveViewer` prefixes the client id with `g:`. */
const browserIdentity = (label: string): string => {
  const id = uniqueId(label)
  identities.add(`g:${id}`)
  return id
}

const authHeaders = () => {
  const { key } = rest()
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  }
}

const expectOk = async (response: Response, label: string): Promise<string> => {
  const body = await response.text()
  expect(response.ok, `${label} answered ${response.status}: ${body}`).toBe(true)
  return body
}

const rpc = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
  const { url } = rest()
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(args),
  })
  const body = await expectOk(response, name)
  return (body ? JSON.parse(body) : undefined) as T
}

const insert = async (table: string, rows: Array<Record<string, unknown>>): Promise<void> => {
  const { url } = rest()
  const response = await fetch(`${url}/rest/v1/${table}`, {
    method: 'POST',
    headers: { ...authHeaders(), Prefer: 'return=minimal' },
    body: JSON.stringify(rows),
  })
  await expectOk(response, `insert into ${table}`)
}

const select = async <T>(table: string, filter: string): Promise<T> => {
  const { url } = rest()
  const response = await fetch(`${url}/rest/v1/${table}?${filter}`, {
    headers: authHeaders(),
  })
  return JSON.parse(await expectOk(response, `select from ${table}`)) as T
}

const cleanup = async (): Promise<void> => {
  const { url, key } = rest()
  if (!url || !key || identities.size === 0) return
  const filter = `identity=in.(${[...identities]
    .map((identity) => encodeURIComponent(identity))
    .join(',')})`
  await Promise.all(
    ['daily_usage', 'daily_usage_events'].map((table) =>
      fetch(`${url}/rest/v1/${table}?${filter}`, {
        method: 'DELETE',
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      })
    )
  )
  identities.clear()
}

test.beforeAll(async () => {
  expect(rest().url, 'quota tests write counters; .env.local must point at local Supabase').toMatch(
    /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/
  )
  await requireDataApi()
})

test.afterEach(cleanup)
test.afterAll(cleanupGoogleAccounts)

/** The cookie header of the account signed in on the page. */
const cookieHeader = async (page: import('@playwright/test').Page): Promise<string> =>
  (await page.context().cookies())
    .map((entry) => `${entry.name}=${entry.value}`)
    .join('; ')

test('consume_daily_usage allows exactly the limit and rejects the next use', async () => {
  const identity = directIdentity('limit')

  const first = await rpc<ConsumeRow[]>('consume_daily_usage', {
    p_identity: identity,
    p_feature: 'analysis',
    p_limit: 2,
    p_event_id: null,
  })
  expect(first).toHaveLength(1)
  expect(first[0]).toMatchObject({ allowed: true, used: 1, max_allowed: 2 })
  expect(first[0].reset_at).not.toBeNull()
  expect(new Date(first[0].reset_at ?? 0).getTime()).toBeGreaterThan(Date.now())

  const second = await rpc<ConsumeRow[]>('consume_daily_usage', {
    p_identity: identity,
    p_feature: 'analysis',
    p_limit: 2,
    p_event_id: null,
  })
  expect(second[0]).toMatchObject({ allowed: true, used: 2, max_allowed: 2 })

  const third = await rpc<ConsumeRow[]>('consume_daily_usage', {
    p_identity: identity,
    p_feature: 'analysis',
    p_limit: 2,
    p_event_id: null,
  })
  expect(third[0]).toMatchObject({ allowed: false, used: 2, max_allowed: 2 })
})

test('one event id spends once, and the two features have separate counters', async () => {
  const identity = directIdentity('event')
  const eventId = `evt-${Date.now()}`

  const first = await rpc<ConsumeRow[]>('consume_daily_usage', {
    p_identity: identity,
    p_feature: 'key',
    p_limit: 1,
    p_event_id: eventId,
  })
  expect(first[0]).toMatchObject({ allowed: true, used: 1, max_allowed: 1 })

  const repeated = await rpc<ConsumeRow[]>('consume_daily_usage', {
    p_identity: identity,
    p_feature: 'key',
    p_limit: 1,
    p_event_id: eventId,
  })
  expect(repeated[0]).toMatchObject({ allowed: true, used: 1, max_allowed: 1 })

  const differentEvent = await rpc<ConsumeRow[]>('consume_daily_usage', {
    p_identity: identity,
    p_feature: 'key',
    p_limit: 1,
    p_event_id: `${eventId}-other`,
  })
  expect(differentEvent[0]).toMatchObject({ allowed: false, used: 1, max_allowed: 1 })

  const analysis = await rpc<ConsumeRow[]>('consume_daily_usage', {
    p_identity: identity,
    p_feature: 'analysis',
    p_limit: 1,
    p_event_id: null,
  })
  expect(analysis[0]).toMatchObject({ allowed: true, used: 1, max_allowed: 1 })
})

test('the usage route spends the key quota and answers 429 at the limit', async ({
  page,
  request,
}) => {
  const clientId = browserIdentity('route-key')

  // A guest has no engine access: refused before anything is spent.
  const guest = await request.post('/api/chess/usage', {
    data: { feature: 'best-move.key', clientId },
  })
  expect(guest.status()).toBe(403)
  expect(await guest.json()).toMatchObject({
    error: { code: 'ENGINE_REQUIRES_GOOGLE' },
  })

  // A Google-linked free account: three keys a day.
  const username = await signInAsGoogleLinkedAccount(page, 'quota')
  identities.add(`u:${username}`)
  const headers = { cookie: await cookieHeader(page) }
  const pressKey = () =>
    request.post('/api/chess/usage', {
      headers,
      data: { feature: 'best-move.key', clientId },
    })

  const first = await pressKey()
  expect(first.status()).toBe(200)
  expect(await first.json()).toMatchObject({
    ok: true,
    used: 1,
    limit: 3,
    remaining: 2,
  })

  expect((await pressKey()).status()).toBe(200)
  expect((await pressKey()).status()).toBe(200)

  const over = await pressKey()
  expect(over.status()).toBe(429)
  expect(await over.json()).toMatchObject({
    error: {
      code: 'QUOTA_EXCEEDED',
      details: { feature: 'key', limit: 3, used: 3 },
    },
  })
})

test('the analysis beacon counts an open but spends only an event id once', async ({
  page,
  request,
}) => {
  const clientId = browserIdentity('route-analysis')
  const eventId = `analysis-${Date.now()}`

  const username = await signInAsGoogleLinkedAccount(page, 'quota')
  identities.add(`u:${username}`)
  const headers = { cookie: await cookieHeader(page) }
  const beacon = (data: Record<string, unknown>) =>
    request.post('/api/chess/usage', { headers, data })

  const open = await beacon({ feature: 'analysis.open', clientId })
  expect(open.status()).toBe(200)
  expect(await open.json()).toMatchObject({ ok: true, counted: true })

  const first = await beacon({ feature: 'analysis.open', clientId, eventId })
  expect(first.status()).toBe(200)
  expect(await first.json()).toMatchObject({
    ok: true,
    counted: false,
    used: 1,
    limit: 3,
    remaining: 2,
  })

  const repeated = await beacon({ feature: 'analysis.open', clientId, eventId })
  expect(repeated.status()).toBe(200)
  expect(await repeated.json()).toMatchObject({ ok: true, counted: false, used: 1 })

  const differentEvent = await beacon({
    feature: 'analysis.open',
    clientId,
    eventId: `${eventId}-other`,
  })
  expect(differentEvent.status()).toBe(200)
  expect(await differentEvent.json()).toMatchObject({ ok: true, used: 2 })
})

test('prune_daily_usage removes the old rows and keeps today', async () => {
  const identity = directIdentity('prune')
  const oldDay = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const today = new Date().toISOString().slice(0, 10)

  await insert('daily_usage', [
    { identity, feature: 'old', day: oldDay, used: 3 },
    { identity, feature: 'fresh', day: today, used: 1 },
  ])
  await insert('daily_usage_events', [
    { identity, feature: 'old', event_id: 'old-event', day: oldDay },
    { identity, feature: 'fresh', event_id: 'fresh-event', day: today },
  ])

  await rpc('prune_daily_usage', {})

  const usage = await select<Array<{ feature: string }>>(
    'daily_usage',
    `identity=eq.${identity}&select=feature&order=feature`
  )
  expect(usage).toEqual([{ feature: 'fresh' }])

  const events = await select<Array<{ feature: string; event_id: string }>>(
    'daily_usage_events',
    `identity=eq.${identity}&select=feature,event_id&order=feature`
  )
  expect(events).toEqual([{ feature: 'fresh', event_id: 'fresh-event' }])
})
