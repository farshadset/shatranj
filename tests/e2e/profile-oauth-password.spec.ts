import { expect, test } from '@playwright/test'

const username = 'googleplayer'

const overview = {
  username,
  friends: [],
  friendPresence: [],
  incomingRequests: [],
  outgoingRequests: [],
  incomingGameInvites: [],
  incomingCount: 0,
  joinedAt: 1_700_000_000_000,
  presenceVisibility: 'everyone',
  hasPassword: false,
  presence: null,
}

test('a Google account is offered a first password, not a password change', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('chess-profile-name', 'googleplayer')
  })

  await page.route(/\/api\/profile\?action=health$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'ok', persistence: 'supabase' }),
    })
  )
  await page.route(/\/api\/profile\?action=friendsOverview.*$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(overview),
    })
  )
  await page.route(/\/api\/profile\?action=notifications.*$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ notifications: [], unreadCount: 0 }),
    })
  )
  await page.route(/\/api\/profile\?action=setPassword$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ user: { username }, hasPassword: true }),
    })
  )

  await page.goto('/?tab=profile', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('profile-pencil').click()

  const row = page.getByTestId('profile-account-password')
  await expect(row).toContainText('ثبت رمز عبور')
  await row.click()

  await expect(page.getByTestId('profile-current-password-input')).toHaveCount(0)
  await page.getByTestId('profile-new-password-input').fill('secret123')
  await page.getByTestId('profile-confirm-new-password-input').fill('secret123')
  await page.getByTestId('profile-set-password-btn').click()

  await expect(page.getByTestId('profile-account-password')).toContainText('تغییر رمز عبور')
})
