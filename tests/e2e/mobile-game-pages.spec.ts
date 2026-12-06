import { test, expect, devices } from '@playwright/test'

// #232323 — the bot room's warm charcoal, one ground at every width.
const BOT_GROUND = 'rgb(35, 35, 35)'
// #1E1E1E — the chess room's charcoal on a phone.
const ROOM_GROUND = 'rgb(30, 30, 30)'
// #262626 — one step above it, the room charcoal a desktop gets.
const ROOM_GROUND_DESKTOP = 'rgb(38, 38, 38)'
// #161616 — the site's page ground for the tabs that are not rooms.
const PAGE_GROUND = 'rgb(22, 22, 22)'
// #141414 — the one background the bottom bar wears.
const BAR = 'rgb(20, 20, 20)'

const GAME_PAGES = [
  ['/bot', BOT_GROUND, BOT_GROUND],
  ['/online', ROOM_GROUND, ROOM_GROUND_DESKTOP],
  ['/?tab=puzzle', ROOM_GROUND, ROOM_GROUND_DESKTOP],
  ['/personal', ROOM_GROUND, ROOM_GROUND_DESKTOP],
] as const

test.use({ ...devices['iPhone 13'] })

async function expectPageBackground(
  page: import('@playwright/test').Page,
  url: string,
  expected: string,
) {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  // A direct load of `?tab=` paints the shell before the client has read the tab,
  // so the ground settles a beat after the document. Poll it rather than read once.
  await expect
    .poll(
      () =>
        page
          .locator('main, body > div')
          .first()
          .evaluate((node) => getComputedStyle(node).backgroundColor),
      { timeout: 5_000 },
    )
    .toBe(expected)
}

test('a phone gets each game page its own ground', async ({ page }) => {
  for (const [url, phone] of GAME_PAGES) {
    await expectPageBackground(page, url, phone)
  }
})

test('a desktop keeps the room grounds', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const [url, , desktop] of GAME_PAGES) {
    await expectPageBackground(page, url, desktop)
  }
})

test('the other home tabs keep the page ground on a phone', async ({ page }) => {
  await expectPageBackground(page, '/?tab=profile', PAGE_GROUND)

  // The home tab paints its gradient rather than a flat colour, so it is the
  // image that has to be there, not a background colour. The shell can spend a
  // beat on its loading paint, so the gradient is polled for rather than read once.
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await expect
    .poll(
      () => page.locator('main, body > div').first().evaluate((node) => getComputedStyle(node).backgroundImage),
      { timeout: 5_000 },
    )
    .toContain('linear-gradient')
})

test('the bottom bar on those pages keeps one background', async ({ page }) => {
  for (const [url] of GAME_PAGES) {
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    const panel = page.locator('footer:has([data-testid="footer-tab-home"]) > div')
    if (await panel.count()) {
      await expect(panel, url).toHaveCSS('background-color', BAR)
    }
  }
})
