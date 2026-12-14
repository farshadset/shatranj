import { test, expect } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeAll(requireDataApi);

/**
 * A page view is counted as an aggregate, and nothing about the visitor is
 * kept but the counts. The route is exercised over HTTP; the row it writes is
 * read straight from the database and deleted afterwards.
 */

const env = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    const contents = readFileSync(resolve(process.cwd(), '.env.local'), 'utf8')
    for (const line of contents.split('\n')) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) return rest.join('=').trim().replace(/^["']|["']$/g, '')
    }
  } catch {
    // No .env.local; the data-api guard skips the suite.
  }
  return ''
}

const rest = () => {
  const key = env('SUPABASE_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY')
  return {
    url: env('SUPABASE_URL'),
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
  }
}

const CREATED_PATHS = new Set<string>()

const deleteTrackedPaths = async () => {
  const { url, headers } = rest()
  if (!url || !headers.apikey || CREATED_PATHS.size === 0) return
  const filter = `path=in.(${[...CREATED_PATHS].map((p) => encodeURIComponent(p)).join(',')})`
  await fetch(`${url}/rest/v1/visit_daily?${filter}`, { method: 'DELETE', headers })
  CREATED_PATHS.clear()
}

test.afterEach(deleteTrackedPaths)

const readRows = async (path: string) => {
  const { url, headers } = rest()
  const response = await fetch(
    `${url}/rest/v1/visit_daily?path=eq.${encodeURIComponent(path)}&select=device,os,country,city,views,seconds`,
    { headers },
  )
  const rows = (await response.json()) as Array<{
    device: string
    os: string
    country: string
    city: string
    views: number
    seconds: number
  }>
  return rows
}

const uniquePath = () => {
  const path = `/visits-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  CREATED_PATHS.add(path)
  return path
}

test('a page view is stored as counts, with device and city but no identity', async ({ request }) => {
  const path = uniquePath()

  // A real Iranian address block the geo database knows (Tehran), sent the way
  // the proxy sends it.
  const response = await request.post('/api/visits', {
    headers: {
      'user-agent':
        'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
      'x-real-ip': '91.98.0.0',
    },
    data: { path, seconds: 42 },
  })
  expect(response.status()).toBe(204)

  // The aggregate lands a moment later; the row is the whole record.
  await expect.poll(async () => (await readRows(path)).length, { timeout: 15_000 }).toBe(1)
  const [row] = await readRows(path)
  expect(row.device).toBe('mobile')
  expect(row.os).toBe('Android')
  expect(row.country).toBe('IR')
  expect(row.city).toBe('Tehran')
  expect(row.views).toBe(1)
  expect(row.seconds).toBe(42)

  // A second view of the same shape adds to the same row instead of a new one.
  await request.post('/api/visits', {
    headers: {
      'user-agent':
        'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
      'x-real-ip': '91.98.0.0',
    },
    data: { path, seconds: 8 },
  })
  await expect.poll(async () => (await readRows(path))[0]?.views, { timeout: 15_000 }).toBe(2)
  expect((await readRows(path))[0].seconds).toBe(50)

  // What the row does not have is as important as what it has: the columns are
  // the whole record, so there is nowhere for an address or an agent to be.
  const { url, headers } = rest()
  const columns = (await fetch(
    `${url}/rest/v1/visit_daily?path=eq.${encodeURIComponent(path)}&select=*&limit=1`,
    { headers },
  ).then((r) => r.json())) as Array<Record<string, unknown>>
  expect(Object.keys(columns[0]).sort()).toEqual(
    ['city', 'country', 'day', 'device', 'os', 'path', 'seconds', 'updated_at', 'views'].sort(),
  )
})

test('admin and malformed paths are not counted', async ({ request }) => {
  const adminPath = `/admin/visits-not-counted-${Date.now()}`
  const badPath = 'not-a-path'
  CREATED_PATHS.add(adminPath)
  CREATED_PATHS.add(badPath)

  for (const path of [adminPath, badPath]) {
    const response = await request.post('/api/visits', { data: { path, seconds: 5 } })
    expect(response.status()).toBe(204)
  }
  expect(await readRows(adminPath)).toEqual([])
  expect(await readRows(badPath)).toEqual([])
})
