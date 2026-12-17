import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeEach(async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, 'eng')
})
test.afterAll(cleanupGoogleAccounts)
test.beforeAll(requireDataApi)

/**
 * The board must not change size when something appears beside it.
 *
 * The evaluation rail is created a few moves into a bot game, when the browser
 * engine reports ready, and the result badges appear when the game ends. Both are
 * siblings or overlays of the board, and both once resized it: the rail took
 * twenty pixels from the board's column, which on a phone shrank every square by
 * five percent and read as the page zooming. The rail's column is reserved now, and
 * this is the measurement that keeps it that way.
 */

const CREATED_ROOMS = new Set<string>()

const supabaseEnv = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    for (const line of readFileSync(resolve(process.cwd(), '.env.local'), 'utf8').split('\n')) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) return rest.join('=').trim().replace(/^["']|["']$/g, '')
    }
  } catch {
    // no .env.local
  }
  return ''
}

const cleanupRooms = async () => {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key || CREATED_ROOMS.size === 0) return
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const filter = `room_id=in.(${[...CREATED_ROOMS].join(',')})`
  for (const table of ['game_moves', 'game_chat', 'game_sessions', 'games']) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'DELETE', headers })
  }
  CREATED_ROOMS.clear()
}
test.afterEach(cleanupRooms)
test.afterAll(cleanupRooms)

async function supabaseHeaders() {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) throw new Error('supabase env missing')
  return {
    url,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
  }
}

/**
 * Finishes the row the page is playing in, with the version bumped in the same
 * guarded write: the poll answers 304 while the version stands still.
 */
async function finishGameRow(
  roomId: string,
  patch: { status: string; winner: string | null; draw_reason: string | null },
) {
  const { url, headers } = await supabaseHeaders()
  const read = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}&select=version`, {
    headers,
  })
  const [row] = (await read.json()) as { version: number }[]
  const response = await fetch(
    `${url}/rest/v1/games?room_id=eq.${roomId}&version=eq.${row!.version}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ ...patch, version: row!.version + 1 }),
    },
  )
  if (!response.ok) throw new Error(`games finish failed: ${response.status}`)
}

async function startBotGame(page: Page) {
  await page.goto('/bot')
  await page.getByTestId('bot-level-300').click()
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 })
  CREATED_ROOMS.add(new URL(page.url()).searchParams.get('room') ?? '')
  await expect(page.getByTestId('chess-square-e2')).toBeVisible({ timeout: 60_000 })
}

/** A guest seat from the matchmaking API, the way the room page stores one. */
const createGuestSeat = async (
  request: APIRequestContext,
  options: { name: string; clientId: string; minutes: number },
) => {
  const response = await request.post('/api/chess/rooms', {
    data: {
      name: options.name,
      timeControlMinutes: options.minutes,
      incrementSeconds: 0,
      quickMatch: true,
      clientId: options.clientId,
    },
  })
  expect(response.ok(), 'quick match should create or claim a room').toBeTruthy()
  return response.json() as Promise<{
    snapshot: { roomId: string }
    session: { token: string; playerId: string; color: 'white' | 'black'; name: string }
  }>
}

const openSeat = async (
  browser: Browser,
  roomId: string,
  session: { token: string; playerId: string; color: 'white' | 'black'; name: string },
) => {
  const context = await browser.newContext({ viewport: { width: 320, height: 568 } })
  await context.addInitScript(
    ([key, value]: [string, string]) => window.localStorage.setItem(key, value),
    [
      `realtime-chess-session:${roomId}`,
      JSON.stringify({ roomId, session, savedAt: Date.now() }),
    ] as [string, string],
  )
  const page = await context.newPage()
  await page.goto(`/online?room=${roomId}`)
  return { context, page }
}

const boardMetrics = (page: Page) =>
  page.evaluate(() => {
    const board = document.querySelector('[data-testid="chess-board"]')!
    const square = document.querySelector('[data-testid="chess-square-e4"]')!
    const slot = document.querySelector('[data-testid="evaluation-slot"]')!
    return {
      boardWidth: Math.round(board.getBoundingClientRect().width),
      squareWidth: Math.round(square.getBoundingClientRect().width),
      slotWidth: Math.round(slot.getBoundingClientRect().width),
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }
  })

