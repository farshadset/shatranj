import { test, expect, devices } from '@playwright/test'

const PANEL = 'footer:has([data-testid="footer-tab-home"]) > div'

test.use({ ...devices['iPhone 13'] })

/** #101831 — the ink the bar wears on the pages a game is played on. */
const INK = 'rgb(16, 24, 49)'

test('the bar is ink on the pages a game is played on', async ({ page }) => {
  for (const route of ['/personal', '/bot', '/?tab=puzzle']) {
    await page.goto(route, { waitUntil: 'domcontentloaded' })
    // the home page reads `?tab=` on the client, so the bar settles a beat after load
    await expect(page.locator(PANEL), route).toHaveCSS('background-color', INK)
  }
})

test('and navy on the pages that are not', async ({ page }) => {
  for (const route of ['/?tab=profile', '/about', '/learn', '/sync']) {
    await page.goto(route, { waitUntil: 'domcontentloaded' })
    const panel = page.locator(PANEL)
    await expect(panel, route).toHaveCSS('background-image', /linear-gradient/)
    expect(await panel.evaluate((el) => getComputedStyle(el).backgroundColor), route).not.toBe(INK)
  }
})
