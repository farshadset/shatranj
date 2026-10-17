import { test, expect, devices } from '@playwright/test'
import { signInAsAdmin } from './helpers/admin'

const ROUTES = ['/', '/about', '/bot', '/learn', '/offline', '/personal', '/sync', '/game/local/x', '/analysis']

test.use({ ...devices['iPhone 13'] })

test.describe('mobile bottom bar', () => {
  test('is on every page, full width, pinned to the bottom', async ({ page }) => {
    for (const route of ROUTES) {
      await page.goto(route, { waitUntil: 'domcontentloaded' })
      const bar = page.locator('footer:has([data-testid="footer-tab-home"])')
      await expect(bar, route).toBeVisible()
      const box = await bar.boundingBox()
      expect(box!.width, route).toBeCloseTo(page.viewportSize()!.width, 0)
      expect(box!.y + box!.height, route).toBeGreaterThan(560)
    }
  })

  test('hides the news tab from everyone but the administrator', async ({ page }) => {
    await page.goto('/sync', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('[data-testid="footer-tab-news"]')).toHaveCount(0)
    await signInAsAdmin(page)
    await page.goto('/sync', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('[data-testid="footer-tab-news"]')).toBeVisible()
  })

  test('lights the news tab on the news page, for the administrator', async ({ page }) => {
    await signInAsAdmin(page)
    await page.goto('/news', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('[data-testid="footer-tab-news"]')).toHaveAttribute('aria-current', 'page')
  })

  test('is gone on a desktop viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/about', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('footer:has([data-testid="footer-tab-home"])')).toBeHidden()
  })
})
