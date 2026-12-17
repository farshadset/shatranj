import { expect, test, type Page } from '@playwright/test'
import { Chess } from 'chess.js'

import { playerPuzzleId } from '@/lib/chess/my-puzzles'

const setupPosition = () => {
  const board = new Chess()
  board.move('e4')
  return board.fen()
}

const clientIdFor = (name: string) =>
  `e2e-personal-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

async function openPuzzleTab(page: Page, clientId: string): Promise<void> {
  await page.addInitScript((id) => {
    window.localStorage.setItem('realtime-chess-client-id', id)
    window.localStorage.setItem(`chilli-puzzle-start-level:g:${id}`, 'all')
  }, clientId)
  await page.goto('/')

  const sidebar = page.getByTestId('sidebar-item-puzzle')
  const footer = page.getByTestId('footer-tab-puzzle')
  await expect
    .poll(
      async () =>
        (await sidebar.isVisible().catch(() => false)) ||
        (await footer.isVisible().catch(() => false)),
      { timeout: 15_000 }
    )
    .toBe(true)
  await ((await sidebar.isVisible()) ? sidebar : footer).click()
  await expect(page.getByTestId('puzzle-content')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('puzzle-rating')).toBeVisible()
}

test.describe('my puzzles', () => {
  test('the personal tab is locked without revealing a count', async ({ page }) => {
    await openPuzzleTab(page, clientIdFor('locked'))

    await page.getByTestId('puzzle-mode-toggle').click()
    const locked = page.getByTestId('my-puzzles-locked')
    await expect(locked).toBeVisible()
    await expect(locked).toContainText('هنوز پازلی از بازی‌های شما ساخته نشده است')
    await expect(locked).not.toContainText('20')
    await expect(locked).not.toContainText('۲۰')

    await page.getByTestId('my-puzzles-back').click()
    await expect(page.getByTestId('puzzle-content')).toHaveAttribute('data-mode', 'catalog')
    await expect(page.getByTestId('puzzle-mode-toggle')).toHaveAttribute('aria-pressed', 'false')
  })

  test('twenty generated positions unlock the tab without leaving the page', async ({
    page,
    request,
  }) => {
    const clientId = clientIdFor('unlocked')
    const playerKey = `g:${clientId}`
    const puzzles = Array.from({ length: 20 }, (_, index) => ({
      playerKey,
      source: 'site',
      sourceGameId: `e2e-personal-game-${clientId}-${index}`,
      sourcePly: 3,
      fen: setupPosition(),
      moves: ['e7e5', 'f1c4'],
      solverColor: 'w',
      rating: 1500,
      ratingDeviation: 150,
      themes: ['advantage'],
      gameUrl: null,
    }))
    const saved = await request.post('/api/puzzles/mine', {
      data: { playerKey, puzzles },
    })
    expect(saved.status()).toBe(200)
    expect((await saved.json()).unlocked).toBe(true)

    await openPuzzleTab(page, clientId)
    await page.getByTestId('puzzle-mode-toggle').click()

    await expect(page.getByTestId('puzzle-content')).toHaveAttribute('data-mode', 'mine')
    await expect(page.getByTestId('puzzle-mode-toggle')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('puzzle-theme-advantage')).toBeVisible({
      timeout: 30_000,
    })
    // A personal position has no provider game to walk back into; the tab says so
    // rather than asking the history route and showing its error.
    await page.getByTitle('بازگشت به شروع بازی').click()
    await expect
      .poll(async () =>
        page.getByTestId('puzzle-content').getAttribute('data-game-history')
      )
      .toBe('missing')
  })
})

test('a personal puzzle is rated through the normal attempt path', async ({ request }) => {
  const clientId = clientIdFor('rated')
  const playerKey = `g:${clientId}`
  const sourceGameId = `e2e-personal-rated-${clientId}`
  const puzzle = {
    playerKey,
    source: 'site',
    sourceGameId,
    sourcePly: 3,
    fen: setupPosition(),
    moves: ['e7e5', 'f1c4'],
    solverColor: 'w',
    rating: 1500,
    ratingDeviation: 150,
    themes: ['advantage'],
    gameUrl: null,
  }
  const saved = await request.post('/api/puzzles/mine', {
    data: { playerKey, puzzles: [puzzle] },
  })
  expect(saved.status()).toBe(200)
  expect((await saved.json()).saved).toBe(1)

  const puzzleId = playerPuzzleId({
    playerKey,
    source: 'site',
    sourceGameId,
    sourcePly: 3,
  })
  const attempt = await request.post('/api/puzzles/state', {
    data: { playerKey, puzzleId, solved: true, hintUsed: false },
  })
  expect(attempt.status()).toBe(200)
  const body = await attempt.json()
  expect(body.ok).toBe(true)
  expect(body.result.applied).toBe(true)
  expect(body.result.rating).toBeGreaterThan(1500)
})
