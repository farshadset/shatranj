import { test, expect } from '@playwright/test'

test('scratch: avatar without the ring', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/?tab=profile')
  await page.getByTestId('profile-mode-register').click()
  await page.getByTestId('profile-name-input').fill(`f${Date.now()}`)
  await page.getByTestId('profile-password-input').fill('farzad82')
  await page.getByTestId('profile-confirm-password-input').fill('farzad82')
  await page.getByTestId('profile-register-btn').click()
  await expect(page.getByTestId('profile-username-value')).toBeVisible({ timeout: 60_000 })
  await page.waitForTimeout(1000)
  const box = await page.getByTestId('profile-rating-bullet').boundingBox()
  if (box) {
    await page.screenshot({
      path: 'test-results/avatar.png',
      clip: { x: box.x - 260, y: box.y - 190, width: 560, height: 260 },
    })
  }
  const ringed = await page.locator('.cc-avatar-ring').count()
  console.log('RING ELEMENTS ON PAGE:', ringed)
  throw new Error('done')
})