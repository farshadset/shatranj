import { test, expect } from '@playwright/test'
import { requireDataApi } from './data-api-guard'

/**
 * The clock belongs to the database.
 *
 * Every number below is read straight off the row, past the app: the verdicts
 * (a flag falling) and the charges (a mover's remaining time) were, until this
 * migration, computed in the Node process against its own clock and then
 * written down, which let a result depend on which wall the clock hung on. The
 * arithmetic now runs in `apply_game_move` and `read_game_clock` against the
 * same clock that stamps `active_since`, and these tests hold them to it.
 */

const env = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    for (const line of readEnvLines()) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) return rest.join('=').trim().replace(/^["']|["']$/g, '')
    }
  } catch {}
  return ''
}

const readEnvLines = (): string[] => {
  try {
    return require('node:fs')
      .readFileSync(require('node:path').resolve(process.cwd(), '.env.local'), 'utf8')
      .split('\n')
  } catch {
    return []
  }
}

const CREATED_ROOMS = new Set<string>()

const rest = () => ({
  url: env('SUPABASE_URL'),
  headers: {
    apikey: env('SUPABASE_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY'),
    Authorization: `Bearer ${env('SUPABASE_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY')}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  },
})

const cleanupRooms = async () => {
  const { url, headers } = rest()
  if (!url || !headers.apikey || CREATED_ROOMS.size === 0) return
  const filter = `room_id=in.(${[...CREATED_ROOMS].join(',')})`
  for (const table of ['game_moves', 'game_chat', 'game_sessions', 'games']) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'DELETE', headers })
  }
  CREATED_ROOMS.clear()
}

test.beforeAll(requireDataApi)
test.afterEach(cleanupRooms)

interface SessionPayload {
  token: string
  playerId: string
  color: string
  name: string
}

const pairUp = async (base: string, minutes = 5) => {
  const created = await fetch(`${base}/api/chess/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'ساعت‌سنج',
      timeControlMinutes: minutes,
      incrementSeconds: 0,
      clientId: 'g:clock-authority-w',
    }),
  }).then((r) => r.json() as Promise<{ snapshot: { roomId: string }, session: SessionPayload }>)
  const roomId = created.snapshot.roomId
  CREATED_ROOMS.add(roomId)

  const joined = await fetch(`${base}/api/chess/rooms/${roomId}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'حریف', clientId: 'g:clock-authority-b' }),
  }).then((r) => r.json() as Promise<{ snapshot: { roomId: string }, session: SessionPayload }>)

  return { roomId, white: created.session, black: joined.session }
}

const readRow = async (roomId: string) => {
  const { url, headers } = rest()
  return fetch(`${url}/rest/v1/games?room_id=eq.${roomId}&select=*`, { headers })
    .then((r) => r.json() as Promise<Array<Record<string, unknown>>>)
    .then((rows) => rows[0])
}

/** Overwrites row fields the way the service never would, with the version bump. */
const plantRow = async (roomId: string, fields: Record<string, unknown>, version: number) => {
  const { url, headers } = rest()
  const res = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ ...fields, version }),
  })
  if (!res.ok) throw new Error(`PATCH games failed: ${res.status} ${await res.text()}`)
}

const move = async (base: string, roomId: string, token: string, from: string, to: string) =>
  fetch(`${base}/api/chess/rooms/${roomId}/move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, from, to }),
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }))

test('the database charges the mover, not the wall the app hangs its clock on', async () => {
  const base = 'http://127.0.0.1:3001'
  const { roomId, white } = await pairUp(base)
  const before = await readRow(roomId)
  expect(before?.white_time_ms).toBe(300000)

  // Two seconds of thinking, then the move. The charged time is read off the
  // row: whatever the app thought its clock said, the write carried what the
  // database measured.
  await new Promise((r) => setTimeout(r, 2000))
  const res = await move(base, roomId, white.token, 'e2', 'e4')
  expect(res.status).toBe(200)

  const after = await readRow(roomId)
  const charged = 300000 - Number(after?.white_time_ms)
  expect(charged).toBeGreaterThanOrEqual(1500)
  expect(charged).toBeLessThan(4000)

  const { url, headers } = rest()
  const moveRows = await fetch(
    `${url}/rest/v1/game_moves?room_id=eq.${roomId}&select=white_time_ms,black_time_ms`,
    { headers },
  ).then((r) => r.json() as Promise<Array<{ white_time_ms: number; black_time_ms: number }>>)
  expect(moveRows).toHaveLength(1)
  expect(moveRows[0].white_time_ms).toBe(after?.white_time_ms)
  expect(moveRows[0].black_time_ms).toBe(300000)
})

