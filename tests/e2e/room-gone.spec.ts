import { test, expect } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeAll(requireDataApi);

/**
 * Guards the "Room not found." red box.
 *
 * Leaving the quick-match search deletes the waiting row server-side, and nothing
 * ever recreates a room id — so a room this browser is subscribed to can vanish
 * under it. What used to happen then: the live channel polled the deleted room
 * every three seconds, painted the raw English 404 as a red banner, and never
 * stopped. Now the leaving path disconnects its own channel, the channel stops
 * itself on a 404, and what is said is a Persian line with the way back.
 *
 * The rooms these tests create are tracked and deleted afterwards, like every
 * suite that touches the shared matchmaking database.
 */

const CREATED_ROOMS = new Set<string>()

/** Playwright does not load .env.local, so the cleanup needs it explicitly. */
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

const supabaseHeaders = (): Record<string, string> => {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for this test.')
  }
  return { apikey: key, Authorization: `Bearer ${key}` }
}

/** Deletes a room and its children, out of band, while a browser is watching it. */
const deleteRoomRows = async (roomId: string): Promise<void> => {
  const url = supabaseEnv('SUPABASE_URL')
  const headers = supabaseHeaders()
  for (const table of ['game_sessions', 'games']) {
    await fetch(`${url}/rest/v1/${table}?room_id=eq.${roomId}`, {
      method: 'DELETE',
      headers,
    })
  }
}

const deleteTrackedRooms = async () => {
  const roomIds = [...CREATED_ROOMS]
  if (roomIds.length === 0) return
  const url = supabaseEnv('SUPABASE_URL')
  const headers = supabaseHeaders()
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

// Fixed ladder tiles, one per test: both suites delete the rooms they create in
// afterEach, and Playwright runs one worker at a time, so a reused clock cannot
// collide with a leftover of this file's own previous test.
const enterQueue = async (
  page: import('@playwright/test').Page,
  optionId: string,
): Promise<string> => {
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

test('closing the search panel leaves no red error behind', async ({ page }) => {
  const roomId = await enterQueue(page, '1-0')
  await expect(page.getByTestId('waiting-actions-panel')).toBeVisible({ timeout: 30_000 })

  await page.getByTestId('waiting-close-btn').click()
  await expect(page.getByTestId('waiting-actions-panel')).toBeHidden()

  // The row is deleted server-side the moment the panel is closed; the channel
  // used to keep polling it and paint the red box a few seconds later.
  await page.waitForTimeout(8_000)
  await expect(page.getByTestId('room-error')).toHaveCount(0)
  await expect(page.getByTestId('room-not-found')).toHaveCount(0)

  const url = supabaseEnv('SUPABASE_URL')
  const response = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}&select=room_id`, {
    headers: supabaseHeaders(),
  })
  const rows = (await response.json()) as unknown[]
  expect(rows.length, 'the left search must be gone from the queue').toBe(0)
})

test('a room deleted out of band stops polling and says so in Persian', async ({ page }) => {
  const roomId = await enterQueue(page, '2-1')
  await expect(page.getByTestId('waiting-actions-panel')).toBeVisible({ timeout: 30_000 })

  const pollTimes: number[] = []
  page.on('request', (request) => {
    if (request.url().includes(`/api/chess/rooms/${roomId}?version=`)) {
      pollTimes.push(Date.now())
    }
  })

  await deleteRoomRows(roomId)

  // The channel learns of it on its next poll, and what it used to paint was the
  // raw English 404 in a red banner, again every three seconds, forever.
  await expect(page.getByTestId('room-not-found')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('room-not-found')).toContainText('برگشت به بازی‌ها')

  // Once the banner is up the channel is finished: no further poll may run. The
  // old behaviour produced one every three seconds, so eight silent seconds is a
  // verdict, not patience.
  const bannerAt = Date.now()
  await page.waitForTimeout(8_000)
  const pollsAfterBanner = pollTimes.filter((time) => time > bannerAt)
  expect(
    pollsAfterBanner,
    `the channel polled a deleted room ${pollsAfterBanner.length} more times`
  ).toHaveLength(0)
  await expect(page.getByTestId('room-error')).toHaveCount(0)
})
