import { test, expect, type APIRequestContext } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeAll(requireDataApi)

/**
 * One browser, two simultaneous searches.
 *
 * Two tabs (or a double-submitted click) used to both read "this client owns no
 * room" and both go on to claim or create one, which could leave the same client
 * in two games — or seated opposite itself. quickMatch now serializes per client
 * on a process-level promise chain, and these tests hold it to that.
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
    // No .env.local; the guard has already skipped the suite.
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
      Prefer: 'return=representation',
    },
  }
}

const CREATED_ROOMS = new Set<string>()

const deleteTrackedRooms = async () => {
  const { url, headers } = rest()
  if (!url || !headers.apikey || CREATED_ROOMS.size === 0) return
  const filter = `room_id=in.(${[...CREATED_ROOMS].join(',')})`
  for (const table of ['game_first_move', 'game_moves', 'game_chat', 'game_sessions', 'games']) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'DELETE', headers })
  }
  CREATED_ROOMS.clear()
}

test.afterEach(deleteTrackedRooms)
test.afterAll(deleteTrackedRooms)

/** A clock in a range no other suite uses, so leftovers cannot answer these calls. */
const uniqueMinutes = (): number => 15_000 + Math.floor(Math.random() * 4_000)

interface MatchResult {
  http: number
  roomId?: string
  color?: string
  status?: string
  whiteName?: string
  blackName?: string
  error?: string
}

const quickMatch = async (
  request: APIRequestContext,
  options: { name: string; clientId: string; minutes: number },
): Promise<MatchResult> => {
  const response = await request.post('/api/chess/rooms', {
    data: {
      name: options.name,
      timeControlMinutes: options.minutes,
      incrementSeconds: 2,
      quickMatch: true,
      clientId: options.clientId,
    },
  })
  const body = await response.json()
  if (body?.snapshot?.roomId) CREATED_ROOMS.add(body.snapshot.roomId)
  return {
    http: response.status(),
    roomId: body?.snapshot?.roomId,
    color: body?.session?.color,
    status: body?.snapshot?.status,
    whiteName: body?.snapshot?.players?.white?.name,
    blackName: body?.snapshot?.players?.black?.name,
    error: body?.error?.message,
  }
}

/** The room ids this client holds a session in, for games still waiting or active. */
const clientRoomIds = async (clientId: string): Promise<string[]> => {
  const { url, headers } = rest()
  const response = await fetch(
    `${url}/rest/v1/game_sessions?client_id=eq.${encodeURIComponent(clientId)}` +
      `&select=room_id,games!inner(status)&games.status=in.(waiting,active)`,
    { headers },
  )
  const text = await response.text()
  expect(response.ok, text).toBe(true)
  const rows = JSON.parse(text) as Array<{ room_id: string }>
  return [...new Set(rows.map((row) => row.room_id))]
}

const isSelfMatch = (result: MatchResult, name: string): boolean =>
  result.whiteName === name && result.blackName === name

test('two simultaneous searches from one client leave at most one room', async ({ request }) => {
  const name = 'Guest-Mutex'
  const clientId = `mutex-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const minutes = uniqueMinutes()

  const [first, second] = await Promise.all([
    quickMatch(request, { name, clientId, minutes }),
    quickMatch(request, { name, clientId, minutes }),
  ])

  for (const result of [first, second]) {
    expect(result.http, result.error).toBe(200)
    expect(result.roomId).toBeTruthy()
    expect(isSelfMatch(result, name), `${name} was seated against itself`).toBe(false)
  }

  const rooms = await clientRoomIds(clientId)
  expect(
    rooms.length,
    `client still holds ${rooms.length} waiting/active rooms: ${rooms.join(', ')}`,
  ).toBeLessThanOrEqual(1)
})

test('two different clients still match each other', async ({ request }) => {
  const minutes = uniqueMinutes()

  const first = await quickMatch(request, {
    name: 'Guest-MutexAlice',
    clientId: `mutex-alice-${Date.now()}`,
    minutes,
  })
  expect(first.http, first.error).toBe(200)
  expect(first.color).toBe('white')
  expect(first.status).toBe('waiting')

  const second = await quickMatch(request, {
    name: 'Guest-MutexBob',
    clientId: `mutex-bob-${Date.now()}`,
    minutes,
  })
  expect(second.http, second.error).toBe(200)
  expect(second.roomId).toBe(first.roomId)
  expect(second.color).toBe('black')
  expect(second.status).toBe('active')
  expect(second.whiteName).toBe('Guest-MutexAlice')
  expect(second.blackName).toBe('Guest-MutexBob')
})
