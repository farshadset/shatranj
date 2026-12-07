import { test, expect } from '@playwright/test'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'
import { cleanupRooms, trackRoom } from './room-cleanup'
import { requireDataApi } from './data-api-guard'


// Bot games run server-side live analysis, which now needs an account verified
// through Google; the helper signs the browser in as one without Google's screen.
test.beforeEach(async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, 'eng')
})

test.afterAll(cleanupGoogleAccounts)

test.beforeAll(requireDataApi)
test.afterEach(cleanupRooms)
test.afterAll(cleanupRooms)


/**
 * The board is rendered from the room snapshot, so a move only appears once
 * something writes a snapshot containing it. These tests hold the move endpoint
 * back to check that the write is not what the player is waiting on: the position
 * has to change on the click itself, and be put back if the server then refuses.
 */

const moveRoute = '**/api/chess/rooms/*/move'


async function startBotGame(page: import('@playwright/test').Page) {
  // The ladder is on its own page now, and the button on the home screen goes there
  // rather than straight into a game. There is no clock to pick and no start
  // button: clicking a card is the whole of it.
  await page.goto('/bot')
  await page.getByTestId('bot-level-1500').click()
  // Generous because creating a room is a real write against a shared database, not
  // because the navigation is slow.
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 })
  trackRoom(page)
  await expect(page.getByTestId('chess-square-e2')).toBeVisible({ timeout: 60_000 })
}

test('the board shows your move before the server has answered', async ({ page }) => {
  // Held for four seconds while the assertion is allowed one and a half, so a
  // board that only updates from the server has no way to pass this test.
  await page.route(moveRoute, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4_000))
    await route.continue()
  })

  await startBotGame(page)

  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()

  await expect(page.getByTestId('move-list')).toContainText('e4', { timeout: 1_500 })
  // The turn went with the position, so the board is no longer accepting input
  // from the player who has just moved.
  await expect(page.getByTestId('chess-square-e7')).toBeVisible()
})

test('a move the server refuses is put back on the board', async ({ page }) => {
  // Delayed rather than immediate so that the optimistic position is observable
  // before it is withdrawn; otherwise the two states are indistinguishable.
  await page.route(moveRoute, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500))
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'INVALID_MOVE', message: 'Illegal move.' },
      }),
    })
  })

  await startBotGame(page)

  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()

  // Accepted locally while the request is in flight.
  await expect(page.getByTestId('move-list')).toContainText('e4', { timeout: 3_000 })

  // Taken back once the server turns it down, leaving the position as it started.
  await expect(page.getByTestId('move-list')).toContainText('هنوز حرکتی انجام نشده', {
    timeout: 5_000,
  })
  await expect(page.getByTestId('chess-square-e2')).toBeVisible()
})
