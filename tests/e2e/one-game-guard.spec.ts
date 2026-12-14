import { test, expect, type APIRequestContext } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeAll(requireDataApi);

/**
 * One open game per browser, whatever kind it is.
 *
 * A client can only watch one room, so a second waiting room or a second live
 * game leaves the first one playing against nobody - and the correspondence
 * lobby is not an exception. These tests drive the real API because the rule
 * lives on the server; every room they create is tracked and deleted afterwards.
 */

const CREATED_ROOMS = new Set<string>()

/** Playwright does not load .env.local, so the cleanup needs it explicitly. */
const supabaseEnv = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    const contents = readFileSync(resolve(process.cwd(), '.env.local'), 'utf8')
    for (const line of contents.split('\n')) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) {
        return rest.join('=').trim().replace(/^["']|["']$/g, '')
      }
    }
  } catch {
    // No .env.local; cleanup degrades to a no-op.
  }
  return ''
}

const deleteTrackedRooms = async () => {
  const roomIds = [...CREATED_ROOMS]
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key || roomIds.length === 0) return
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const filter = `room_id=in.(${roomIds.join(',')})`
  for (const table of ['game_moves', 'game_chat', 'game_sessions', 'games']) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'DELETE', headers })
  }
  CREATED_ROOMS.clear()
}

test.afterEach(deleteTrackedRooms)
test.afterAll(deleteTrackedRooms)

const roomRowExists = async (roomId: string): Promise<boolean> => {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  const response = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}&select=room_id`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  })
  const rows = (await response.json()) as unknown[]
  return rows.length > 0
}

interface RoomResult {
  http: number
  roomId?: string
  status?: string
  errorCode?: string
  errorRoomId?: string
  errorStatus?: string
}

const openRoom = async (
  request: APIRequestContext,
  options: {
    name: string
    clientId: string
    minutes: number
    lobbyOpen?: boolean
    correspondence?: boolean
    quickMatch?: boolean
  },
): Promise<RoomResult> => {
  const response = await request.post('/api/chess/rooms', {
    data: {
      name: options.name,
      clientId: options.clientId,
      timeControlMinutes: options.minutes,
      incrementSeconds: options.quickMatch ? 2 : 0,
      lobbyOpen: options.lobbyOpen ?? false,
      correspondence: options.correspondence ?? false,
      quickMatch: options.quickMatch ?? false,
    },
  })
  const body = await response.json()
  if (body?.snapshot?.roomId) CREATED_ROOMS.add(body.snapshot.roomId)
  return {
    http: response.status(),
    roomId: body?.snapshot?.roomId,
    status: body?.snapshot?.status,
    errorCode: body?.error?.code,
    errorRoomId: body?.error?.details?.roomId,
    errorStatus: body?.error?.details?.status,
  }
}

const cancelRoom = async (
  request: APIRequestContext,
  roomId: string,
  clientId: string,
): Promise<void> => {
  const response = await request.post(`/api/chess/rooms/${roomId}/cancel`, {
    headers: { 'x-chess-client-id': clientId },
  })
  expect(response.status()).toBe(200)
  expect((await response.json()).released).toBe(true)
}

// Each test asks for its own clock so a room left behind by another test can
// never be claimed and blur the result.
const timeControl = (() => {
  const base = 80
  let counter = 0
  return () => base + counter++
})()

test.describe('one open game per client', () => {
  test('a new game supersedes an old waiting request instead of doubling it', async ({ request }) => {
    const clientId = `one-game-${Date.now()}`
    const minutes = timeControl()

    const advertisement = await openRoom(request, {
      name: 'Guest-One',
      clientId,
      minutes,
      lobbyOpen: true,
      correspondence: true,
    })
    expect(advertisement.http).toBe(200)
    expect(advertisement.status).toBe('waiting')

    // The fast lobby is a different list, but not a second waiting request.
    const fast = await openRoom(request, { name: 'Guest-One', clientId, minutes, lobbyOpen: true })
    expect(fast.http).toBe(200)
    expect(fast.status).toBe('waiting')
    expect(await roomRowExists(advertisement.roomId!)).toBe(false)

    // Neither is the quick-match queue: it replaces the row it finds.
    const quick = await openRoom(request, {
      name: 'Guest-One',
      clientId,
      minutes,
      quickMatch: true,
    })
    expect(quick.http).toBe(200)
    expect(await roomRowExists(fast.roomId!)).toBe(false)

    // Asking again still replaces your own latest row rather than being
    // refused by it.
    const again = await openRoom(request, {
      name: 'Guest-One',
      clientId,
      minutes,
      lobbyOpen: true,
      correspondence: true,
    })
    expect(again.http).toBe(200)
    expect(again.roomId).not.toBe(quick.roomId)

    // Cancelling the advertisement frees the client again.
    await cancelRoom(request, again.roomId!, clientId)
    const afterCancel = await openRoom(request, { name: 'Guest-One', clientId, minutes, lobbyOpen: true })
    expect(afterCancel.http).toBe(200)
    expect(afterCancel.status).toBe('waiting')
  })

  test('a running game refuses a second room', async ({ request }) => {
    const minutes = timeControl()
    const hostId = `one-game-host-${Date.now()}`
    const guestId = `one-game-guest-${Date.now()}`

    const host = await openRoom(request, { name: 'Guest-Host', clientId: hostId, minutes, quickMatch: true })
    expect(host.status).toBe('waiting')

    const guest = await openRoom(request, { name: 'Guest-Guest', clientId: guestId, minutes, quickMatch: true })
    expect(guest.roomId).toBe(host.roomId)
    expect(guest.status).toBe('active')

    const second = await openRoom(request, {
      name: 'Guest-Host',
      clientId: hostId,
      minutes: timeControl(),
      quickMatch: true,
    })
    expect(second.http).toBe(409)
    expect(second.errorCode).toBe('ALREADY_IN_GAME')
    expect(second.errorStatus).toBe('active')
    expect(second.errorRoomId).toBe(host.roomId)
  })
})
