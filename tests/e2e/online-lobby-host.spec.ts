import { test, expect, type Page } from '@playwright/test'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test.beforeAll(requireDataApi)

/**
 * The host of a published lobby game goes to its board.
 *
 * The room was always made with the creator on the white seat, but the page stayed
 * on the lobby list: the row said "بازی شما" and could not be opened, and nobody
 * told the host when black arrived. By the time the row left the list the opponent
 * was already in a room the creator had no URL for; the advertised game only looked
 * like it had started.
 *
 * This walks the real creation path — the custom panel that posts a lobby game —
 * and then has a second client take the seat, which is the moment the host has to
 * see. The room is deleted afterwards like every suite that touches the shared
 * matchmaking database.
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

const supabaseHeaders = (): Record<string, string> | null => {
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) return null
  return { apikey: key, Authorization: `Bearer ${key}` }
}

/** Whether the room row is still in the database (a deleted ad answers false). */
const roomStillThere = async (roomId: string): Promise<boolean> => {
  const url = supabaseEnv('SUPABASE_URL')
  const headers = supabaseHeaders()
  if (!url || !headers) return false
  const response = await fetch(`${url}/rest/v1/games?room_id=eq.${roomId}&select=room_id`, {
    headers,
  })
  return ((await response.json()) as unknown[]).length > 0
}

const deleteTrackedRooms = async () => {
  const roomIds = [...CREATED_ROOMS]
  if (roomIds.length === 0) return
  const url = supabaseEnv('SUPABASE_URL')
  const headers = supabaseHeaders()
  if (!url || !headers) return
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

/**
 * Posts a 30|20 lobby game through the custom panel, the way a guest does.
 *
 * A clock no other suite uses keeps a quick match from claiming the advert while
 * the test is watching it.
 */
const startLobbyGameFromHome = async (page: Page): Promise<string> => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()

  await page.getByTestId('online-custom-toggle').click()
  await page.getByTestId('custom-preset-30-20').click()
  await page.getByTestId('custom-game-create-btn').click()

  const levelPrompt = page.getByTestId('guest-level-prompt')
  await levelPrompt
    .waitFor({ state: 'visible', timeout: 10_000 })
    .catch(() => undefined)
  if (await levelPrompt.isVisible().catch(() => false)) {
    await page.getByTestId('guest-level-improver').click()
  }

  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 30_000 })
  const roomId = new URL(page.url()).searchParams.get('room') ?? ''
  expect(roomId, 'the host should land in the room it just published').not.toBe('')
  CREATED_ROOMS.add(roomId)
  return roomId
}

test('creating a lobby game takes the host into its room', async ({ page }) => {
  await startLobbyGameFromHome(page)

  await expect(page.getByTestId('waiting-actions-panel')).toBeVisible({
    timeout: 30_000,
  })
  await expect(page.getByTestId('waiting-panel-body')).toContainText(
    'این اتاق منتظر حریفه',
  )
})

test("the creator's own lobby row reopens the room", async ({ page, context }) => {
  const roomId = await startLobbyGameFromHome(page)
  await expect(page.getByTestId('waiting-actions-panel')).toBeVisible({
    timeout: 30_000,
  })

  // The lobby is browsed from a second tab, because leaving the room page
  // itself withdraws the advertisement (`pagehide`) - the row only exists
  // while the room is still open somewhere. Both layouts ship in the document,
  // so the desktop row is the first of the two.
  const lobby = await context.newPage()
  await lobby.goto('/')
  await lobby.getByTestId('lobby-tab-lobby').click()
  const ownRow = lobby.getByTestId(`lobby-game-open-${roomId}`).first()
  await expect(ownRow).toBeVisible({ timeout: 30_000 })
  await ownRow.click()

  await expect(lobby).toHaveURL(new RegExp(`/online\\?room=${roomId}`), {
    timeout: 30_000,
  })
  await expect(lobby.getByTestId('waiting-actions-panel')).toBeVisible({
    timeout: 30_000,
  })
  await lobby.close()
})

/**
 * A reload is not a leave: the ticket (or advertisement) keeps running and the
 * page comes back to the same board.
 */
test('a reload keeps the lobby search', async ({ page }) => {
  const roomId = await startLobbyGameFromHome(page)
  await expect(page.getByTestId('waiting-actions-panel')).toBeVisible({
    timeout: 30_000,
  })

  await page.reload()

  await expect(page.getByTestId('waiting-actions-panel')).toBeVisible({
    timeout: 30_000,
  })
  expect(await roomStillThere(roomId)).toBe(true)
})

/**
 * Walking away from the room ends the search: the advertisement is withdrawn so
 * nobody is matched into a room its host has left.
 */
test('leaving the room for the home page withdraws the lobby search', async ({ page }) => {
  const roomId = await startLobbyGameFromHome(page)
  await expect(page.getByTestId('waiting-actions-panel')).toBeVisible({
    timeout: 30_000,
  })

  await page.goto('/')

  await expect.poll(() => roomStillThere(roomId), { timeout: 30_000 }).toBe(false)
})

test('the host sees the black seat fill from inside the room', async ({
  page,
  request,
}) => {
  const roomId = await startLobbyGameFromHome(page)
  await expect(page.getByTestId('waiting-actions-panel')).toBeVisible({
    timeout: 30_000,
  })

  const join = await request.post(`/api/chess/rooms/${roomId}/join`, {
    data: { name: 'حریف آزمایشی', clientId: `lobby-opponent-${Date.now()}` },
  })
  expect(join.ok(), await join.text()).toBe(true)

  // The claim starts the game; the room page's poll is the only thing that can
  // announce it. A host left on the home page would still be looking at a list.
  await expect(page.getByTestId('waiting-actions-panel')).toBeHidden({
    timeout: 30_000,
  })
  await expect(page.getByTestId('first-move-timer')).toBeVisible({
    timeout: 30_000,
  })
  await expect(page.getByTestId('room-not-found')).toHaveCount(0)
})