test('the board keeps its size when the evaluation rail and the result badges arrive', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/chess/rooms/*/move', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as {
      snapshot: { status: string; winner: string | null; drawReason: string | null }
    }
    const roomId = new URL(route.request().url()).pathname.split('/')[4] ?? ''
    await finishGameRow(roomId, { status: 'timeout', winner: 'black', draw_reason: null })
    body.snapshot.status = 'timeout'
    body.snapshot.winner = 'black'
    body.snapshot.drawReason = null
    await route.fulfill({
      status: response.status(),
      contentType: 'application/json',
      body: JSON.stringify(body),
    })
  })

  await startBotGame(page)
  // The rail's column exists from the start, even before the engine is ready.
  const before = await boardMetrics(page)
  expect(before.slotWidth).toBe(20)
  expect(before.scrollWidth).toBe(before.clientWidth)

  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()
  await expect(page.getByTestId('game-over-modal')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('chess-timeout-badge').first()).toBeVisible()

  const after = await boardMetrics(page)
  expect(after.boardWidth, 'the board must not shrink for the rail').toBe(before.boardWidth)
  expect(after.squareWidth, 'every square must keep its size').toBe(before.squareWidth)
  expect(after.scrollWidth, 'nothing may overflow the phone width').toBe(after.clientWidth)
})

test('the online board stays inside a narrow phone when the first-move timer appears', async ({
  browser,
  request,
}) => {
  test.setTimeout(150_000)
  const minutes = 23

  const first = await createGuestSeat(request, {
    name: 'Board One',
    clientId: 'board-layout-one',
    minutes,
  })
  const second = await createGuestSeat(request, {
    name: 'Board Two',
    clientId: 'board-layout-two',
    minutes,
  })

  const roomId = first.snapshot.roomId
  CREATED_ROOMS.add(roomId)
  if (second.snapshot.roomId !== roomId) CREATED_ROOMS.add(second.snapshot.roomId)
  expect(second.snapshot.roomId, 'the two guests should share one room').toBe(roomId)

  const opened = [await openSeat(browser, roomId, first.session), await openSeat(browser, roomId, second.session)]

  try {
    for (const { page } of opened) {
      await expect(page.getByTestId('chess-board')).toBeVisible({ timeout: 60_000 })
    }

    const firstMoveTimer = (page: Page) => page.getByTestId('first-move-timer')
    await expect
      .poll(
        async () => (await firstMoveTimer(opened[0]!.page).count()) + (await firstMoveTimer(opened[1]!.page).count()),
        { timeout: 20_000 },
      )
      .toBeGreaterThan(0)

    const activePage =
      (await firstMoveTimer(opened[0]!.page).count()) > 0 ? opened[0]!.page : opened[1]!.page
    await expect(firstMoveTimer(activePage)).toBeVisible()

    const metrics = await activePage.evaluate(() => {
      const board = document.querySelector('[data-testid="chess-board"]')!.getBoundingClientRect()
      const timer = document
        .querySelector('[data-testid="first-move-timer"]')!
        .getBoundingClientRect()
      return {
        viewport: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        board: { left: board.left, right: board.right, width: board.width },
        timer: { left: timer.left, right: timer.right, width: timer.width },
      }
    })

    expect(metrics.scrollWidth, 'the timer must not widen the page').toBe(metrics.viewport)
    expect(metrics.board.left).toBeGreaterThanOrEqual(-0.5)
    expect(metrics.board.right).toBeLessThanOrEqual(metrics.viewport + 0.5)
    expect(metrics.board.width, 'the board must not exceed the phone width').toBeLessThanOrEqual(
      metrics.viewport + 0.5,
    )
    expect(metrics.timer.right).toBeLessThanOrEqual(metrics.viewport + 0.5)
  } finally {
    await Promise.all(opened.map(({ context }) => context.close()))
  }
})
