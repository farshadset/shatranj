import { test, expect } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'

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

test.afterAll(cleanupGoogleAccounts)
test.afterEach(cleanupRooms)

interface SessionPayload {
  token: string
  playerId: string
  color: string
  name: string
}

/**
 * Rooms here are built by inserting rows directly, never through the API.
 * The web process now plays an active room in memory and only mirrors writes
 * to the database, so a room that the API ever served would answer polls from
 * memory and ignore whatever these tests plant. Inserting the row keeps the
 * room unknown to the process: every move and read below runs the database's
 * own paths, which is what this spec exists to hold to account.
 */
const pairUp = async (base: string, minutes = 5) => {
  const { url, headers } = rest()
  const roomId = `ca-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  CREATED_ROOMS.add(roomId)

  const insert = await fetch(`${url}/rest/v1/games`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      room_id: roomId,
      status: 'active',
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      turn: 'white',
      white_player_id: 'g:clock-authority-w',
      black_player_id: 'g:clock-authority-b',
      white_player: { id: 'g:clock-authority-w', name: 'ساعت‌سنج' },
      black_player: { id: 'g:clock-authority-b', name: 'حریف' },
      white_time_ms: minutes * 60000,
      black_time_ms: minutes * 60000,
      time_control_ms: minutes * 60000,
      increment_ms: 0,
      active_since: new Date().toISOString(),
      version: 1,
    }),
  })
  if (!insert.ok) throw new Error(`insert games failed: ${insert.status} ${await insert.text()}`)

  const sessions: Record<string, SessionPayload> = {}
  for (const seat of ['white', 'black']) {
    const token = `ca-${seat}-${roomId}`
    await fetch(`${url}/rest/v1/rpc/create_game_session`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        p_token: token,
        p_room_id: roomId,
        p_player_id: `g:clock-authority-${seat === 'white' ? 'w' : 'b'}`,
        p_player_name: seat === 'white' ? 'ساعت‌سنج' : 'حریف',
        p_color: seat,
        p_client_id: `g:clock-authority-${seat}`,
      }),
    })
    sessions[seat] = {
      token,
      playerId: `g:clock-authority-${seat === 'white' ? 'w' : 'b'}`,
      color: seat,
      name: seat === 'white' ? 'ساعت‌سنج' : 'حریف',
    }
  }

  return { roomId, white: sessions.white, black: sessions.black }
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
  // past. White is the side to move, so the next read - a poll, a move, any
  // look at the room - is what records the loss. move_count says two half-moves
  // are on the board, so this is a real flag fall: a flag on a side that never
  // moved is closed as no contest instead, which is a different test.
  await plantRow(
    roomId,
    {
      white_time_ms: 500,
      move_count: 2,
      active_since: new Date(Date.now() - 2000).toISOString(),
    },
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
  const { url, headers } = rest()
  // Built straight in the database, one move deep, with black's flag already
  // fallen. The room is unknown to the web process, so the move runs the
  // database's own gate.
  const roomId = `ca-after-flag-${Date.now()}`
  CREATED_ROOMS.add(roomId)
  const fenAfterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPPPPPP/RNBQKBNR b KQkq e3 0 1'
  const inserted = await fetch(`${url}/rest/v1/games`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      room_id: roomId,
      status: 'active',
      fen: fenAfterE4,
      pgn: '1. e4',
      turn: 'black',
      white_player_id: 'g:clock-authority-w',
      black_player_id: 'g:clock-authority-b',
      white_player: { id: 'g:clock-authority-w', name: 'ساعت‌سنج' },
      black_player: { id: 'g:clock-authority-b', name: 'حریف' },
      white_time_ms: 300000,
      black_time_ms: 300,
      time_control_ms: 300000,
      increment_ms: 0,
      active_since: new Date(Date.now() - 1500).toISOString(),
      last_move: { from: 'e2', to: 'e4', san: 'e4' },
      version: 2,
      move_count: 1,
    }),
  })
  if (!inserted.ok) throw new Error(`insert games failed: ${inserted.status} ${await inserted.text()}`)
  await fetch(`${url}/rest/v1/game_moves`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      room_id: roomId,
      ply: 1,
      from_square: 'e2',
      to_square: 'e4',
      san: 'e4',
      white_time_ms: 298000,
      black_time_ms: 300000,
    }),
  })
  for (const seat of ['white', 'black']) {
    await fetch(`${url}/rest/v1/rpc/create_game_session`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        p_token: `ca-${seat}-${roomId}`,
        p_room_id: roomId,
        p_player_id: `g:clock-authority-${seat === 'white' ? 'w' : 'b'}`,
        p_player_name: seat === 'white' ? 'ساعت‌سنج' : 'حریف',
        p_color: seat,
        p_client_id: `g:clock-authority-${seat}`,
      }),
    })
  }
  const white = { token: `ca-white-${roomId}` }
  const black = { token: `ca-black-${roomId}` }

  // Black is to move and their clock is already gone.
  const res = await move(base, roomId, black.token, 'g8', 'f6')
  expect(res.status).toBe(409)
  expect(String((res.body.error as { code?: string })?.code)).toBe('TIMEOUT')
  const snapshot = res.body.snapshot as { status?: string; winner?: string } | undefined
  expect(snapshot?.status).toBe('timeout')
  expect(snapshot?.winner).toBe('white')

  const after = await readRow(roomId)
  // The position was never advanced: the move did not happen.
  expect(after?.fen).toBe(fenAfterE4)
  const moves = await fetch(`${url}/rest/v1/game_moves?room_id=eq.${roomId}&select=ply`, {
    headers,
  }).then((r) => r.json() as Promise<Array<unknown>>)
  expect(moves).toHaveLength(1)
})

test('a bot game has no clock to charge', async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, 'clock')
  const cookie = (await page.context().cookies())
    .map((entry) => `${entry.name}=${entry.value}`)
    .join('; ')
  const base = 'http://127.0.0.1:3001'
  const created = await fetch(`${base}/api/chess/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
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
