import { test, expect } from '@playwright/test'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'
import { requireDataApi } from './data-api-guard'
import type { Page, Route } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const BOT_MOVE_ROUTE = '**/api/chess/rooms/*/bot-move'


// Bot games run server-side live analysis, which now needs an account verified
// through Google; the helper signs the browser in as one without Google's screen.
test.beforeEach(async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, 'eng')
})

test.afterAll(cleanupGoogleAccounts)

test.beforeAll(requireDataApi);

/** A held route, released by the test when it wants the opponent to move. */
class HeldBotMove {
  private release!: () => void
  private released = false
  readonly pending = new Promise<void>((resolve) => {
    this.release = resolve
  })

  async handle(route: Route) {
    if (this.released) {
      await route.continue()
      return
    }
    await this.pending
    await route.continue()
  }

  releaseNow() {
    this.released = true
    this.release()
  }
}

const CREATED_ROOMS = new Set<string>()

/** Playwright does not load .env.local, so cleanup needs it explicitly. */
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

/**
 * The rooms these tests made, deleted afterwards.
 *
 * Every bot game is a row in the shared database, and a run of these leaves one per
 * test behind. They are all finished or abandoned within the test, so deleting them is
 * safe and keeps the next run — and anyone else's — from finding a backlog.
 */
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

async function startBotGame(page: Page) {
  await page.goto('/bot')
  await page.getByTestId('bot-level-300').click()
  // Generous because creating a room is a real write against a shared database and
  // the page stays on the ladder until it lands, not because the navigation is slow.
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 })
  CREATED_ROOMS.add(new URL(page.url()).searchParams.get('room') ?? '')
  await expect(page.getByTestId('chess-square-e2')).toBeVisible({ timeout: 60_000 })
}

/** Turns pre-moves on through the settings panel, which is where they live. */
async function enablePremoves(page: Page) {
  await page.getByTestId('game-settings-btn').click()
  await expect(page.getByTestId('game-settings-panel')).toBeVisible()
  await page.getByTestId('premove-checkbox').check()
  await expect(page.getByTestId('premove-checkbox')).toBeChecked()
  await page.keyboard.press('Escape')
}

/** Clicks a piece and a destination the way a player does: two clicks. */
async function clickMove(page: Page, from: string, to: string) {
  await page.getByTestId(`chess-square-${from}`).click()
  await page.getByTestId(`chess-square-${to}`).click()
}


test('a played pre-move does not mark the square it left', async ({ page }) => {
  const held = new HeldBotMove()
  await page.route(BOT_MOVE_ROUTE, (route) => held.handle(route))

  await startBotGame(page)
  await enablePremoves(page)
  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()
  await expect(page.getByTestId('chess-square-g1')).toBeVisible()

  await page.getByTestId('chess-square-g1').click()
  await page.getByTestId('chess-square-f3').click()
  await expect(page.getByTestId('chess-square-f3')).toHaveAttribute('data-premove', 'true')

  held.releaseNow()

  // The knight is on f3 before it is played and after: the promise was drawn, so playing
  // it must not move it again. What would say it moved a second time is the origin being
  // lit as well — the board's own way of saying a piece travelled from here to there.
  await expect(page.getByTestId('chess-square-f3')).toHaveAttribute('data-last-move', 'true')
  await expect(page.getByTestId('chess-square-g1')).not.toHaveAttribute('data-last-move', 'true')
})
