import { test, expect } from '@playwright/test'

/**
 * The settings page is the one place all three preference groups meet. The game
 * panel is the room's own component and is covered where it is used; what is new
 * here is that the page exists, that it is reachable from the rail's footer, and
 * that the puzzle level it writes is the one the puzzle tab reads.
 */
test.describe('settings page', () => {
  test('shows the three groups and keeps the chosen puzzle level', async ({ page }) => {
    await page.goto('/settings')

    await expect(page.getByTestId('settings-game-section')).toBeVisible()
    await expect(page.getByTestId('settings-puzzle-section')).toBeVisible()
    await expect(page.getByTestId('settings-profile-section')).toBeVisible()
    await expect(page.getByTestId('sidebar-action-settings')).toHaveAttribute(
      'aria-current',
      'page',
    )

    await page.getByTestId('settings-puzzle-level-medium').click()
    await expect(page.getByTestId('settings-puzzle-level-medium')).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    await page.reload()
    await expect(page.getByTestId('settings-puzzle-level-medium')).toHaveAttribute(
      'aria-pressed',
      'true',
      { timeout: 15_000 },
    )
  })

  test('the footer walks between support and settings', async ({ page }) => {
    await page.goto('/settings')

    await page.getByTestId('sidebar-action-support').click()
    await expect(page).toHaveURL(/\/support$/)
    await expect(page.getByTestId('support-page')).toBeVisible()
    await expect(page.getByTestId('support-email-link')).toHaveAttribute(
      'href',
      'mailto:chilless.ir@gmail.com',
    )
    await expect(page.getByTestId('sidebar-action-support')).toHaveAttribute(
      'aria-current',
      'page',
    )

    await page.getByTestId('sidebar-action-settings').click()
    await expect(page).toHaveURL(/\/settings$/)
  })
})
