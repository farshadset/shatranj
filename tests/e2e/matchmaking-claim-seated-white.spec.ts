import { test, expect } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

test.beforeAll(requireDataApi)

/**
 * A queue room is not claimable until its creator is actually seated in it.
 *
 * createRoom inserts the games row (white_player_id null, matchmaking_open true)
 * before joinGame seats the creator. claim_waiting_room used to take that row in
 * its white branch, so a seeker arriving inside that window became white and the
 * creator's join then failed with STALE_VERSION. The row below is that exact
 * window, built straight through the service-role REST so no app code can close
 * it first.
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

const claim = async (body: {
  playerId: string
  timeControlMs: number
  incrementMs: number
}): Promise<unknown[]> => {
  const { url, headers } = rest()
  const response = await fetch(`${url}/rest/v1/rpc/claim_waiting_room`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      p_player_id: body.playerId,
      p_player_name: 'مدعی',
      p_time_control_ms: body.timeControlMs,
      p_increment_ms: body.incrementMs,
      p_match_any_time_control: false,
      p_exclude_room_id: null,
      p_client_id: null,
      p_player_rating: null,
    }),
  })
  const text = await response.text()
  expect(response.ok, text).toBe(true)
  return JSON.parse(text) as unknown[]
}

test('a waiting row with no white seat cannot be claimed', async () => {
  const { url, headers } = rest()
  const roomId = `seated-${randomUUID().slice(0, 8)}`
  CREATED_ROOMS.add(roomId)

  // Unique clock: claim matches on the exact pair, so a leftover room on the
  // shared database cannot answer an RPC that was meant for this row.
  const timeControlMs = 1_500_000_000 + Math.floor(Math.random() * 400_000_000)
  const incrementMs = 3

  const insert = await fetch(`${url}/rest/v1/games`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      room_id: roomId,
      status: 'waiting',
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      turn: 'white',
      time_control_ms: timeControlMs,
      increment_ms: incrementMs,
      matchmaking_open: true,
      matchmaking_expires_at: null,
    }),
  })
  expect(insert.ok, await insert.text()).toBe(true)

  const refused = await claim({
    playerId: `g:seated-claimant-${randomUUID().slice(0, 6)}`,
    timeControlMs,
    incrementMs,
  })
  expect(refused, 'a room with no white seat must not be claimed').toEqual([])

  const row = (await fetch(
    `${url}/rest/v1/games?room_id=eq.${roomId}&select=status,white_player_id,black_player_id`,
    { headers },
  ).then((response) => response.json())) as Array<{
    status: string
    white_player_id: string | null
    black_player_id: string | null
  }>
  expect(row[0].status).toBe('waiting')
  expect(row[0].white_player_id).toBeNull()
  expect(row[0].black_player_id).toBeNull()

  const organise = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      white_player_id: 'g:seated-host',
      white_player: { id: 'g:seated-host', name: 'میزبان' },
    }),
  })
  expect(organise.ok, await organise.text()).toBe(true)

  // A seated host is one with a session at the board: the claim also asks
  // whether that session has been seen recently, so the row is written here
  // the way joining writes it (last_seen_at defaults to now).
  const session = await fetch(`${url}/rest/v1/game_sessions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      token_hash: `seated-host-${randomUUID()}`,
      room_id: roomId,
      player_id: 'g:seated-host',
      player_name: 'میزبان',
      color: 'white',
      client_id: '',
    }),
  })
  expect(session.ok, await session.text()).toBe(true)

  const claimant = `g:seated-claimant-${randomUUID().slice(0, 6)}`
  const claimed = (await claim({ playerId: claimant, timeControlMs, incrementMs })) as Array<{
    out_room_id: string
    out_color: string
    out_status: string
  }>
  expect(claimed).toHaveLength(1)
  expect(claimed[0].out_room_id).toBe(roomId)
  expect(claimed[0].out_color).toBe('black')
  expect(claimed[0].out_status).toBe('active')

  const active = (await fetch(
    `${url}/rest/v1/games?room_id=eq.${roomId}&select=status,black_player_id`,
    { headers },
  ).then((response) => response.json())) as Array<{
    status: string
    black_player_id: string | null
  }>
  expect(active[0].status).toBe('active')
  expect(active[0].black_player_id).toBe(claimant)
})
