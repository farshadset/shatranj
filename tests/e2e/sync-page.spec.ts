import { expect, test } from '@playwright/test'

test('the sync screen is open to a visitor instead of the coming-soon notice', async ({ page }) => {
  await page.goto('/sync', { waitUntil: 'domcontentloaded' })

  await expect(page.getByTestId('sync-page')).toBeVisible()
  await expect(page.getByTestId('sync-coming-soon')).toHaveCount(0)
})

test('the sync screen keeps the desktop rail, with no row selected', async ({ page }) => {
  await page.goto('/sync', { waitUntil: 'domcontentloaded' })

  await expect(page.getByTestId('home-sidebar')).toBeVisible()
  await expect(
    page.locator('[data-testid="home-sidebar"] [aria-current="page"]'),
  ).toHaveCount(0)

  const rail = await page.getByTestId('home-sidebar').boundingBox()
  const pageBox = await page.getByTestId('sync-page').boundingBox()
  expect(rail).not.toBeNull()
  expect(pageBox).not.toBeNull()
  if (rail && pageBox) {
    expect(rail.x).toBeGreaterThan(pageBox.x + pageBox.width / 2)
  }
})

test('the two provider accounts sit behind their own tabs', async ({ page }) => {
  await page.goto('/sync', { waitUntil: 'networkidle' })

  const lichessTab = page.getByTestId('sync-provider-tab-lichess')
  const chesscomTab = page.getByTestId('sync-provider-tab-chesscom')

  await expect(lichessTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('sync-provider-panel-lichess')).toBeVisible()
  await expect(page.getByTestId('sync-provider-panel-chesscom')).toBeHidden()

  await chesscomTab.click()

  await expect(chesscomTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('sync-provider-panel-chesscom')).toBeVisible()
  await expect(page.getByTestId('sync-provider-panel-lichess')).toBeHidden()
})

test('the help circle next to the heading explains what is and is not imported', async ({ page }) => {
  await page.goto('/sync', { waitUntil: 'networkidle' })

  const help = page.getByTestId('sync-import-help')
  const button = page.getByTestId('sync-import-help-btn')

  await expect(help).toHaveCount(0)
  await expect(button).toHaveAttribute('aria-expanded', 'false')

  await button.click()

  await expect(help).toBeVisible()
  await expect(help).toHaveAttribute('role', 'dialog')
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await expect(help).toContainText('lichess')
  await expect(help).toContainText('chess.com')
  await expect(help).toContainText('تا سقف طرح شما')
  await expect(help).toContainText('Crazyhouse')
  await expect(help).toContainText('کل تاریخچه')

  await page.keyboard.press('Escape')
  await expect(help).toHaveCount(0)
  await expect(button).toHaveAttribute('aria-expanded', 'false')

  await button.click()
  await expect(help).toBeVisible()

  await page.getByTestId('sync-import-help-overlay').click({ position: { x: 8, y: 8 } })
  await expect(help).toHaveCount(0)

  await button.click()
  await expect(help).toBeVisible()

  await page.getByTestId('sync-import-help-close').click()
  await expect(help).toHaveCount(0)
})

test('chess.com asks for a profile code and explains where to put it', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('chess-sync-guest-owner', 'guest-verify01')
  })

  const challenge = {
    username: 'hikaru',
    code: 'CC-ABC234',
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  }
  let linked = false
  let started = false

  const emptyOverview = {
    links: [],
    chesscomChallenge: null,
    capabilities: {
      lichess: { available: true, clientId: 'chillichess.website' },
      chesscom: { available: true },
    },
    defaults: { importGames: 200 },
  }

  await page.route(/\/api\/sync(\?.*)?$/, async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...emptyOverview,
          chesscomChallenge: started ? challenge : null,
          links: linked
            ? [
                {
                  id: 'link-chesscom',
                  provider: 'chesscom',
                  externalUsername: 'hikaru',
                  verified: true,
                  verificationMethod: 'profile_token',
                  profile: {
                    username: 'hikaru',
                    displayName: 'Hikaru Nakamura',
                    avatarUrl: null,
                    country: 'US',
                    title: 'GM',
                    joinedAt: null,
                    lastOnlineAt: null,
                    followCount: null,
                  },
                  ratings: {},
                  totalGames: 0,
                  importedGameCount: 0,
                  lastSyncedAt: null,
                  lastImportedAt: null,
                  lastSyncError: null,
                },
              ]
            : [],
        }),
      })
      return
    }

    const body = route.request().postDataJSON()
    if (body.action === 'start-chesscom-verification') {
      started = true
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, challenge }),
      })
      return
    }

    if (body.action === 'verify-chesscom') {
      linked = true
      started = false
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, link: { id: 'link-chesscom' } }),
      })
      return
    }

    await route.fulfill({ status: 400, contentType: 'application/json', body: '{}' })
  })

  await page.route(/\/api\/sync\/games(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ games: [], total: 0 }),
    })
  )

  await page.goto('/sync', { waitUntil: 'networkidle' })
  await page.getByTestId('sync-provider-tab-chesscom').click()
  await expect(page.getByTestId('sync-provider-panel-chesscom')).toBeVisible()
  await page.getByTestId('sync-chesscom-username-input').fill('hikaru')
  await page.getByTestId('sync-link-chesscom-btn').click()

  await expect(page.getByTestId('sync-chesscom-guide')).toBeVisible()
  await expect(page.getByTestId('sync-chesscom-code')).toHaveText('CC-ABC234')
  await expect(page.getByTestId('sync-chesscom-guide')).toContainText('Location')
  await expect(page.getByTestId('sync-verify-chesscom-btn')).toBeVisible()

  await page.getByTestId('sync-verify-chesscom-btn').click()

  await expect(page.getByTestId('sync-linked-chesscom')).toBeVisible()
})

