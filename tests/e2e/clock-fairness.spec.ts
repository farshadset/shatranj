import { test, expect } from '@playwright/test'
import { requireDataApi } from './data-api-guard'

import { lagGainMs } from '@/lib/chess/lag-compensation'

/**
 * What a mover's clock is charged, and who pays for the wire.
 *
 * Three promises held here:
 *
 * The mirror writes its charge, not a second one. The overlay charges the
 * mover in memory, and the database write that follows records that charge;
 * the write carries no `movedColor`, which is what keeps `apply_game_move` in
 * its pass-through branch instead of charging again from the previous write's
 * anchor to the moment the checkpoint fired. Before that guard existed, the
 * database held a clock that drained faster than the game did.
 *
 * A claimed lag is softened by a bounded refund. A poll that reports the
 * browser's own round trip arms the seat's bank; the move that follows is
 * charged only for the time the refund does not cover, and the bank shrinks
 * by what it spent and refills by the per-move gain — so a padded claim
 * softens moves inside a budget and buys nothing beyond it.
 *
 * The overlay reads the database's wall. `db_clock_ms` is what the process
 * measures its offset against; the reading itself is all a test can hold,
 * short of moving the two walls apart.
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

test('the per-move gain scales with the clock and never passes a second', () => {
  // lichess's quota shape: a bullet clock earns less per move than a classical
  // one, and nothing earns more than the second chess.com refunds. The length
  // estimate is the initial time plus the increment over a forty-move game.
  expect(lagGainMs(300_000, 0)).toBe(1_000) // 5+0 caps
  expect(lagGainMs(180_000, 2_000)).toBe(1_000) // 3+2 caps
  expect(lagGainMs(180_000, 0)).toBe(870) // 3+0
  expect(lagGainMs(60_000, 0)).toBe(390) // 1+0, the bullet value
  expect(lagGainMs(0, 0)).toBe(150) // the floor term alone
})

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
      name: 'انصاف',
      timeControlMinutes: minutes,
      incrementSeconds: 0,
      clientId: 'g:clock-fairness-w',
    }),
  }).then((r) => r.json() as Promise<{ snapshot: { roomId: string }, session: SessionPayload }>)
  const roomId = created.snapshot.roomId
  CREATED_ROOMS.add(roomId)

  const joined = await fetch(`${base}/api/chess/rooms/${roomId}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'حریف', clientId: 'g:clock-fairness-b' }),
  }).then((r) => r.json() as Promise<{ snapshot: { roomId: string }, session: SessionPayload }>)

  return { roomId, white: created.session, black: joined.session }
}

const readRow = async (roomId: string) => {
  const { url, headers } = rest()
  return fetch(`${url}/rest/v1/games?room_id=eq.${roomId}&select=*`, { headers })
    .then((r) => r.json() as Promise<Array<Record<string, unknown>>>)
    .then((rows) => rows[0])
}

const readMoveRows = async (roomId: string) => {
  const { url, headers } = rest()
  return fetch(
    `${url}/rest/v1/game_moves?room_id=eq.${roomId}&select=ply,white_time_ms,black_time_ms,lag_claim_ms,lag_refund_ms&order=ply.asc`,
    { headers }
  ).then((r) => r.json() as Promise<Array<Record<string, unknown>>>)
}

/** Polls the room, optionally claiming how long the browser's own round trip took. */
const poll = async (base: string, roomId: string, token: string, claimedLagMs?: number) => {
  const headers: Record<string, string> = { 'x-room-token': token }
  if (claimedLagMs !== undefined) headers['x-chess-lag'] = String(claimedLagMs)
  return fetch(`${base}/api/chess/rooms/${roomId}`, { headers })
    .then((r) => r.json() as Promise<{ snapshot: Record<string, unknown> }>)
    .then((r) => r.snapshot)
}

