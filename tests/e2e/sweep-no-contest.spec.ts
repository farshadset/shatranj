import { test, expect } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeAll(requireDataApi);

/**
 * The hourly sweep must not record a result for a game that never was one.
 *
 * Rows are planted straight in the database and the sweep is called with a
 * batch limit of one, on a room stamped as the oldest candidate, so each run
 * closes exactly the room under test and nothing else on the shared stack.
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

const supabase = () => ({
  url: env('SUPABASE_URL'),
  headers: {
    apikey: env('SUPABASE_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY'),
    Authorization: `Bearer ${env('SUPABASE_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY')}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  },
})

const CREATED_ROOMS = new Set<string>()

const cleanupRooms = async () => {
  const { url, headers } = supabase()
  if (!url || !headers.apikey || CREATED_ROOMS.size === 0) return
  const filter = `room_id=in.(${[...CREATED_ROOMS].join(',')})`
  // game_first_move cascades from games, but deleting it first keeps the
  // cleanup honest if that foreign key ever changes.
  for (const table of ['game_first_move', 'game_moves', 'game_chat', 'game_sessions', 'games']) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'DELETE', headers })
  }
  CREATED_ROOMS.clear()
}

test.afterEach(cleanupRooms)

const roomId = (tag: string) =>
  `${tag}${Date.now().toString(16)}${Math.floor(Math.random() * 0xffff).toString(16)}`.slice(0, 16)

const insertGame = async (row: Record<string, unknown>) => {
  const { url, headers } = supabase()
  CREATED_ROOMS.add(row.room_id as string)
  const response = await fetch(`${url}/rest/v1/games`, {
    method: 'POST',
    headers,
    body: JSON.stringify(row),
  })
  expect(response.ok, await response.text()).toBe(true)
}

const insertFirstMove = async (row: Record<string, unknown>) => {
  const { url, headers } = supabase()
  const response = await fetch(`${url}/rest/v1/game_first_move`, {
    method: 'POST',
    headers,
    body: JSON.stringify(row),
  })
  expect(response.ok, await response.text()).toBe(true)
}

const readGame = async (id: string) => {
  const { url, headers } = supabase()
  const response = await fetch(
    `${url}/rest/v1/games?room_id=eq.${id}&select=status,winner,draw_reason,active_since`,
    { headers },
  )
  const rows = await response.json()
  expect(rows.length).toBe(1)
  return rows[0] as { status: string; winner: string | null; draw_reason: string | null }
}

const readFirstMove = async (id: string) => {
  const { url, headers } = supabase()
  const response = await fetch(
    `${url}/rest/v1/game_first_move?room_id=eq.${id}&select=aborted_at,cleared_at`,
    { headers },
  )
  const rows = await response.json()
  expect(rows.length).toBe(1)
  return rows[0] as { aborted_at: string | null; cleared_at: string | null }
}

/** Runs the sweep for exactly one row: the room stamped oldest. */
const sweepOne = async () => {
  const { url, headers } = supabase()
  const response = await fetch(`${url}/rest/v1/rpc/close_stale_games`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ p_abandoned_after: '24 hours', p_batch_limit: 1 }),
  })
  const body = await response.text()
  expect(response.ok, body).toBe(true)
  const rows = JSON.parse(body) as Array<{
    closed_waiting: number
    closed_flag_fall: number
    closed_abandoned: number
    closed_no_contest: number
  }>
  return rows[0]
}

const oldest = '2020-01-01T00:00:00Z'

const baseGame = (id: string) => ({
  room_id: id,
  fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  time_control_ms: 300_000,
  increment_ms: 0,
  white_player: { id: 'w', name: 'W' },
  black_player: { id: 'b', name: 'B' },
  white_player_id: 'w-id',
  black_player_id: 'b-id',
  opponent_is_bot: false,
  updated_at: oldest,
})

test('a flag fall on a side that never moved is closed as no contest', async () => {
  const id = roomId('nc')
  await insertGame({
    ...baseGame(id),
    status: 'active',
    turn: 'black',
    move_count: 1,
    white_time_ms: 300_000,
    black_time_ms: 1_000,
    active_since: new Date(Date.now() - 60_000).toISOString(),
  })

  const closed = await sweepOne()
  expect(closed.closed_no_contest).toBe(1)
  expect(closed.closed_flag_fall).toBe(0)

  const row = await readGame(id)
  expect(row.status).toBe('draw')
  expect(row.winner).toBeNull()
  expect(row.draw_reason).toBe('aborted: no contest')
})

test('a flag fall on a side that did move keeps its win', async () => {
  const id = roomId('fl')
  await insertGame({
    ...baseGame(id),
    status: 'active',
    turn: 'black',
    move_count: 2,
    white_time_ms: 300_000,
    black_time_ms: 1_000,
    active_since: new Date(Date.now() - 60_000).toISOString(),
  })

  const closed = await sweepOne()
  expect(closed.closed_flag_fall).toBe(1)
  expect(closed.closed_no_contest).toBe(0)

  const row = await readGame(id)
  expect(row.status).toBe('timeout')
  expect(row.winner).toBe('white')
})

test('an opening window that ran out is aborted even with both clocks full', async () => {
  const id = roomId('op')
  await insertGame({
    ...baseGame(id),
    status: 'active',
    turn: 'white',
    move_count: 0,
    white_time_ms: 300_000,
    black_time_ms: 300_000,
    active_since: new Date().toISOString(),
  })
  await insertFirstMove({
    room_id: id,
    started_at: new Date(Date.now() - 120_000).toISOString(),
    seconds: 60,
  })

  const closed = await sweepOne()
  expect(closed.closed_no_contest).toBe(1)

  const row = await readGame(id)
  expect(row.status).toBe('draw')
  expect(row.winner).toBeNull()
  expect(row.draw_reason).toBe('aborted: nobody made the first move')

  const firstMove = await readFirstMove(id)
  expect(firstMove.aborted_at).not.toBeNull()
})

test('black letting the first-move window run out after white moved is no contest', async () => {
  const id = roomId('ob')
  await insertGame({
    ...baseGame(id),
    status: 'active',
    turn: 'black',
    move_count: 1,
    white_time_ms: 300_000,
    black_time_ms: 300_000,
    active_since: new Date().toISOString(),
  })
  await insertFirstMove({
    room_id: id,
    started_at: new Date(Date.now() - 120_000).toISOString(),
    seconds: 60,
  })

  const closed = await sweepOne()
  expect(closed.closed_no_contest).toBe(1)

  const row = await readGame(id)
  expect(row.status).toBe('draw')
  expect(row.winner).toBeNull()
  expect(row.draw_reason).toBe('aborted: no contest')

  const firstMove = await readFirstMove(id)
  expect(firstMove.aborted_at).not.toBeNull()
})
