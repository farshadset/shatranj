import { expect, test } from '@playwright/test'

const overview = {
  links: [
    {
      id: 'link-lichess',
      provider: 'lichess',
      externalUsername: 'Ema111',
      verified: true,
      verificationMethod: 'oauth',
      profile: {
        username: 'Ema111',
        displayName: null,
        avatarUrl: null,
        country: null,
        title: null,
        joinedAt: null,
        lastOnlineAt: null,
        followCount: null,
      },
      ratings: {},
      totalGames: 1,
      importedGameCount: 1,
      lastSyncedAt: null,
      lastImportedAt: null,
      lastSyncError: null,
    },
  ],
  capabilities: {
    lichess: { available: true, clientId: 'chillichess.website' },
    chesscom: { available: true },
  },
  defaults: { importGames: 200 },
}

const importedGame = {
  externalGameId: 'rcWwaYpL',
  provider: 'lichess',
  playedAt: '2026-08-14T12:00:00.000Z',
  rated: true,
  timeClass: 'rapid',
  timeControl: '600+0',
  result: 'loss',
  ownerColor: 'black',
  opponentUsername: 'Ema111',
  opponentRating: 1329,
  ownerRating: 1283,
  opening: 'French Defense: Steiner Variation',
  eco: 'C00',
  accuracy: null,
  moveCount: 30,
  url: 'https://lichess.org/rcWwaYpL',
  pgn: null,
}

test('an imported game uses the profile history row', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('chess-sync-guest-owner', 'guest-syncrow01')
  })

  await page.route(/\/api\/sync(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(overview) })
  )
  await page.route(/\/api\/sync\/games(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        games: [importedGame],
        total: 1,
        openings: [{ eco: 'C00', opening: 'French Defense: Steiner Variation', count: 1 }],
      }),
    })
  )
  await page.route(/\/api\/history\/game(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        game: {
          startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
          moves: [{ san: 'e4' }, { san: 'e5' }],
        },
      }),
    })
  )

  await page.goto('/sync', { waitUntil: 'domcontentloaded' })

  const row = page.getByTestId('sync-game-rcWwaYpL')
  await expect(row).toBeVisible()
  await row.scrollIntoViewIfNeeded()

  await expect(page.getByTestId('sync-games-list')).toHaveCSS('border-top-width', '1px')
  await expect(page.getByTestId('sync-board-preview')).toBeVisible()
  await expect(page.getByTestId('sync-board-preview').locator('img').first()).toBeVisible()
  await expect(page.getByTestId('sync-result-rcWwaYpL')).toContainText('1')
  await expect(page.getByTestId('sync-result-rcWwaYpL')).toContainText('0')
  await expect(row).toContainText('Ema111')
  await expect(row).toContainText('شما')
  await expect(row).toContainText('French Defense: Steiner Variation')
  await expect(row).toContainText('600+0')
})
