import { test, expect, type Page } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeAll(requireDataApi);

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