const move = async (base: string, roomId: string, token: string, from: string, to: string) =>
  fetch(`${base}/api/chess/rooms/${roomId}/move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, from, to }),
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }))

test('a mirrored write records the charge memory made, and does not charge again', async () => {
  const base = 'http://127.0.0.1:3001'
  const { roomId, white } = await pairUp(base)

  // Two seconds of thinking, then the move. The charge is made in memory at
  // that moment; the idle checkpoint carries it to the database five seconds
  // later. The row must hold the charge as it was made, not the elapsed the
  // database would measure from the move's anchor to the write.
  await new Promise((r) => setTimeout(r, 2000))
  const res = await move(base, roomId, white.token, 'e2', 'e4')
  expect(res.status).toBe(200)

  await expect
    .poll(async () => (await readMoveRows(roomId)).length, { timeout: 15_000 })
    .toBe(1)

  const row = await readRow(roomId)
  const whiteMs = Number(row?.white_time_ms)
  // The charge was about two seconds. The second charge the database used to
  // make — from the anchor to the checkpoint, another five seconds — would put
  // the row near 293000.
  expect(whiteMs).toBeGreaterThanOrEqual(295_000)
  expect(whiteMs).toBeLessThanOrEqual(299_500)
  expect(Number(row?.black_time_ms)).toBe(300_000)

  // The move record carries the same numbers the row does.
  const moveRows = await readMoveRows(roomId)
  expect(Number(moveRows[0]?.white_time_ms)).toBe(whiteMs)
  expect(Number(moveRows[0]?.black_time_ms)).toBe(300_000)
})

test('a claimed lag softens the charge inside the seat bank, and no further', async () => {
  const base = 'http://127.0.0.1:3001'
  const { roomId, white, black } = await pairUp(base)

  // The bank for this time control starts at three seconds and refunds a
  // second a move. White claims a five-second round trip — more than the
  // bank — and spends about two seconds thinking: the refund covers all of
  // it. Every poll for a seat carries its claim, the way the real client
  // does; a poll without one reports a perfect connection, and that is what
  // the last step below leans on.
  await poll(base, roomId, white.token, 5000)
  await new Promise((r) => setTimeout(r, 2000))
  const first = await move(base, roomId, white.token, 'e2', 'e4')
  expect(first.status).toBe(200)
  const afterFirst = await poll(base, roomId, white.token, 5000)
  expect(afterFirst.whiteTimeMs).toBe(300_000)

  // Black claims four seconds against the same fresh bank, thinks about a
  // second and a half: also covered.
  await poll(base, roomId, black.token, 4000)
  await new Promise((r) => setTimeout(r, 1500))
  const second = await move(base, roomId, black.token, 'e7', 'e5')
  expect(second.status).toBe(200)
  const afterSecond = await poll(base, roomId, black.token, 4000)
  expect(afterSecond.blackTimeMs).toBe(300_000)

  // White drew the bank down to a second, and it refills by a second per
  // move: the same claim now softens one second of the two, and the charge
  // lands for the rest.
  await new Promise((r) => setTimeout(r, 2000))
  const third = await move(base, roomId, white.token, 'g1', 'f3')
  expect(third.status).toBe(200)
  const afterThird = await poll(base, roomId, white.token, 5000)
  const whiteMs = Number(afterThird.whiteTimeMs)
  expect(whiteMs).toBeGreaterThanOrEqual(298_000)
  expect(whiteMs).toBeLessThanOrEqual(299_500)

  // A poll that reports no lag is a claim of a perfect connection, and the
  // mover is charged in full for what they spent.
  await poll(base, roomId, black.token)
  await new Promise((r) => setTimeout(r, 1200))
  const fourth = await move(base, roomId, black.token, 'b8', 'c6')
  expect(fourth.status).toBe(200)
  const afterFourth = await poll(base, roomId, black.token)
  const blackMs = Number(afterFourth.blackTimeMs)
  expect(blackMs).toBeGreaterThanOrEqual(298_300)
  expect(blackMs).toBeLessThanOrEqual(299_700)

  // The refund policy is written down on the move rows, not just acted on:
  // what each seat claimed and what the bank actually let it draw. Without
  // these two columns the only evidence was the resulting clock, which cannot
  // say whether a move was cheap because of lag or because nobody thought.
  await expect
    .poll(async () => (await readMoveRows(roomId)).length, { timeout: 15_000 })
    .toBe(4)
  const lagRows = await readMoveRows(roomId)
  const lagged = lagRows.map((row) => ({
    ply: Number(row.ply),
    claim: Number(row.lag_claim_ms),
    refund: Number(row.lag_refund_ms),
  }))
  expect(lagged).toEqual([
    { ply: 1, claim: 5_000, refund: 3_000 },
    { ply: 2, claim: 4_000, refund: 3_000 },
    // White's bank fell to one second and refilled by one: the claim was
    // five seconds, the bank paid one.
    { ply: 3, claim: 5_000, refund: 1_000 },
    // A poll with no claim reported a perfect connection.
    { ply: 4, claim: 0, refund: 0 },
  ])
})

test('the database wall the overlay reads against answers in milliseconds', async () => {
  const { url, headers } = rest()
  const res = await fetch(`${url}/rest/v1/rpc/db_clock_ms`, {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  })
  expect(res.ok).toBe(true)
  const ms = Number(await res.json())
  expect(Number.isFinite(ms)).toBe(true)
  // The local stack shares this machine's clock; anything far from the test's
  // own reading means the offset the overlay measured is built on sand.
  expect(Math.abs(ms - Date.now())).toBeLessThan(5_000)
})
