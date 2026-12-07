import { test, expect, type Page } from '@playwright/test'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { requireDataApi } from './data-api-guard'

/**
 * A bot game is played without time, so it can be put down and picked up again, and
 * picking a new opponent is what says the old game is over.
 *
 * Both halves matter. Without the first, closing the tab throws the game away even
 * though nothing was lost; without the second, every click on the ladder leaves
 * another game open behind it and the player has no way to tell which one the click
 * meant.
 */

const env = (key: string): string => {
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

const CREATED_ROOMS = new Set<string>()

const cleanupRooms = async () => {
  const url = env('SUPABASE_URL')
  const key = env('SUPABASE_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key || CREATED_ROOMS.size === 0) return
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const filter = `room_id=in.(${[...CREATED_ROOMS].join(',')})`
  for (const table of ['game_moves', 'game_chat', 'game_sessions', 'games']) {
    await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'DELETE', headers })
  }
  CREATED_ROOMS.clear()
}


// Bot games run server-side live analysis, which now needs an account verified
// through Google; the helper signs the browser in as one without Google's screen.
test.beforeEach(async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, 'eng')
})

test.afterAll(cleanupGoogleAccounts)

test.beforeAll(requireDataApi)
test.afterEach(cleanupRooms)
test.afterAll(cleanupRooms)

/** The client's rooms and how the database has them, read past the app's own caches. */
const clientGames = async (clientId: string) => {
  const url = env('SUPABASE_URL')
  const key = env('SUPABASE_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY')
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const sessions = await fetch(
    `${url}/rest/v1/game_sessions?select=room_id&client_id=eq.${clientId}`,
    { headers }
  ).then((r) => r.json() as Promise<Array<{ room_id: string }>>)
  if (sessions.length === 0) return []
  const ids = sessions.map((s) => s.room_id)
  return fetch(
    `${url}/rest/v1/games?select=room_id,status,opponent_is_bot&room_id=in.(${ids.join(',')})`,
    { headers }
  ).then((r) => r.json() as Promise<Array<{ room_id: string; status: string }>>)
}

/** The identity the session row holds: the stored client id with the guest prefix. */
const clientIdOf = async (page: Page) =>
  page.evaluate(() => {
    const bare = window.localStorage.getItem('realtime-chess-client-id') ?? ''
    return bare ? `g:${bare}` : ''
  })

const startGame = async (page: Page, levelId: string) => {
  await page.goto('/bot')
  await page.getByTestId(levelId).click()
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 })
  CREATED_ROOMS.add(new URL(page.url()).searchParams.get('room') ?? '')
  await expect(page.getByTestId('chess-square-e2')).toBeVisible({ timeout: 60_000 })
}

test('a game put down and picked up again is the same game', async ({ page }) => {
  await startGame(page, 'bot-level-300')
  const roomId = new URL(page.url()).searchParams.get('room')

  // A move, so the game is somewhere worth coming back to.
  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()
  await expect(page.getByTestId('move-list')).toContainText('e4', { timeout: 30_000 })

  // Put it down and come back to the ladder, which is what closing the tab is.
  await page.goto('/bot')
  const cont = page.getByTestId('bot-continue-game')
  await expect(cont).toBeVisible({ timeout: 30_000 })

  // It names the game that was left, not a fresh one.
  await expect(cont).toContainText('ادامه با')
  await cont.click()
  await expect(page).toHaveURL(new RegExp(`/online\\?room=${roomId}`), { timeout: 60_000 })

  // And the position is where it was left: a game with no clock has not run on.
  await expect(page.getByTestId('move-list')).toContainText('e4', { timeout: 30_000 })
})

test('starting another bot game closes the one before it', async ({ page }) => {
  await startGame(page, 'bot-level-300')
  const first = new URL(page.url()).searchParams.get('room')
  const clientId = await clientIdOf(page)
  expect(clientId).not.toBe('')

  // A second opponent, from the same browser.
  await page.goto('/bot')
  await startGame(page, 'bot-level-400')
  const second = new URL(page.url()).searchParams.get('room')
  expect(second).not.toBe(first)

  await expect
    .poll(async () => (await clientGames(clientId)).find((g) => g.room_id === first)?.status, {
      timeout: 30_000,
    })
    .not.toBe('active')

  // The new one is the live game, and the only one the ladder offers back.
  const games = await clientGames(clientId)
  const stillOpen = games.filter((g) => g.status === 'active')
  expect(stillOpen.map((g) => g.room_id)).toEqual([second])

  await page.goto('/bot')
  const cont = page.getByTestId('bot-continue-game')
  await expect(cont).toBeVisible({ timeout: 30_000 })
  await cont.click()
  await expect(page).toHaveURL(new RegExp(`/online\\?room=${second}`), { timeout: 60_000 })
})
