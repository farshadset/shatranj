import { test, expect, type Page } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeAll(requireDataApi);

// Bot games run server-side live analysis, which is closed to guests now.
test.beforeEach(async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, 'bars');
});

test.afterAll(cleanupGoogleAccounts);

/**
 * The four-bar connection marks beside the two names.
 *
 * The reader's own bars are lit by the round trip its own poll measures, so on a
 * dev server they must light at all — the exact level is whatever the machine is
 * doing. The opponent's bars are lit by what the server relays from the opponent's
 * polls, which is why a real second browser is needed: there is nothing to relay
 * from a seat that does not poll, and that absence is the bot game's assertion.
 */

const CREATED_ROOMS = new Set<string>()

/** Playwright does not load .env.local, so cleanup needs it explicitly. */
const supabaseEnv = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    const contents = readFileSync(resolve(process.cwd(), '.env.local'), 'utf8')
    for (const line of contents.split('\n')) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) {
        return rest.join('=').trim().replace(/^["']|["']$/g, '')
      }
    }
  } catch {
    // No .env.local; cleanup degrades to a no-op.
  }
  return ''
}

const deleteTrackedRooms = async () => {
  const roomIds = [...CREATED_ROOMS]
  if (roomIds.length === 0) return
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) return
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const filter = `room_id=in.(${roomIds.join(',')})`
  for (const table of ['game_moves', 'game_chat', 'game_sessions', 'games']) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'DELETE', headers })
  }
  CREATED_ROOMS.clear()
}

test.afterEach(async () => {
  await deleteTrackedRooms()
})

test.afterAll(async () => {
  await deleteTrackedRooms()
})

/** A guest who walks in from the home page and lands in the queue. */
const enterQueue = async (page: Page, optionId: string): Promise<string> => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByTestId(`online-time-option-${optionId}`).click()
  await page.getByTestId('guest-level-improver').click()
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 30_000 })
  const roomId = new URL(page.url()).searchParams.get('room') ?? ''
  CREATED_ROOMS.add(roomId)
  return roomId
}

test('a bot game shows the own bars and never the opponent bars', async ({ page }) => {
  await page.goto('/bot')
  await page.getByTestId('bot-level-300').click()
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 })
  CREATED_ROOMS.add(new URL(page.url()).searchParams.get('room') ?? '')
  await expect(page.getByTestId('chess-square-e2')).toBeVisible({ timeout: 60_000 })

  // The first poll has answered, so the mark is a measurement now.
  await expect(page.getByTestId('own-connection')).toBeVisible({ timeout: 30_000 })
  await expect
    .poll(
      async () =>
        Number((await page.getByTestId('own-connection').getAttribute('data-level')) ?? '0'),
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(1)

  // A bot has no browser to poll with, so there is nothing to relay: no bars.
  await expect(page.getByTestId('opponent-connection')).toHaveCount(0)
})

test('cutting the network blinks the own mark red and starts the countdown', async ({ page }) => {
  await page.goto('/bot')
  await page.getByTestId('bot-level-300').click()
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 })
  CREATED_ROOMS.add(new URL(page.url()).searchParams.get('room') ?? '')
  await expect(page.getByTestId('chess-square-e2')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('own-connection')).toBeVisible({ timeout: 30_000 })

  // The wire goes dead: every poll the page tries now fails.
  await page.route('**/api/chess/rooms/**', (route) => route.abort())

  // Two failed polls is what the page believes: the mark goes silent and the
  // server's thirty-second verdict appears beside it, counting.
  await expect(page.getByTestId('own-connection')).toHaveAttribute('data-level', '0', {
    timeout: 30_000,
  })
  await expect(page.getByTestId('own-connection-countdown')).toBeVisible()
  await expect(page.getByTestId('own-connection-countdown')).toContainText('ثانیه')

  // The wire comes back: the mark recovers and the countdown is gone.
  await page.unroute('**/api/chess/rooms/**')
  await expect
    .poll(
      async () =>
        Number((await page.getByTestId('own-connection').getAttribute('data-level')) ?? '0'),
      { timeout: 30_000 },
    )
    .toBeGreaterThanOrEqual(1)
  await expect(page.getByTestId('own-connection-countdown')).toHaveCount(0)
})

