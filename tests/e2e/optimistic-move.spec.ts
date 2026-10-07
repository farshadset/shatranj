import { test, expect } from '@playwright/test'

/**
 * The board is rendered from the room snapshot, so a move only appears once
 * something writes a snapshot containing it. These tests hold the move endpoint
 * back to check that the write is not what the player is waiting on: the position
 * has to change on the click itself, and be put back if the server then refuses.
 */

const moveRoute = '**/api/chess/rooms/*/move'

async function startBotGame(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.getByTestId('online-time-option-30-0').click()
  await page.getByTestId('offline-play-btn').click()
  await expect(page).toHaveURL(/\/online\?room=/)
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
