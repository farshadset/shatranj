import { test, expect } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeAll(requireDataApi);

/**
 * A private link outlives its page but not its host's next game.
 *
 * The link is opened by a friend who holds no seat: when the host is still
 * waiting they are sent home as before, but when the host has moved to another
 * game they are told so and may watch that game read-only - no actions, and the
 * players' chat is not theirs to read.
 */

const CREATED_ROOMS = new Set<string>()

const supabaseEnv = (key: string): string => {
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
  const key = supabaseEnv('SUPABASE_SECRET_KEY') || supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  return {
    url: supabaseEnv('SUPABASE_URL'),
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
  }
}

const deleteTrackedRooms = async () => {
  const { url, headers } = rest()
  if (!url || !headers.apikey || CREATED_ROOMS.size === 0) return
  const filter = `room_id=in.(${[...CREATED_ROOMS].join(',')})`
  for (const table of ['game_moves', 'game_chat', 'game_sessions', 'games']) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'DELETE', headers })
  }
  CREATED_ROOMS.clear()
}

test.afterEach(deleteTrackedRooms)
test.afterAll(deleteTrackedRooms)

const track = (body: { snapshot?: { roomId?: string } }): string => {
  const roomId = body.snapshot?.roomId ?? ''
  if (roomId) CREATED_ROOMS.add(roomId)
  return roomId
}

type Api = ReturnType<typeof rest>

const postJson = async (
  request: import('@playwright/test').APIRequestContext,
  path: string,
  data: Record<string, unknown>,
) => {
  const response = await request.post(path, { data })
  return { status: response.status(), body: await response.json() }
}

const getJson = async (
  request: import('@playwright/test').APIRequestContext,
  path: string,
) => {
  const response = await request.get(path)
  return { status: response.status(), body: await response.json() }
}

// A clock no other suite uses keeps a quick match from claiming the rooms here.
const timeControl = (() => {
  const base = 120
  let counter = 0
  return () => base + counter++
})()

test.describe('private invite links', () => {
  test('a link whose host moved on points at the new game, to watch only', async ({ request }) => {
    const { url, headers }: Api = rest()
    const minutes = timeControl()
    const hostClient = `invite-host-${Date.now()}`

    const created = await postJson(request, '/api/chess/rooms', {
      name: 'Guest-Host',
      clientId: hostClient,
      timeControlMinutes: minutes,
      incrementSeconds: 0,
    })
    expect(created.status).toBe(200)
    const privateRoomId = track(created.body)
    expect(privateRoomId).toBeTruthy()

    // While the host is still waiting there is nothing to watch.
    expect((await getJson(request, `/api/chess/invite/${privateRoomId}`)).body.state).toBe('open')
    expect((await postJson(request, `/api/chess/invite/${privateRoomId}/watch`, {})).status).toBe(409)

    // The host starts another game: the old link stops seating people.
    const next = await postJson(request, '/api/chess/rooms', {
      name: 'Guest-Host',
      clientId: hostClient,
      timeControlMinutes: minutes,
      incrementSeconds: 2,
      quickMatch: true,
    })
    expect(next.status).toBe(200)
    const hostRoomId = track(next.body)

    const invite = await getJson(request, `/api/chess/invite/${privateRoomId}`)
    expect(invite.body.state).toBe('host-elsewhere')
    expect(invite.body.hostRoomId).toBe(hostRoomId)

    // The friend gets a seat-less session there.
    const watch = await postJson(request, `/api/chess/invite/${privateRoomId}/watch`, {})
    expect(watch.status).toBe(200)
    expect(watch.body.roomId).toBe(hostRoomId)
    expect(watch.body.session.color).toBeNull()

    // The players' chat is visible to the host and hidden from the watcher.
    const chatId = `invite-chat-${Date.now()}`
    const chat = await fetch(`${url}/rest/v1/game_chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: chatId,
        room_id: hostRoomId,
        sender_color: 'white',
        sender_name: 'میزبان',
        type: 'text',
        value: 'سلام',
      }),
    })
    expect(chat.ok, await chat.text()).toBe(true)

    const asHost = await fetch(`${url}/rest/v1/games?room_id=eq.${hostRoomId}&select=room_id`, {
      headers,
    })
    expect((await asHost.json()).length).toBe(1)

    const hostView = await request.get(`/api/chess/rooms/${hostRoomId}`, {
      headers: { 'x-room-token': next.body.session.token },
    })
    const hostSnapshot = await hostView.json()
    expect(hostSnapshot.snapshot.chatMessages.map((m: { id: string }) => m.id)).toContain(chatId)

    const watchView = await request.get(`/api/chess/rooms/${hostRoomId}`, {
      headers: { 'x-room-token': watch.body.session.token },
    })
    expect(watchView.status()).toBe(200)
    const watchSnapshot = await watchView.json()
    expect(watchSnapshot.snapshot.chatMessages).toEqual([])

    // And the watcher can do nothing: a move is refused as a spectator.
    const move = await request.post(`/api/chess/rooms/${hostRoomId}/move`, {
      data: { token: watch.body.session.token, from: 'e2', to: 'e4' },
    })
    expect(move.status()).toBe(403)
    expect((await move.json()).error.code).toBe('SPECTATOR')
  })

  test('an unknown room has nothing to resolve', async ({ request }) => {
    const answer = await getJson(request, '/api/chess/invite/0000000000')
    expect(answer.status).toBe(200)
    expect(answer.body.state).toBe('gone')
  })
})
