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

  // Closing the panel minimizes a search that is still running: the room stays
  // waiting, and the channel must keep it alive without painting the red box a
  // few seconds later. (Only leaving the room ends the search.)
  await page.waitForTimeout(8_000)
  await expect(page.getByTestId('room-error')).toHaveCount(0)
  await expect(page.getByTestId('room-not-found')).toHaveCount(0)

  const url = supabaseEnv('SUPABASE_URL')
  const response = await fetch(
    `${url}/rest/v1/games?room_id=eq.${roomId}&select=room_id,status`,
    { headers: supabaseHeaders() }
  )
  const rows = (await response.json()) as Array<{ status: string }>
  expect(rows, 'closing the panel must keep the minimized search waiting').toHaveLength(1)
  expect(rows[0]?.status).toBe('waiting')
})

test('a room deleted out of band heals itself into a fresh search', async ({ page }) => {
  const roomId = await enterQueue(page, '2-1')
  await expect(page.getByTestId('waiting-actions-panel')).toBeVisible({ timeout: 30_000 })

  const pollTimes: number[] = []
  page.on('request', (request) => {
    if (request.url().includes(`/api/chess/rooms/${roomId}?version=`)) {
      pollTimes.push(Date.now())
    }
  })

  await deleteRoomRows(roomId)

  // The channel learns of it on its next poll, recovers the seat, and rebuilds
  // the search on the same clock. No banner and no button: the page decides.
  await expect
    .poll(() => new URL(page.url()).searchParams.get('room'), { timeout: 60_000 })
    .not.toBe(roomId)
  const nextRoomId = new URL(page.url()).searchParams.get('room') ?? ''
  expect(nextRoomId).toBeTruthy()
  CREATED_ROOMS.add(nextRoomId)
  await expect(page.getByTestId('waiting-actions-panel')).toBeVisible()
  await expect(page.getByTestId('room-not-found')).toHaveCount(0)
  await expect(page.getByTestId('room-restart-search')).toHaveCount(0)

  // Once the room has moved, the old channel is finished: no further poll of the
  // deleted id may run.
  const movedAt = Date.now()
  await page.waitForTimeout(8_000)
  const pollsAfterMove = pollTimes.filter((time) => time > movedAt)
  expect(
    pollsAfterMove,
    `the channel polled a deleted room ${pollsAfterMove.length} more times`
  ).toHaveLength(0)
  await expect(page.getByTestId('room-error')).toHaveCount(0)
})