test('a flag that has fallen is settled by the next read, on the database clock', async () => {
  const base = 'http://127.0.0.1:3001'
  const { roomId, white } = await pairUp(base)
  const row = await readRow(roomId)
  const version = Number(row?.version)

  // White's clock sits at half a second and its anchor is two seconds in the
  // past. White is the side to move, so the next read — a poll, a move, any
  // look at the room — is what records the loss.
  await plantRow(
    roomId,
    { white_time_ms: 500, active_since: new Date(Date.now() - 2000).toISOString() },
    version + 1,
  )

  const poll = await fetch(`${base}/api/chess/rooms/${roomId}`, {
    headers: { 'x-room-token': white.token },
  }).then((r) => r.json() as Promise<{ snapshot: Record<string, unknown> }>)
  expect(poll.snapshot.status).toBe('timeout')
  expect(poll.snapshot.winner).toBe('black')

  const settled = await readRow(roomId)
  expect(settled?.status).toBe('timeout')
  expect(settled?.draw_reason).toBe('White ran out of time')
  expect(settled?.white_time_ms).toBe(0)
  expect(settled?.active_since).toBeNull()
})

test('a move that arrives after the flag does not stand', async () => {
  const base = 'http://127.0.0.1:3001'
  const { roomId, white, black } = await pairUp(base)
  await move(base, roomId, white.token, 'e2', 'e4')
  const row = await readRow(roomId)
  const version = Number(row?.version)
  const fenAfterE4 = row?.fen

  // Black is to move and their clock is already gone.
  await plantRow(
    roomId,
    { black_time_ms: 300, active_since: new Date(Date.now() - 1500).toISOString() },
    version + 1,
  )

  const res = await move(base, roomId, black.token, 'g8', 'f6')
  expect(res.status).toBe(409)
  expect(String((res.body.error as { code?: string })?.code)).toBe('TIMEOUT')
  const snapshot = res.body.snapshot as { status?: string; winner?: string } | undefined
  expect(snapshot?.status).toBe('timeout')
  expect(snapshot?.winner).toBe('white')

  const after = await readRow(roomId)
  // The position was never advanced: the move did not happen.
  expect(after?.fen).toBe(fenAfterE4)
  const { url, headers } = rest()
  const moves = await fetch(`${url}/rest/v1/game_moves?room_id=eq.${roomId}&select=ply`, {
    headers,
  }).then((r) => r.json() as Promise<Array<unknown>>)
  expect(moves).toHaveLength(1)
})

test('a bot game has no clock to charge', async () => {
  const base = 'http://127.0.0.1:3001'
  const created = await fetch(`${base}/api/chess/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'ربات‌سنج',
      timeControlMinutes: 5,
      incrementSeconds: 0,
      botLevelId: 'bot-level-300',
      clientId: 'g:clock-authority-bot',
    }),
  }).then((r) => r.json() as Promise<{ snapshot: { roomId: string }, session: SessionPayload }>)
  CREATED_ROOMS.add(created.snapshot.roomId)

  await new Promise((r) => setTimeout(r, 2000))
  const res = await move(
    base,
    created.snapshot.roomId,
    created.session.token,
    'e2',
    'e4',
  )
  expect(res.status).toBe(200)

  const row = await readRow(created.snapshot.roomId)
  // Stored untouched: a bot game's time_control_ms is a column value, never a
  // deadline, and the row the move returned says so.
  expect(row?.white_time_ms).toBe(300000)
  expect(row?.black_time_ms).toBe(300000)
})