test('the silence rule decides the game like the clock does', async ({ request }) => {
  const stamp = Date.now()
  const match = async (name: string, clientId: string) => {
    const response = await request.post('/api/chess/rooms', {
      data: {
        name,
        timeControlMinutes: 10,
        incrementSeconds: 2,
        quickMatch: true,
        clientId,
      },
    })
    const body = await response.json()
    if (body?.snapshot?.roomId) CREATED_ROOMS.add(body.snapshot.roomId)
    return body
  }

  const a = await match(`Guest-SilentA${stamp}`, `silentA-${stamp}`)
  const b = await match(`Guest-SilentB${stamp}`, `silentB-${stamp}`)
  const roomId = a.snapshot.roomId
  const tokenA = a.session.token
  const tokenB = b.session.token
  expect(roomId).toBe(b.snapshot.roomId)
  expect(b.session.color).toBe('black')

  const poll = async (token: string, version: number) => {
    const response = await request.get(`/api/chess/rooms/${roomId}?version=${version}`, {
      headers: { 'x-room-token': token, 'x-chess-lag': '120' },
    })
    return response
  }

  // Both seats report once, then the game starts properly, so nothing else can
  // end it: no opening abort, no clock with under thirty seconds left.
  await poll(tokenA, 0)
  const bFirst = await poll(tokenB, 0)
  const version = (await bFirst.json()).snapshot.version
  await request.post(`/api/chess/rooms/${roomId}/move`, {
    data: { token: tokenA, from: 'e2', to: 'e4' },
  })
  await request.post(`/api/chess/rooms/${roomId}/move`, {
    data: { token: tokenB, from: 'e7', to: 'e5' },
  })
  await poll(tokenB, version)

  // Seat A walks away. Seat B stays at the board, polling, the way a player
  // waiting for a move does — and the poll is what keeps their witness fresh.
  for (let tick = 0; tick < 10; tick += 1) {
    await new Promise((resolve) => setTimeout(resolve, 4_000))
    await poll(tokenB, 0)
  }

  // The verdict: A lost it for silence, B won it, and the row says why.
  const verdict = await poll(tokenB, 0)
  const snapshot = (await verdict.json()).snapshot
  expect(snapshot.status).toBe('timeout')
  expect(snapshot.winner).toBe('black')
  expect(String(snapshot.drawReason)).toContain('abandoned')
})

test('a bot game is never settled by the silence rule', async ({ page, request }) => {
  // The API request carries the signed-in identity from the page's context:
  // starting a bot game needs engine access, which a guest no longer has.
  const cookie = (await page.context().cookies())
    .map((entry) => `${entry.name}=${entry.value}`)
    .join('; ')
  const created = await request.post('/api/chess/rooms', {
    headers: { cookie },
    data: {
      name: `Guest-BotSilence${Date.now()}`,
      timeControlMinutes: 10,
      incrementSeconds: 2,
      botLevelId: '300',
    },
  })
  const body = await created.json()
  const roomId = body.snapshot.roomId
  const token = body.session.token
  CREATED_ROOMS.add(roomId)

  // One poll registers the human seat; the bot's seat never reports, so the room
  // never has the shape the sweeper settles. The move closes the opening window
  // so nothing else can end it while the silence runs.
  await request.get(`/api/chess/rooms/${roomId}?version=0`, {
    headers: { 'x-room-token': token, 'x-chess-lag': '120' },
  })
  await request.post(`/api/chess/rooms/${roomId}/move`, {
    data: { token, from: 'e2', to: 'e4' },
  })

  // Longer than the grace: the human never comes back, and the bot has no clock
  // and no browser. The game must still be sitting there, offerable again.
  await new Promise((resolve) => setTimeout(resolve, 36_000))
  const after = await request.get(`/api/chess/rooms/${roomId}?version=0`, {
    headers: { 'x-room-token': token, 'x-chess-lag': '120' },
  })
  expect((await after.json()).snapshot.status).toBe('active')
})

test('a matched game lights both names bars', async ({ browser }) => {
  const first = await browser.newContext()
  const pageA = await first.newPage()
  const roomId = await enterQueue(pageA, '3-0')

  const second = await browser.newContext()
  const pageB = await second.newPage()
  await enterQueue(pageB, '3-0')

  // The two seekers are matched into the same room; the first sees its panel lift.
  await expect(pageA).toHaveURL(new RegExp(`room=${roomId}`))
  await expect(pageA.getByTestId('waiting-actions-panel')).toBeHidden({ timeout: 30_000 })

  // Both browsers poll, so each learns of the other through the relayed headers.
  for (const page of [pageA, pageB]) {
    await expect(page.getByTestId('own-connection')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('opponent-connection')).toBeVisible({ timeout: 30_000 })
    await expect
      .poll(
        async () =>
          Number((await page.getByTestId('own-connection').getAttribute('data-level')) ?? '0'),
        { timeout: 15_000 },
      )
      .toBeGreaterThanOrEqual(1)
    await expect
      .poll(
        async () =>
          Number((await page.getByTestId('opponent-connection').getAttribute('data-level')) ?? '0'),
        { timeout: 15_000 },
      )
      .toBeGreaterThanOrEqual(1)
  }

  await first.close()
  await second.close()
})

test('the opponent mark is gone once the game is over', async ({ browser }) => {
  const first = await browser.newContext()
  const pageA = await first.newPage()
  const roomId = await enterQueue(pageA, '3-0')

  const second = await browser.newContext()
  const pageB = await second.newPage()
  await enterQueue(pageB, '3-0')

  await expect(pageA).toHaveURL(new RegExp(`room=${roomId}`))
  await expect(pageA.getByTestId('opponent-connection')).toBeVisible({ timeout: 30_000 })
  await expect(pageB.getByTestId('opponent-connection')).toBeVisible({ timeout: 30_000 })

  // One side walks away before the first move: the room is decided, so there is
  // no wire left for a mark to warn about.
  await pageA.getByTestId('abort-first-move-btn').click({ timeout: 20_000 })
  await expect(pageA.getByTestId('game-abort-reason')).toBeVisible({ timeout: 20_000 })

  await expect(pageA.getByTestId('opponent-connection')).toHaveCount(0, { timeout: 15_000 })
  await expect(pageB.getByTestId('opponent-connection')).toHaveCount(0, { timeout: 15_000 })
  // The reader's own mark speaks about this page's polls, not the game; it stays.
  await expect(pageA.getByTestId('own-connection')).toBeVisible()

  await first.close()
  await second.close()
})
