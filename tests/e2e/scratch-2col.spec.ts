import { test, expect } from '@playwright/test'

test('scratch: two-column account rows', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/?tab=profile')
  await page.getByTestId('profile-mode-register').click()
  await page.getByTestId('profile-name-input').fill(`g${Date.now()}`)
  await page.getByTestId('profile-password-input').fill('farzad82')
  await page.getByTestId('profile-confirm-password-input').fill('farzad82')
  await page.getByTestId('profile-register-btn').click()
  await expect(page.getByTestId('profile-username-value')).toBeVisible({ timeout: 60_000 })
  await page.waitForTimeout(900)

  const rows = await page.evaluate(() => {
    const ids = [
      'profile-panel-friends',
      'profile-panel-notifications',
      'profile-panel-games',
      'profile-panel-password',
      'profile-logout-btn',
    ]
    return ids.map((id) => {
      const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement
      const b = el.getBoundingClientRect()
      return { id, top: Math.round(b.top), left: Math.round(b.left), w: Math.round(b.width) }
    })
  })
  console.log('ROWS', JSON.stringify(rows, null, 1))
  const box = await page.getByTestId('profile-panel-friends').boundingBox()
  if (box) {
    await page.screenshot({
      path: 'test-results/two-col.png',
      clip: { x: box.x - 320, y: box.y - 60, width: 600, height: 330 },
    })
  }
  throw new Error('done')
})