import { test, expect, type APIRequestContext } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeAll(requireDataApi)

/**
 * A search that never sends abandonRoomId must not leave its previous ticket
 * behind. The UI always sends it, but a direct API caller does not, and the old
 * room stayed claimable for its whole window: a stranger could be seated into a
 * game whose creator had already moved on to a second search.
 *
 * The sweep is deliberately narrow. Only quick-match tickets are withdrawn;
 * lobby rows and private invitations are not this request's to cancel.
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

const uniqueMinutes = (): number => 15_000 + Math.floor(Math.random() * 4_000)

interface MatchResult {
  http: number
  roomId?: string
  status?: string
  color?: string
  error?: string
}

const postRoom = async (
  request: APIRequestContext,
  data: Record<string, unknown>,
): Promise<MatchResult> => {
  const response = await request.post('/api/chess/rooms', { data })
  const body = await response.json()
  if (body?.snapshot?.roomId) CREATED_ROOMS.add(body.snapshot.roomId)
  return {
    http: response.status(),
    roomId: body?.snapshot?.roomId,
    status: body?.snapshot?.status,
    color: body?.session?.color,
    error: body?.error?.message,
  }
}

const quickMatch = (request: APIRequestContext, name: string, clientId: string, minutes: number) =>
  postRoom(request, {
    name,
    timeControlMinutes: minutes,
    incrementSeconds: 2,
    quickMatch: true,
    clientId,
  })

const roomRow = async (roomId: string): Promise<Record<string, unknown> | null> => {
  const { url, headers } = rest()
  const rows = (await fetch(
    `${url}/rest/v1/games?room_id=eq.${encodeURIComponent(roomId)}` +
      `&select=status,white_player_id,black_player_id,lobby_open,matchmaking_open`,
    { headers },
  ).then((response) => response.json())) as Array<Record<string, unknown>>
  return rows[0] ?? null
}

/** The client's waiting ticket rooms that the queue could still seat somebody into. */
const claimableQueueRoomIds = async (clientId: string): Promise<string[]> => {
  const { url, headers } = rest()
  const response = await fetch(
    `${url}/rest/v1/game_sessions?client_id=eq.${encodeURIComponent(clientId)}` +
      `&color=eq.white&select=room_id,games!inner(status,matchmaking_open)` +
      `&games.status=eq.waiting&games.matchmaking_open=eq.true`,
    { headers },
  )
  const text = await response.text()
  expect(response.ok, text).toBe(true)
  const rows = JSON.parse(text) as Array<{ room_id: string }>
  return [...new Set(rows.map((row) => row.room_id))]
}

test('a second search without abandonRoomId withdraws the previous ticket only', async ({
  request,
}) => {
  const clientId = `ghost-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const minutes = uniqueMinutes()
  const name = 'Guest-Ghost'

  // An invitation the player made on purpose. Starting a search spends it
  // rather than deleting it: the link stops seating people, but the row is
  // kept so the friend who opens it can be told where the host went.
  const invitation = await postRoom(request, {
    name,
    timeControlMinutes: minutes,
    incrementSeconds: 2,
    clientId,
  })
  expect(invitation.http, invitation.error).toBe(200)
  expect(invitation.status).toBe('waiting')
  expect(invitation.roomId).toBeTruthy()

  const first = await quickMatch(request, name, clientId, minutes)
  expect(first.http, first.error).toBe(200)
  expect(first.roomId).toBeTruthy()

  // No abandonRoomId, exactly the direct-API shape that used to leave a ghost.
  const second = await quickMatch(request, name, clientId, minutes)
  expect(second.http, second.error).toBe(200)
  expect(second.roomId).toBeTruthy()
  expect(second.roomId).not.toBe(first.roomId)

  expect(
    await roomRow(first.roomId!),
    `the abandoned ticket ${first.roomId} should no longer exist`,
  ).toBeNull()

  const claimable = await claimableQueueRoomIds(clientId)
  expect(
    claimable,
    `stale claimable tickets for this client: ${claimable.join(', ')}`,
  ).toEqual([second.roomId])

  const inviteRow = await roomRow(invitation.roomId!)
  expect(inviteRow, 'the private invitation row is kept, not deleted').not.toBeNull()
  expect(inviteRow?.status, 'the host moved on, so the link is spent').toBe('draw')
  expect(inviteRow?.lobby_open).toBe(false)
  expect(inviteRow?.matchmaking_open).toBe(false)
})
