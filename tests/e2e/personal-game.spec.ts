import { expect, test } from '@playwright/test'

/**
 * A legal stored snapshot written straight into the slot, so a test can place the
 * game at an arbitrary age: its `activeSince` is how long ago the browser last left,
 * which is exactly the quantity a clock-burn test varies.
 */
function personalSnapshotPayload(overrides: Record<string, unknown>): string {
  const now = Date.now()
  return JSON.stringify({
    version: 1,
    snapshot: {
      roomId: 'PERSONAL',
      status: 'active',
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      pgn: '',
      turn: 'white',
      winner: null,
      drawReason: null,
      lastMove: null,
      chatMessages: [],
      moves: [],
      players: {
        white: { id: 'personal-white', name: 'بازیکن سفید', color: 'white' },
        black: { id: 'personal-black', name: 'بازیکن سیاه', color: 'black' },
      },
      spectatorCount: 0,
      timeControlMs: 600000,
      incrementMs: 0,
      whiteTimeMs: 600000,
      blackTimeMs: 600000,
      activeSince: now,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    },
  })
}

test('a personal game survives a reload from local storage', async ({ page }) => {
  await page.goto('/personal?minutes=10&increment=0')

  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()
  await expect(page.getByTestId('move-list')).toContainText('e4')

  await page.reload()

  // The board, the move list and the clock all come back from the stored snapshot,
  // not from the room's initial position.
  await expect(page.getByTestId('chess-square-e4').locator('[data-piece]')).toHaveAttribute(
    'data-piece',
    'wp',
  )
  await expect(page.getByTestId('move-list')).toContainText('e4')
})

test('another time control starts a new game instead of restoring the old one', async ({
  page,
}) => {
  await page.goto('/personal?minutes=10&increment=0')
  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()
  await expect(page.getByTestId('move-list')).toContainText('e4')

  await page.goto('/personal?minutes=5&increment=0')

  await expect(page.getByTestId('chess-square-e4').locator('[data-piece]')).toHaveCount(0)
  await expect(page.getByTestId('move-list')).not.toContainText('e4')
})

test('visiting another time control does not discard the unfinished stored game', async ({
  page,
}) => {
  await page.goto('/personal?minutes=10&increment=0')
  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()
  await expect(page.getByTestId('move-list')).toContainText('e4')

  // A deliberate new control shows a fresh board...
  await page.goto('/personal?minutes=5&increment=0')
  await expect(page.getByTestId('chess-square-e4').locator('[data-piece]')).toHaveCount(0)

  // ...but the untouched fresh board was never played, so it must not have taken
  // the slot: the player who leaves without moving anything gets their game back.
  await page.goto('/personal?minutes=10&increment=0')
  await expect(page.getByTestId('chess-square-e4').locator('[data-piece]')).toHaveAttribute(
    'data-piece',
    'wp',
  )
})

test('returning by /personal without parameters resumes the unfinished stored game', async ({
  page,
}) => {
  // A five-minute game, resumed the next day by a URL without any parameters:
  // the room's default control does not match, and the stored game still wins.
  await page.goto('/personal?minutes=5&increment=0')
  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()
  await expect(page.getByTestId('move-list')).toContainText('e4')

  // Tomorrow's return path: a bookmark, the tab bar, a remembered URL without
  // parameters. The stored game is the one that opens, whatever control it had.
  await page.goto('/personal')
  await page.getByTestId('chess-square-e4').waitFor()
  await expect(page.getByTestId('chess-square-e4').locator('[data-piece]')).toHaveAttribute(
    'data-piece',
    'wp',
  )
  await expect(page.getByTestId('move-list')).toContainText('e4')

  // And the resumed game keeps playing on its own control: a black move (black is
  // the side to move) leaves a game state that reloads with both moves intact.
  await page.getByTestId('chess-square-d7').click()
  await page.getByTestId('chess-square-d5').click()
  await expect(page.getByTestId('move-list')).toContainText('d5')
  await page.reload()
  await expect(page.getByTestId('move-list')).toContainText('d5')
})

test('the setup page offers the unfinished game back and the card reaches it', async ({
  page,
}) => {
  await page.goto('/personal?minutes=10&increment=0')
  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()
  await expect(page.getByTestId('move-list')).toContainText('e4')

  await page.goto('/personal/setup')
  const card = page.getByTestId('personal-resume-card')
  // The card is the compact header button now; it says only "continue".
  await expect(card).toContainText('ادامه بازی')
  await card.click()

  await page.getByTestId('chess-square-e4').waitFor()
  await expect(page.getByTestId('chess-square-e4').locator('[data-piece]')).toHaveAttribute(
    'data-piece',
    'wp',
  )
})

test('time the browser spent away from a personal game is counted against the mover', async ({
  page,
}) => {
  // The game was left five minutes ago with ten minutes in the bank, white to move.
  await page.addInitScript((payload) => {
    window.localStorage.setItem('realtime-chess-personal-game', payload)
  }, personalSnapshotPayload({ activeSince: Date.now() - 5 * 60_000 }))

  await page.goto('/personal?minutes=10&increment=0')

  // The clock on return has already burned the five minutes: it opens at half its
  // bank, not at the ten the snapshot carried, and the mover keeps burning live.
  await expect(page.getByTestId('own-clock')).toHaveText(/^(04:5\d|05:00)$/)
})

test('a clock that ran out while the browser was away flags the game on return', async ({
  page,
}) => {
  // Left just over ten minutes ago: the flag fell while nobody was watching.
  await page.addInitScript((payload) => {
    window.localStorage.setItem('realtime-chess-personal-game', payload)
  }, personalSnapshotPayload({ activeSince: Date.now() - 601_000 }))

  await page.goto('/personal?minutes=10&increment=0')

  // Black wins on time; the seat that stepped away reads the loss.
  await expect(page.getByTestId('own-result-delta')).toHaveText('باخت')
  await expect(page.getByTestId('opponent-result-delta')).toHaveText('برد')
})
