import { test, expect, devices } from '@playwright/test'

const INK = 'rgb(16, 24, 49)' // #101831

const PAGES = [
  ['/bot', 'bot'],
  ['/online', 'online'],
  ['/?tab=puzzle', 'puzzle'],
  ['/personal', 'personal'],
]

test.use({ ...devices['iPhone 13'] })

async function pageBackground(page: import('@playwright/test').Page, url: string) {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(700)
  const el = page.locator('main, body > div').first()
  return el.evaluate((node) => getComputedStyle(node).backgroundColor)
}

test('a phone gets the ink ground on the game pages', async ({ page }) => {
  for (const [url] of PAGES) {
    expect(await pageBackground(page, url), url).toBe(INK)
  }
})

test('a desktop keeps what it had', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const [url] of PAGES) {
    const colour = await pageBackground(page, url)
    expect(colour, url).not.toBe(INK)
  }
})

test('the other home tabs are left alone on a phone', async ({ page }) => {
  for (const url of ['/?tab=profile', '/']) {
    expect(await pageBackground(page, url), url).not.toBe(INK)
  }
})

test('the navbar on those pages is ink too', async ({ page }) => {
  for (const [url] of PAGES) {
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    const panel = page.locator('footer:has([data-testid="footer-tab-home"]) > div')
    if (await panel.count()) {
      // Polls rather than reads once: a direct load of `?tab=puzzle` renders `home` first
      // and flips a beat later, because the tab is read on the client.
      await expect(panel, url).toHaveCSS('background-color', INK)
    }
  }
})
