import { test, expect, type Page, type Route } from '@playwright/test'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'
import { requireDataApi } from './data-api-guard'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'


// Bot games run server-side live analysis, which now needs an account verified
// through Google; the helper signs the browser in as one without Google's screen.
test.beforeEach(async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, 'eng')
})

test.afterAll(cleanupGoogleAccounts)

test.beforeAll(requireDataApi);

/**
 * A capture pre-move must draw the capturing piece on the square it was aimed at.
 *
 * `premoveTargets` deliberately offers squares that are not legal moves *yet* — the
 * path may be blocked by the player's own pieces, which the opponent may yet move out
 * of the way — so a pre-move can be refused by the chess rules at the moment it is
 * drawn. That used to leave the target square empty: the captured piece was taken off
 * it first, and the capturing piece never arrived because the move was refused, so
 * for a frame neither of them was on the board.
 */

const BOT_MOVE_ROUTE = '**/api/chess/rooms/*/bot-move'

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
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 })
  CREATED_ROOMS.add(new URL(page.url()).searchParams.get('room') ?? '')
  await expect(page.getByTestId('chess-square-e2')).toBeVisible({ timeout: 60_000 })
}

async function enablePremoves(page: Page) {
  await page.getByTestId('game-settings-btn').click()
  await expect(page.getByTestId('game-settings-panel')).toBeVisible()
  await page.getByTestId('premove-checkbox').check()
  await page.keyboard.press('Escape')
}

/** The square a player is told to look at, read straight off the DOM. */
const pieceOn = (page: Page, square: string) =>
  page.getByTestId(`chess-square-${square}`).locator('img')

test('a capture pre-move draws the capturing piece on the square it was aimed at', async ({
  page,
}) => {
  const held = new HeldBotMove()
  await page.route(BOT_MOVE_ROUTE, (route) => held.handle(route))

  await startBotGame(page)
  await enablePremoves(page)
  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()

  // The opponent's window. The a-file is the case: the rook on a1 is offered every
  // square up the file, because `premoveTargets` asks the question with the player's own
  // pieces lifted — a2 is the pawn standing in the way, and it may yet move out of it.
  // So a7 is offered, a7 is the black pawn, and the capture is a real plan the rook
  // cannot play this instant. That is exactly the shape that used to leave a7 empty.
  await expect(page.getByTestId('chess-square-a1')).toBeVisible()
  await page.getByTestId('chess-square-a1').click()
  await page.getByTestId('chess-square-a7').click()

  // Sampled across every frame rather than once at the end: the bug was a hole that
  // lasted a frame, so a single reading after settling would have passed.
  const samples = await page.evaluate(async () => {
    const seen: string[] = []
    for (let i = 0; i < 20; i++) {
      const square = document.querySelector('[data-testid="chess-square-a7"]')
      seen.push(square?.querySelector('img') ? 'drawn' : 'empty')
      await new Promise((r) => requestAnimationFrame(r))
    }
    return seen
  })
  expect(samples.filter((s) => s === 'empty'), 'a7 went empty').toEqual([])
  // The rook is where it was promised, not still on a1 waiting to be played.
  await expect(pieceOn(page, 'a7')).toBeVisible()
})
