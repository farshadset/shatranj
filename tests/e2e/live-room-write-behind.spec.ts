import { test, expect } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'

/**
 * The room a move happens in is memory; the database is the record.
 *
 * A live game's writes are checkpointed: eight buffered plies, five idle
 * seconds, or the move that ends the game — whichever comes first. The opening
 * two plies are the exception: the per-side opening windows change hands with
 * each of them, so those mirror immediately and later moves buffer. The join
 * seeds the overlay, so every move after the opening buffers. Correspondence
 * games keep the old one-write-per-move mirror, because their next reader is
 * days away. These tests hold that arrangement to its promises: the mover
 * hears back without waiting for a write, a quiet game reaches the database
 * within the idle window, a checkpoint lands in order under the version guard,
 * a poll mid-game sees moves the database does not have yet, a flag still
 * settles the row at once, a control action taken while moves are buffered
 * does not lose them, a row finished by something outside the process is
 * adopted rather than overwritten, and a bot game's clocks are never touched.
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

const pairUp = async (base: string, minutes = 5) => {
  const created = await fetch(`${base}/api/chess/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'حافظه',
      timeControlMinutes: minutes,
      incrementSeconds: 0,
      clientId: 'g:write-behind-w',
    }),
  }).then((r) => r.json() as Promise<{ snapshot: { roomId: string }, session: SessionPayload }>)
  const roomId = created.snapshot.roomId
  CREATED_ROOMS.add(roomId)

  const joined = await fetch(`${base}/api/chess/rooms/${roomId}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'حریف', clientId: 'g:write-behind-b' }),
  }).then((r) => r.json() as Promise<{ snapshot: { roomId: string; version: number }, session: SessionPayload }>)

  return { roomId, white: created.session, black: joined.session, version: joined.snapshot.version }
}

const readRow = async (roomId: string) => {
  const { url, headers } = rest()
  return fetch(`${url}/rest/v1/games?room_id=eq.${roomId}&select=*`, { headers })
    .then((r) => r.json() as Promise<Array<Record<string, unknown>>>)
    .then((rows) => rows[0])
}

const readMoveRows = async (roomId: string) => {
  const { url, headers } = rest()
  return fetch(`${url}/rest/v1/game_moves?room_id=eq.${roomId}&select=ply,san,white_time_ms,black_time_ms&order=ply.asc`, { headers })
    .then((r) => r.json() as Promise<Array<Record<string, unknown>>>)
}

const move = async (base: string, roomId: string, token: string, from: string, to: string) =>
  fetch(`${base}/api/chess/rooms/${roomId}/move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, from, to }),
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }))

const snapshot = async (base: string, roomId: string, token: string) =>
  fetch(`${base}/api/chess/rooms/${roomId}`, { headers: { 'x-room-token': token } })
    .then((r) => r.json() as Promise<{ snapshot: Record<string, unknown> }>)
    .then((r) => r.snapshot)

test('a move answers from memory and the database does not see it yet', async () => {
  const base = 'http://127.0.0.1:3001'
  const { roomId, white, black, version } = await pairUp(base)

  // The opening pair mirrors at once so each side's window reaches the database
  // with the move that opens it.
  const first = await move(base, roomId, white.token, 'e2', 'e4')
  expect(first.status).toBe(200)
  const second = await move(base, roomId, black.token, 'e7', 'e5')
  expect(second.status).toBe(200)
  const opening = await readMoveRows(roomId)
  expect(opening.map((r) => r.san)).toEqual(['e4', 'e5'])
  const afterOpening = await readRow(roomId)
  expect(afterOpening?.turn).toBe('white')
  expect(Number(afterOpening?.version)).toBe(version + 2)

  // The third ply sits in the buffer: the checkpoint is five idle seconds away,
  // so the database has not seen it yet even though the move has answered.
  const third = await move(base, roomId, white.token, 'g1', 'f3')
  expect(third.status).toBe(200)
  const snap = third.body.snapshot as Record<string, unknown>
  expect(snap.version).toBe(version + 3)
  expect(await readMoveRows(roomId)).toHaveLength(2)

  // The idle checkpoint lands it within the window, and the move row carries
  // the position after the move.
  await expect
    .poll(async () => (await readMoveRows(roomId)).length, { timeout: 15_000 })
    .toBe(3)
  expect((await readMoveRows(roomId))[2]?.san).toBe('Nf3')
  const row = await readRow(roomId)
  expect(row?.turn).toBe('black')
  expect(String(row?.fen)).toContain('N')

  // The next move buffers again, and the following checkpoint lands it.
  const fourth = await move(base, roomId, black.token, 'b8', 'c6')
  expect(fourth.status).toBe(200)
  expect((fourth.body.snapshot as Record<string, unknown>).version).toBe(version + 4)
  expect(await readMoveRows(roomId)).toHaveLength(3)
  await expect
    .poll(async () => (await readMoveRows(roomId)).map((r) => r.san).join(' '), { timeout: 15_000 })
    .toBe('e4 e5 Nf3 Nc6')
})

test('a burst of eight buffered plies is checkpointed in order, one version at a time', async () => {
  const base = 'http://127.0.0.1:3001'
  const { roomId, white, black, version } = await pairUp(base)

  // Eight plies fill the buffer to its checkpoint, so the writes land the
  // moment the eighth move answers — not at the idle timer's pleasure.
  const plies: Array<[string, string, string]> = [
    [white.token, 'e2', 'e4'],
    [black.token, 'e7', 'e5'],
    [white.token, 'g1', 'f3'],
    [black.token, 'b8', 'c6'],
    [white.token, 'f1', 'b5'],
    [black.token, 'a7', 'a6'],
    [white.token, 'b5', 'c6'],
    [black.token, 'd7', 'c6'],
  ]
  for (const [token, from, to] of plies) {
    const res = await move(base, roomId, token, from, to)
    expect(res.status).toBe(200)
  }

  await expect
    .poll(async () => (await readMoveRows(roomId)).map((r) => r.san).join(' '), { timeout: 10_000 })
    .toBe('e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6')
  const row = await readRow(roomId)
  expect(Number(row?.version)).toBe(version + 8)
  expect(row?.turn).toBe('white')
})

test('a poll mid-game sees moves the database has not mirrored yet', async () => {
  const base = 'http://127.0.0.1:3001'
  const { roomId, white, black } = await pairUp(base)

  const first = await move(base, roomId, white.token, 'e2', 'e4')
  expect(first.status).toBe(200)
  const second = await move(base, roomId, black.token, 'e7', 'e5')
  expect(second.status).toBe(200)
  const third = await move(base, roomId, white.token, 'g1', 'f3')
  expect(third.status).toBe(200)
  const snapVersion = ((third.body.snapshot as Record<string, unknown>).version as number)
  const fourth = await move(base, roomId, black.token, 'b8', 'c6')
  expect(fourth.status).toBe(200)

  // Both seats are still inside the idle window, so the database is behind the
  // room by the two buffered plies — the poll answers from memory anyway, and
  // the version the first seat holds is the one the room is at.
  expect(await readMoveRows(roomId)).toHaveLength(2)
  const polled = await snapshot(base, roomId, black.token)
  expect(polled.version).toBe(snapVersion + 1)
  const moves = polled.moves as Array<{ san: string }>
  expect(moves.map((m) => m.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6'])
})

test('a flag falls in memory and still settles the row', async () => {
  const base = 'http://127.0.0.1:3001'
  const { url, headers } = rest()
  const roomId = `wb-mem-flag-${Date.now()}`
  CREATED_ROOMS.add(roomId)

  // A room built outside the API, with a 3000ms clock, so the flag falls
  // within the test's patience. The first move goes through the database
  // path (nothing is seeded yet) and its write is what seeds the room.
  const insertRes = await fetch(`${url}/rest/v1/games`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      room_id: roomId,
      status: 'active',
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      turn: 'white',
      white_player_id: 'g:wb-mem-w',
      black_player_id: 'g:wb-mem-b',
      white_player: { id: 'g:wb-mem-w', name: 'سفید', color: 'white' },
      black_player: { id: 'g:wb-mem-b', name: 'سیاه', color: 'black' },
      white_time_ms: 3000,
      black_time_ms: 3000,
      time_control_ms: 3000,
      increment_ms: 0,
      active_since: new Date().toISOString(),
      version: 1,
    }),
  })
  expect(insertRes.ok).toBe(true)

  for (const seat of ['white', 'black']) {
    const res = await fetch(`${url}/rest/v1/rpc/create_game_session`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        p_token: `wb-mem-${seat}`,
        p_room_id: roomId,
        p_player_id: `g:wb-mem-${seat === 'white' ? 'w' : 'b'}`,
        p_player_name: seat === 'white' ? 'سفید' : 'سیاه',
        p_color: seat,
        p_client_id: `g:wb-mem-${seat}`,
      }),
    })
    expect(res.ok).toBe(true)
  }

  // White spends none of the patience: the move lands while white's clock
  // still has room, and black's clock starts running from the anchor the
  // write moved forward. Black answers before their clock runs out, so the
  // later fall is on a side that has moved and is a real loss on time.
  const first = await move(base, roomId, 'wb-mem-white', 'e2', 'e4')
  expect(first.status).toBe(200)
  const second = await move(base, roomId, 'wb-mem-black', 'e7', 'e5')
  expect(second.status).toBe(200)

  // White sits on their hands. Polls answer from memory: settled, with the
  // reason history classifies.
  await expect
    .poll(async () => (await snapshot(base, roomId, 'wb-mem-white')).status, {
      timeout: 10_000,
      intervals: [250],
    })
    .toBe('timeout')
  const polled = await snapshot(base, roomId, 'wb-mem-white')
  expect(polled.winner).toBe('black')
  expect(polled.drawReason).toBe('White ran out of time')

  // A write that ends the game is mirrored at once: zeros on both clocks,
  // anchor cleared.
  await expect
    .poll(async () => (await readRow(roomId))?.status, { timeout: 10_000 })
    .toBe('timeout')
  const row = await readRow(roomId)
  expect(row?.winner).toBe('black')
  expect(row?.draw_reason).toBe('White ran out of time')
  expect(Number(row?.white_time_ms)).toBe(0)
  expect(Number(row?.black_time_ms)).toBeGreaterThan(0)
  expect(row?.active_since).toBeNull()
})

test('a resignation while moves are still buffered keeps the moves', async () => {
  const base = 'http://127.0.0.1:3001'
  const { roomId, white, black } = await pairUp(base)

  // Two moves first: a resignation before the opening completes is recorded
  // as an abandonment instead, and this test wants the ordinary one.
  const first = await move(base, roomId, white.token, 'e2', 'e4')
  expect(first.status).toBe(200)
  const second = await move(base, roomId, black.token, 'e7', 'e5')
  expect(second.status).toBe(200)
  const third = await move(base, roomId, white.token, 'g1', 'f3')
  expect(third.status).toBe(200)
  const fourth = await move(base, roomId, black.token, 'b8', 'c6')
  expect(fourth.status).toBe(200)
  // The opening mirror landed, but the next two plies are still buffered.
  expect(await readMoveRows(roomId)).toHaveLength(2)

  const resign = await fetch(`${base}/api/chess/rooms/${roomId}/resign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: white.token }),
  })
  expect(resign.status).toBe(200)

  // Control actions flush what is buffered first, so the history keeps every
  // move even though the checkpoint never fired.
  await expect
    .poll(async () => (await readMoveRows(roomId)).length, { timeout: 10_000 })
    .toBe(4)
  const row = await readRow(roomId)
  expect(row?.status).toBe('checkmate')
  expect(row?.winner).toBe('black')
  expect(String(row?.draw_reason)).toContain('resigned')
})

test('a row finished outside the process is adopted, not overwritten', async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, 'adopt')
  const cookie = (await page.context().cookies())
    .map((entry) => `${entry.name}=${entry.value}`)
    .join('; ')
  const base = 'http://127.0.0.1:3001'
  const created = await fetch(`${base}/api/chess/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({
      name: 'حافظه',
      timeControlMinutes: 5,
      incrementSeconds: 0,
      clientId: 'g:write-behind-adopt',
      botLevelId: '300',
    }),
  }).then((r) => r.json() as Promise<{ snapshot: { roomId: string }, session: SessionPayload }>)
  const roomId = created.snapshot.roomId
  CREATED_ROOMS.add(roomId)

  const res = await move(base, roomId, created.session.token, 'e2', 'e4')
  expect(res.status).toBe(200)

  // The bot's reply mirrors with the opening, so later plies are what ride the
  // overlay while the database has not seen them.
  const bot = await fetch(`${base}/api/chess/rooms/${roomId}/bot-move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: created.session.token, from: 'e7', to: 'e5' }),
  })
  expect(bot.status).toBe(200)
  const later = await move(base, roomId, created.session.token, 'g1', 'f3')
  expect(later.status).toBe(200)
  const botLater = await fetch(`${base}/api/chess/rooms/${roomId}/bot-move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: created.session.token, from: 'b8', to: 'c6' }),
  })
  expect(botLater.status).toBe(200)
  expect(await readMoveRows(roomId)).toHaveLength(2)

  // Something outside the room's process closes the game — the hourly clock
  // closer does exactly this, version bump included.
  const { url, headers } = rest()
  const row = await readRow(roomId)
  const patch = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      status: 'checkmate',
      winner: 'black',
      draw_reason: 'White resigned',
      version: Number(row?.version) + 1,
    }),
  })
  expect(patch.ok).toBe(true)

  // The buffered writes' next mirror fails its version check, the finished
  // row is adopted, and the page learns the game is over.
  await expect
    .poll(async () => (await snapshot(base, roomId, created.session.token)).status, {
      timeout: 15_000,
    })
    .toBe('checkmate')

  // And past the idle window the buffered moves have not resurrected the
  // game: the row stays finished, and the moves that were in flight stay
  // lost rather than replayed over the verdict.
  await new Promise((resolve) => setTimeout(resolve, 7_000))
  const settled = await readRow(roomId)
  expect(settled?.status).toBe('checkmate')
  expect(Number(settled?.version)).toBe(Number(row?.version) + 1)
  expect((await readMoveRows(roomId)).map((r) => r.san)).toEqual(['e4', 'e5'])
})

test('an active row advanced outside the mirror is adopted so chat is not blocked', async () => {
  const base = 'http://127.0.0.1:3001'
  const { roomId, white, black, version } = await pairUp(base)

  for (const [token, from, to] of [
    [white.token, 'e2', 'e4'],
    [black.token, 'e7', 'e5'],
    [white.token, 'g1', 'f3'],
  ] as const) {
    const played = await move(base, roomId, token, from, to)
    expect(played.status).toBe(200)
  }

  // The third ply is buffered. Another writer advances the still-active row,
  // which is what a second instance or a racing client looks like to this process.
  const { url, headers } = rest()
  const patch = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ version: version + 10 }),
  })
  expect(patch.ok).toBe(true)

  // Chat flushes the room first. The flush hits the stale version; the row is
  // active and must be adopted, not retried forever: otherwise every chat
  // message in the room answers 503 PERSISTENCE_UNAVAILABLE.
  const chat = await fetch(`${base}/api/chess/rooms/${roomId}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: white.token, kind: 'text', value: 'سلام' }),
  })
  expect(chat.status).toBe(200)
  const payload = (await chat.json()) as {
    snapshot?: { chatMessages?: Array<{ value?: string }> }
  }
  expect(payload.snapshot?.chatMessages?.some((message) => message.value === 'سلام')).toBe(true)

  const rows = await fetch(
    `${url}/rest/v1/game_chat?room_id=eq.${roomId}&select=value`,
    { headers }
  ).then((response) => response.json() as Promise<Array<{ value: string }>>)
  expect(rows.some((row) => row.value === 'سلام')).toBe(true)
})

test('a correspondence game is still mirrored move by move', async () => {
  const base = 'http://127.0.0.1:3001'
  const created = await fetch(`${base}/api/chess/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'روزانه',
      timeControlMinutes: 1440,
      incrementSeconds: 0,
      clientId: 'g:write-behind-daily-w',
      lobbyOpen: true,
      correspondence: true,
    }),
  }).then((r) => r.json() as Promise<{ snapshot: { roomId: string }, session: SessionPayload }>)
  const roomId = created.snapshot.roomId
  CREATED_ROOMS.add(roomId)

  const joined = await fetch(`${base}/api/chess/rooms/${roomId}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'حریف', clientId: 'g:write-behind-daily-b' }),
  })
  expect(joined.status).toBe(200)

  // The correspondence room carries no live clock: the mover's write is
  // mirrored right away, exactly as it was before the checkpoint existed.
  // The mirror rides beside the response, so the row is read with a little
  // patience — but far less than the idle checkpoint would take.
  const res = await move(base, roomId, created.session.token, 'e2', 'e4')
  expect(res.status).toBe(200)
  await expect
    .poll(async () => (await readMoveRows(roomId)).length, {
      timeout: 2_500,
      intervals: [100],
    })
    .toBe(1)
  expect((await readMoveRows(roomId))[0]?.san).toBe('e4')
  const row = await readRow(roomId)
  expect(row?.turn).toBe('black')
})

test('a bot game is played in memory and mirrored without touching its clock', async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, 'mirror')
  const cookie = (await page.context().cookies())
    .map((entry) => `${entry.name}=${entry.value}`)
    .join('; ')
  const base = 'http://127.0.0.1:3001'
  const created = await fetch(`${base}/api/chess/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({
      name: 'حافظه',
      timeControlMinutes: 5,
      incrementSeconds: 0,
      clientId: 'g:write-behind-bot',
      botLevelId: '300',
    }),
  }).then((r) => r.json() as Promise<{ snapshot: { roomId: string }, session: SessionPayload }>)
  const roomId = created.snapshot.roomId
  CREATED_ROOMS.add(roomId)

  const res = await move(base, roomId, created.session.token, 'e2', 'e4')
  expect(res.status).toBe(200)

  // The bot answers through the same memory path.
  const bot = await fetch(`${base}/api/chess/rooms/${roomId}/bot-move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: created.session.token, from: 'e7', to: 'e5' }),
  })
  expect(bot.status).toBe(200)

  // The idle checkpoint carries both plies to the database together.
  await expect
    .poll(async () => (await readMoveRows(roomId)).map((r) => r.san).join(' '), { timeout: 15_000 })
    .toBe('e4 e5')
  const row = await readRow(roomId)
  expect(row?.white_time_ms).toBe(300000)
  expect(row?.black_time_ms).toBe(300000)
})