test('an old unverified chess.com link asks for proof instead of importing', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('chess-sync-guest-owner', 'guest-verify02')
  })

  await page.route(/\/api\/sync(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        links: [
          {
            id: 'link-chesscom',
            provider: 'chesscom',
            externalUsername: 'oldname',
            verified: false,
            verificationMethod: 'username_only',
            profile: {
              username: 'oldname',
              displayName: null,
              avatarUrl: null,
              country: null,
              title: null,
              joinedAt: null,
              lastOnlineAt: null,
              followCount: null,
            },
            ratings: {},
            totalGames: 0,
            importedGameCount: 0,
            lastSyncedAt: null,
            lastImportedAt: null,
            lastSyncError: null,
          },
        ],
        chesscomChallenge: null,
        capabilities: {
          lichess: { available: true, clientId: 'chillichess.website' },
          chesscom: { available: true },
        },
        defaults: { importGames: 200 },
      }),
    })
  )

  await page.goto('/sync', { waitUntil: 'networkidle' })
  await page.getByTestId('sync-provider-tab-chesscom').click()
  await expect(page.getByTestId('sync-provider-panel-chesscom')).toBeVisible()

  await expect(page.getByTestId('sync-chesscom-status')).toHaveText('در انتظار تأیید')
  await expect(page.getByTestId('sync-verify-chesscom-start-btn')).toBeVisible()
  await expect(page.getByTestId('sync-import-btn-chesscom')).toHaveCount(0)
  await expect(page.getByTestId('sync-unlink-btn-chesscom-inline')).toBeVisible()
})

test('the daily catch-up and merge checkboxes are stored, and the refresh icon is gone', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('chess-sync-guest-owner', 'guest-autosync1')
  })

  let autoSync = false
  let mergeHistory = false
  let storedValue: unknown = null
  let storedMerge: unknown = null
  let backlogImport: unknown = null

  await page.route(/\/api\/sync(\?.*)?$/, async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          links: [
            {
              id: 'link-chesscom',
              provider: 'chesscom',
              externalUsername: 'hikaru',
              verified: true,
              verificationMethod: 'profile_token',
              profile: {
                username: 'hikaru',
                displayName: null,
                avatarUrl: null,
                country: null,
                title: null,
                joinedAt: null,
                lastOnlineAt: null,
                followCount: null,
              },
              ratings: {},
              totalGames: 0,
              importedGameCount: 0,
              lastSyncedAt: null,
              lastImportedAt: null,
              lastSyncError: null,
              autoSync,
              mergeHistory,
            },
          ],
          chesscomChallenge: null,
          capabilities: {
            lichess: { available: true, clientId: 'chillichess.website' },
            chesscom: { available: true },
          },
          defaults: { importGames: 200 },
        }),
      })
      return
    }

    const body = route.request().postDataJSON()
    if (body.action === 'set-auto-sync') {
      autoSync = body.autoSync === true
      storedValue = body.autoSync
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, provider: 'chesscom', autoSync }),
      })
      return
    }
    if (body.action === 'set-merge-history') {
      mergeHistory = body.mergeHistory === true
      storedMerge = body.mergeHistory
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, provider: 'chesscom', mergeHistory }),
      })
      return
    }
    if (body.action === 'import') {
      backlogImport = body.maxGames
      await route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          job: {
            id: 'job-backlog',
            provider: 'chesscom',
            status: 'queued',
            scanned: 0,
            stored: 0,
            skipped: 0,
          },
        }),
      })
      return
    }

    await route.fulfill({ status: 400, contentType: 'application/json', body: '{}' })
  })

  await page.route(/\/api\/sync\/games(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ games: [], total: 0 }),
    })
  )

  await page.goto('/sync', { waitUntil: 'networkidle' })
  await page.getByTestId('sync-provider-tab-chesscom').click()

  await expect(page.getByTestId('sync-refresh-btn-chesscom')).toHaveCount(0)

  const checkbox = page.getByTestId('sync-auto-sync-chesscom').getByRole('checkbox')
  await expect(checkbox).toBeVisible()
  await expect(checkbox).not.toBeChecked()

  await checkbox.click()

  await expect(checkbox).toBeChecked()
  await expect.poll(() => storedValue).toBe(true)
  await expect.poll(() => backlogImport).toBe(200)
  await expect(page.getByTestId('sync-import-job-chesscom')).toBeVisible()

  const autoHelp = page.getByTestId('sync-auto-sync-help')
  await expect(autoHelp).toHaveCount(0)
  await page.getByTestId('sync-auto-sync-help-btn').click()
  await expect(autoHelp).toBeVisible()
  await expect(autoHelp).toHaveAttribute('role', 'dialog')
  await expect(autoHelp).toContainText('هر ۲۴ ساعت')
  await expect(autoHelp).toContainText('چند دقیقه')
  await expect(checkbox).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(autoHelp).toHaveCount(0)

  const mergeCheckbox = page.getByTestId('sync-merge-history-chesscom').getByRole('checkbox')
  await expect(mergeCheckbox).toBeVisible()
  await expect(mergeCheckbox).not.toBeChecked()

  const mergeHelp = page.getByTestId('sync-merge-help')
  await expect(mergeHelp).toHaveCount(0)
  await page.getByTestId('sync-merge-help-btn').click()
  await expect(mergeHelp).toBeVisible()
  await expect(mergeHelp).toHaveAttribute('role', 'dialog')
  await expect(mergeHelp).toContainText('۱۲۰۰')
  await expect(mergeHelp).toContainText('Elo')
  await expect(mergeHelp).toContainText('Daily')
  await expect(mergeCheckbox).not.toBeChecked()
  await page.getByTestId('sync-merge-help-close').click()
  await expect(mergeHelp).toHaveCount(0)

  await mergeCheckbox.click()

  await expect(mergeCheckbox).toBeChecked()
  await expect.poll(() => storedMerge).toBe(true)
})

