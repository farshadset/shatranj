import { test, expect, type APIRequestContext } from '@playwright/test'

import { cleanupRooms, trackRoomId } from './room-cleanup'
import { requireDataApi } from './data-api-guard'

test.beforeAll(requireDataApi)
test.afterEach(cleanupRooms)
test.afterAll(cleanupRooms)

/**
 * The room's doorbell, as the browser now uses it.
 *
 * A room page holds one request on `/api/chess/rooms/<id>/events`; a write in that
 * room has to answer it immediately. This is the path that replaced the Supabase
 * Realtime broadcast, so the test is about the two things that make it safe to
 * replace: a write wakes the holder, and a token with no seat cannot hold one.
 */

const post = async (
  request: APIRequestContext,
  path: string,
  data: unknown,
) => {
  const response = await request.post(path, { data })
  return { status: response.status(), body: await response.json() }
}

/** Pairs two fresh guests in a room only this test can be matched into. */
const pairUp = async (request: APIRequestContext) => {
  const stamp = `${Date.now()}`
  // A private time control, so a leftover room from another run cannot be claimed.
  const minutes = 200 + (Date.now() % 400)
  const first = await post(request, '/api/chess/rooms', {
    name: 'Events-White',
    timeControlMinutes: minutes,
    incrementSeconds: 0,
    quickMatch: true,
    clientId: `g:events-w-${stamp}`,
  })
  const second = await post(request, '/api/chess/rooms', {
    name: 'Events-Black',
    timeControlMinutes: minutes,
    incrementSeconds: 0,
    quickMatch: true,
    clientId: `g:events-b-${stamp}`,
  })
  const roomId = first.body?.snapshot?.roomId as string
  expect(roomId, 'the first player did not get a room').toBeTruthy()
  expect(second.body?.snapshot?.roomId, 'the two were not paired').toBe(roomId)
  trackRoomId(roomId)
  return {
    roomId,
    whiteToken: first.body.session.token as string,
  }
}

test('a write answers a held doorbell immediately', async ({ request }) => {
  const { roomId, whiteToken } = await pairUp(request)

  const started = Date.now()
  const held = request.get(`/api/chess/rooms/${roomId}/events`, {
    headers: { 'x-room-token': whiteToken },
  })
  // Give the server a moment to register the waiter before ringing it.
  await new Promise((resolve) => setTimeout(resolve, 400))

  const moved = await post(request, `/api/chess/rooms/${roomId}/move`, {
    token: whiteToken,
    from: 'e2',
    to: 'e4',
  })
  expect(moved.status, 'e2e4 should be legal').toBe(200)

  const answer = await held
  expect(answer.status()).toBe(200)
  expect(await answer.json()).toEqual({ changed: true })
  // The request was held, not polled: the answer cannot arrive before the write.
  expect(Date.now() - started).toBeLessThan(5_000)
})

test('a token with no seat cannot hold a doorbell', async ({ request }) => {
  const { roomId } = await pairUp(request)

  const answer = await request.get(`/api/chess/rooms/${roomId}/events`, {
    headers: { 'x-room-token': 'not-a-real-seat' },
    timeout: 10_000,
  })
  expect(answer.status()).toBe(401)
})
