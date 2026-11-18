import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { requireDataApi } from './data-api-guard'

/**
 * The browser's failure feed, end to end.
 *
 * Two paths matter and both are held here: the API's contract when something
 * posts directly, and the client module actually reporting an error it caught
 * without the page having to call it. The second is the one that would rot
 * silently — a beacon that is wired to nothing looks exactly like no errors.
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

const created = new Set<string>()

const cleanup = async () => {
  const { url, key } = rest()
  if (!url || !key || created.size === 0) return
  const filter = `client_id=in.(${[...created].join(',')})`
  await fetch(`${url}/rest/v1/client_events?${filter}`, {
    method: 'DELETE',
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  })
  created.clear()
}

const uniqueClientId = () => {
  const id = `e2e-telemetry-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  created.add(id)
  return id
}

const findEvent = async (
  clientId: string,
  predicate: (row: Record<string, unknown>) => boolean
): Promise<Record<string, unknown> | null> => {
  const { url, key } = rest()
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await fetch(
      `${url}/rest/v1/client_events?client_id=eq.${encodeURIComponent(clientId)}&select=*&order=created_at.desc`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } }
    )
    expect(response.ok, 'client_events should be readable with the service key').toBe(true)
    const rows = (await response.json()) as Array<Record<string, unknown>>
    const match = rows.find(predicate)
    if (match) return match
    await new Promise((done) => setTimeout(done, 250))
  }
  return null
}

test.beforeAll(requireDataApi)
test.afterEach(cleanup)

test('the API accepts a batch and stores a normalised fingerprint', async ({ request }) => {
  const clientId = uniqueClientId()
  const response = await request.post('/api/telemetry', {
    data: {
      clientId,
      events: [
        {
          kind: 'network',
          name: 'api-failed',
          message: '500 /api/chess/rooms/abc123/events after 1204ms',
          route: '/game/abc123',
          roomId: 'abc123',
          detail: { endpoint: '/api/chess/rooms/abc123/events', status: 500 },
        },
      ],
    },
  })
  expect(response.status()).toBe(202)
  expect(await response.json()).toMatchObject({ ok: true, accepted: 1 })

  const row = await findEvent(clientId, (event) => event.name === 'api-failed')
  expect(row, 'the accepted event should be in the table').not.toBeNull()
  expect(row).toMatchObject({
    source: 'client',
    kind: 'network',
    route: '/game/abc123',
    room_id: 'abc123',
  })
  expect(String(row?.fingerprint)).toHaveLength(16)
  expect(String(row?.fingerprint)).not.toContain('1204')
})

test('an error thrown in the page is reported by the client module', async ({ page }) => {
  const clientId = uniqueClientId()
  const probe = `e2e-browser-probe-${Date.now()}`

  await page.addInitScript((id) => {
    window.localStorage.setItem('realtime-chess-client-id', id)
  }, clientId)

  await page.goto('/')
  await page.waitForFunction(() => window.__chilliTelemetryInstalled === true)
  await page.evaluate((token) => {
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: token,
        error: new Error(token),
      })
    )
  }, probe)

  const row = await findEvent(clientId, (event) => String(event.message ?? '').includes(probe))
  expect(row, 'window.onerror should reach client_events').not.toBeNull()
  expect(row).toMatchObject({ kind: 'error', name: 'window-error', source: 'client' })
})

test('a malformed body is rejected; an unknown event name is accepted and dropped', async ({
  request,
}) => {
  const malformed = await request.post('/api/telemetry', {
    headers: { 'Content-Type': 'application/json' },
    data: '{"events":',
  })
  expect(malformed.status()).toBe(400)

  const unknown = await request.post('/api/telemetry', {
    data: { events: [{ kind: 'error', name: 'not-a-whitelisted-name', message: 'nope' }] },
  })
  expect(unknown.status()).toBe(202)
  expect(await unknown.json()).toMatchObject({ ok: true, accepted: 0 })
})

test('the admin page shows a reported event to a signed-in administrator', async ({
  page,
  request,
}) => {
  const password = env('ADMIN_PASSWORD')
  test.skip(!password, 'ADMIN_PASSWORD is not set in .env.local')

  const clientId = uniqueClientId()
  const probe = `e2e-admin-probe-${Date.now()}`
  const posted = await request.post('/api/telemetry', {
    data: {
      clientId,
      events: [
        {
          kind: 'error',
          name: 'client-error',
          message: probe,
          route: '/e2e-admin',
          detail: { spec: 'telemetry' },
        },
      ],
    },
  })
  expect(posted.status()).toBe(202)
  expect(await findEvent(clientId, (row) => row.message === probe)).not.toBeNull()

  const signedIn = await page.request.post('/api/admin/session', { data: { password } })
  expect(signedIn.ok(), 'the local admin password should sign this browser in').toBe(true)

  await page.goto('/admin/errors?days=1')
  const panel = page.locator('[data-testid="admin-errors"]')
  await expect(panel).toBeVisible()
  await expect(panel).toContainText(probe)
  await expect(panel).toContainText('/e2e-admin')
})
