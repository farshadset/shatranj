import { expect, test } from '@playwright/test'

/**
 * A refused token is final. Keeping it in storage made every page load ask the
 * server the same refused question; the seat-return check now clears it on 401.
 * Network and 5xx answers are deliberately not covered here: they must survive
 * so a temporary outage does not throw away a live seat.
 */

const STALE_ROOM = 'stale-seat-room'
const STORAGE_KEY = `realtime-chess-session:${STALE_ROOM}`

test('a refused seat is cleared instead of being retried on every page', async ({ page }) => {
  await page.addInitScript(
    ({ key, roomId }) => {
      localStorage.setItem(
        key,
        JSON.stringify({
          roomId,
          session: {
            token: 'refused-token',
            playerId: 'refused-player',
            color: 'white',
            name: 'سارا',
          },
          savedAt: Date.now(),
        }),
      )
    },
    { key: STORAGE_KEY, roomId: STALE_ROOM },
  )

  await page.route(`**/api/chess/rooms/${STALE_ROOM}`, (route) =>
    route.fulfill({
      status: 401,
      json: { error: { code: 'SESSION_INVALID', message: 'این نشست معتبر نیست.' } },
    }),
  )

  await page.goto('/')

  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))
    .toBeNull()
})