test('a lichess link that needs reconnecting offers the button, not just the error', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('chess-sync-guest-owner', 'guest-reconnect1')
  })

  let authorizeReturnTo: string | null = null

  await page.route(/\/api\/sync(\?.*)?$/, async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          links: [
            {
              id: 'link-lichess',
              provider: 'lichess',
              externalUsername: 'oldname',
              verified: true,
              verificationMethod: 'oauth',
              profile: {
                username: 'oldname',
                displayName: null,
                avatarUrl: null,
                country: null,
                title: null,
                joinedAt: null,
                lastOnlineAt: null,
                followCount: null,
              },
              ratings: {},
              totalGames: 0,
              importedGameCount: 0,
              lastSyncedAt: null,
              lastImportedAt: null,
              lastSyncError: 'توکن lichess معتبر نیست. اتصال را دوباره برقرار کنید.',
            },
          ],
          chesscomChallenge: null,
          capabilities: {
            lichess: { available: true, clientId: 'chillichess.website' },
            chesscom: { available: true },
          },
          defaults: { importGames: 200 },
        }),
      })
      return
    }

    const body = route.request().postDataJSON()
    if (body.action === 'lichess-authorize') {
      authorizeReturnTo = body.returnTo ?? null
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authorizationUrl: 'https://lichess.org/oauth?state=test' }),
      })
      return
    }

    await route.fulfill({ status: 400, contentType: 'application/json', body: '{}' })
  })

  await page.route(/\/api\/sync\/games(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ games: [], total: 0 }),
    })
  )

  await page.route('https://lichess.org/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>lichess</body></html>' })
  )

  await page.goto('/sync', { waitUntil: 'networkidle' })

  await expect(page.getByTestId('sync-error-lichess')).toContainText('اتصال را دوباره برقرار کنید')

  const reconnect = page.getByTestId('sync-reconnect-lichess-btn')
  await expect(reconnect).toBeVisible()

  await reconnect.click()

  await expect.poll(() => authorizeReturnTo).toBe('/sync')
  await page.waitForURL(/lichess\.org/)
})

test('coming back from lichess reports it as the site toast, not a banner', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('chess-sync-guest-owner', 'guest-toast1')
  })

  await page.route(/\/api\/sync(\?.*)?$/, async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          links: [],
          chesscomChallenge: null,
          capabilities: {
            lichess: { available: true, clientId: 'chillichess.website' },
            chesscom: { available: true },
          },
          defaults: { importGames: 300 },
        }),
      })
      return
    }

    await route.fulfill({ status: 400, contentType: 'application/json', body: '{}' })
  })

  await page.route(/\/api\/sync\/games(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ games: [], total: 0 }),
    })
  )

  await page.goto('/sync?linked=lichess', { waitUntil: 'domcontentloaded' })

  await expect(page.getByTestId('app-toast-message')).toContainText(
    'حساب lichess متصل شد؛ بازی‌ها در حال دریافت است.'
  )
  await expect(page).toHaveURL(/\/sync$/)
})
