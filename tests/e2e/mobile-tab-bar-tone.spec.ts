import { test, expect, devices } from '@playwright/test'

const PANEL = 'footer:has([data-testid="footer-tab-home"]) > div'

test.use({ ...devices['iPhone 13'] })

/** #141414 — the bar wears one background on the game pages and everywhere else. */
const BAR = 'rgb(20, 20, 20)'

test('the bar keeps one background on every page', async ({ page }) => {
  for (const route of ['/personal', '/bot', '/?tab=puzzle', '/?tab=profile', '/about', '/learn', '/sync']) {
    await page.goto(route, { waitUntil: 'domcontentloaded' })
    // the home page reads `?tab=` on the client, so the bar settles a beat after load
    const panel = page.locator(PANEL)
    await expect(panel, route).toHaveCSS('background-color', BAR)
    await expect(panel, route).toHaveCSS('background-image', 'none')
  }
})
