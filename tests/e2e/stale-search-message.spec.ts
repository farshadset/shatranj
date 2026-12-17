import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { requireDataApi } from './data-api-guard'

/**
 * The stale-search refusal is a fact, not an instruction. The page already
 * follows the room it became, so the server must not carry an English "Refresh"
 * line into the one place a player could still read it.
 */

const CREATED_ROOMS = new Set<string>()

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

const deleteTrackedRooms = async () => {
  const roomIds = [...CREATED_ROOMS]
  const url = env('SUPABASE_URL')
  const key = env('SUPABASE_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key || roomIds.length === 0) return
  const filter = `room_id=in.(${roomIds.join(',')})`
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  for (const table of ['game_moves', 'game_chat', 'game_sessions', 'games']) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'DELETE', headers })
  }
  CREATED_ROOMS.clear()
}

test.beforeAll(requireDataApi)
test.afterEach(deleteTrackedRooms)

test('a search that is no longer waiting answers in Persian and does not ask for a refresh', async ({
  request,
}) => {
  const hostClientId = `stale-search-host-${Date.now()}`
  const opponentClientId = `stale-search-opponent-${Date.now()}`

  const created = await request.post('/api/chess/rooms', {
    data: {
      name: 'میزبان آزمایشی',
      clientId: hostClientId,
      timeControlMinutes: 5,
      incrementSeconds: 3,
      lobbyOpen: true,
    },
  })
  expect(created.ok(), await created.text()).toBe(true)
  const createdBody = (await created.json()) as { snapshot: { roomId: string } }
  const roomId = createdBody.snapshot.roomId
  CREATED_ROOMS.add(roomId)

  const joined = await request.post(`/api/chess/rooms/${roomId}/join`, {
    data: { name: 'حریف آزمایشی', clientId: opponentClientId },
  })
  expect(joined.ok(), await joined.text()).toBe(true)

  const stale = await request.post('/api/chess/rooms', {
    data: {
      name: 'میزبان آزمایشی',
      clientId: hostClientId,
      timeControlMinutes: 5,
      incrementSeconds: 3,
      lobbyOpen: true,
      abandonRoomId: roomId,
    },
  })
  expect(stale.status()).toBe(409)
  const body = (await stale.json()) as { error?: { code?: string; message?: string } }
  expect(body.error?.code).toBe('ROOM_NO_LONGER_WAITING')
  expect(body.error?.message).toBe('این جست‌وجو دیگر در حال انتظار نیست.')
  expect(body.error?.message ?? '').not.toContain('Refresh')
})
