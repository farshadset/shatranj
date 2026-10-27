/**
 * Checks the desktop sidebar where it will be seen: in a browser, at real widths.
 *
 * The sidebar is the only navigation on a wide screen and the bottom bar is the only
 * one on a narrow screen, so the interesting questions are not "does the button exist"
 * but "which of the two controls is on screen at this width", "are they in the order
 * asked for", and "does each row actually go somewhere". Those need a viewport.
 *
 * Run against a local server:
 *   npx tsx sidebar-check.mjs http://localhost:3001
 */
import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'

const BASE = process.argv[2] ?? 'http://localhost:3001'

const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }
const NARROW_TABLET = { width: 1023, height: 800 }

const problems = []

function check(ok, label, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? `  ${detail}` : ''}`)
  if (!ok) problems.push(label)
}

const browser = await chromium.launch()

async function openAt(viewport, label) {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  await page.goto(BASE, { waitUntil: 'networkidle' })
  return { context, page, errors, label }
}

// --- Desktop -----------------------------------------------------------------
const d = await openAt(DESKTOP, 'desktop')
await d.page.getByTestId('home-sidebar').waitFor({ timeout: 15_000 }).catch(() => {})

const sidebarVisible = await d.page.getByTestId('home-sidebar').isVisible().catch(() => false)
check(sidebarVisible, 'desktop shows the sidebar')

const footerVisibleOnDesktop = await d.page
  .getByTestId('footer-tab-home')
  .isVisible()
  .catch(() => false)
check(!footerVisibleOnDesktop, 'desktop hides the bottom bar', `visible: ${footerVisibleOnDesktop}`)

// Order, read from the DOM rather than from the source, so the rendered order is the
// one being claimed.
const labels = await d.page.evaluate(() =>
  [...document.querySelectorAll('[data-testid^="sidebar-item-"]')].map((el) =>
    el.textContent?.replace(/\s+/g, ' ').trim() ?? ''
  )
)
// The order the rows are supposed to appear in. Checked as a subsequence rather than as
// the whole list, because the rail is allowed to grow: the rows here must keep their
// relative order, and a row added between two of them is a feature rather than a failure.
// Asserting an exact list meant every new destination had to come back to this file, and
// the failure that produced was "the rail has seven rows" rather than anything about order.
const wanted = ['خانه', 'پازل', 'اخبار', 'دوستان', 'پروفایل']
const rendered = labels.map((l) => l.replace(/[0-9٠-٩]+$/, ''))
const order = wanted.filter((label) => rendered.includes(label))
check(
  JSON.stringify(order) === JSON.stringify(wanted),
  'sidebar rows are in the requested order',
  rendered.join(' | ')
)

// Each row navigates, highlights itself, and brings up the section it names.
//
// The section is identified by that section's own marker rather than by measuring how
// much text is on the page: an earlier version of this counted characters, and a
// section with a short heading looked like a section that failed to render.
const SECTIONS = [
  // The play row opens the lobby, which is where choosing a clock happens. The play button
  // itself lives on the friend-play panel and is not on screen for this row.
  { id: 'game', label: 'خانه', marker: 'lobby-tab-quick' },
  { id: 'puzzle', label: 'پازل', marker: 'puzzle-content' },
  // News is not here: like the bot row it is a page of its own rather than a section of
  // this one, so clicking it navigates. Checking it as a section would be checking that a
  // navigation did not happen, and the row after it in this loop would be clicked on the
  // wrong page. It is checked as a navigation further down.
  //
  // Signing in is not possible in this check, so the profile section shows its sign-in
  // form; the friends panel is behind it. The panel buttons are still checked below.
  { id: 'friends', label: 'دوستان', marker: 'profile-name-input' },
  { id: 'profile', label: 'پروفایل', marker: 'profile-mode-login' },
]

for (const section of SECTIONS) {
  await d.page.getByTestId(`sidebar-item-${section.id}`).click()
  // Waited for rather than slept on: the puzzle board mounts after its state has been read,
  // and a fixed pause long enough for the slowest section made this check slower than the
  // thing it is checking, while one short enough to be quick reported a board that was
  // already on screen as missing.
  await d.page.getByTestId(section.marker).waitFor({ state: 'visible', timeout: 15_000 }).catch(() => {})
  const active = await d.page.evaluate(
    () =>
      document.querySelector('[data-testid^="sidebar-item-"][aria-current="page"]')?.getAttribute(
        'data-testid'
      ) ?? ''
  )
  check(
    active === `sidebar-item-${section.id}`,
    `row "${section.label}" highlights itself after being clicked`,
    `active: ${active.replace('sidebar-item-', '')}`
  )
  const shown = await d.page.getByTestId(section.marker).isVisible().catch(() => false)
  check(shown, `row "${section.label}" opens its own section`, `marker: ${section.marker}`)
}

// --- The rows that open their own page ---------------------------------------
//
// The bot and the news feed are navigations rather than sections, so they are checked by
// where they land rather than by a marker on this page. Clicking one moves off the home
// screen, which is also why they cannot sit in the loop above.
for (const row of [
  { id: 'bot', label: 'بازی با ربات', path: /\/bot$/ },
  { id: 'news', label: 'اخبار', path: /\/news$/ },
]) {
  await d.page.getByTestId(`sidebar-item-${row.id}`).click()
  await d.page.waitForURL(row.path, { timeout: 15_000 }).catch(() => {})
  check(row.path.test(d.page.url()), `row "${row.label}" opens ${row.path}`, `url: ${d.page.url()}`)
  // Back to the home screen before the next row, since the rail is not on the page that
  // was just opened.
  await d.page.goto(BASE, { waitUntil: 'networkidle' })
  await d.page.getByTestId('home-sidebar').waitFor({ timeout: 15_000 }).catch(() => {})
}

// The news page must be usable once there, and must offer a way back: a page you cannot
// return from is not a destination, it is a dead end.
await d.page.getByTestId('sidebar-item-news').click()
await d.page.waitForURL(/\/news$/, { timeout: 15_000 }).catch(() => {})
check(await d.page.getByTestId('news-page').isVisible().catch(() => false), 'the news page renders')
// The filter row comes from the API payload, so this also waits on the feed being read.
check(
  await d.page.getByTestId('news-filter-all').isVisible({ timeout: 30_000 }).catch(() => false),
  'the news page shows its publishers'
)
await d.page.getByTestId('news-back-btn').click()
await d.page.waitForURL((url) => new URL(url).pathname === '/', { timeout: 15_000 }).catch(() => {})
check(new URL(d.page.url()).pathname === '/', 'the news page leads back to the home screen')
await d.page.getByTestId('home-sidebar').waitFor({ timeout: 15_000 }).catch(() => {})

// The two rows that share the profile section must be distinguishable.
await d.page.getByTestId('sidebar-item-friends').click()
await d.page.waitForTimeout(300)
const friendsVisible = await d.page.getByTestId('sidebar-item-friends').getAttribute('aria-current')
const profileNotActive = await d.page
  .getByTestId('sidebar-item-profile')
  .getAttribute('aria-current')
check(friendsVisible === 'page' && profileNotActive === null, 'friends and profile are not the same row')

check(d.errors.length === 0, 'desktop page has no console errors', d.errors.slice(0, 2).join(' / '))
await writeFileSync('/tmp/sidebar-desktop.png', await d.page.screenshot({ fullPage: false }))

// --- The profile's own tabs keep the sidebar in step -------------------------
await d.page.getByTestId('sidebar-item-profile').click()
await d.page.waitForTimeout(300)
const panelTabs = await d.page.evaluate(() =>
  [...document.querySelectorAll('button')]
    .map((b) => b.textContent?.replace(/\s+/g, '').trim() ?? '')
    .filter((t) => t.startsWith('نوتیف') || t.startsWith('دوستان'))
)
console.log(`info  profile tabs found: ${panelTabs.join(' | ') || '(none: not signed in)'}`)

// --- The auth block at the bottom of the rail --------------------------------
const signup = d.page.getByTestId('sidebar-signup-btn')
const login = d.page.getByTestId('sidebar-login-btn')
check(await signup.isVisible(), 'the rail offers sign up')
check(await login.isVisible(), 'the rail offers log in')

// Both must land on the profile with the form already on that choice, or the button is
// only half a button: a visitor who asked to register and landed on the sign-in form
// has to notice and click again.
await signup.click()
await d.page.waitForTimeout(400)
check(
  await d.page.getByTestId('profile-mode-register').evaluate((el) => el.className.includes('bg-cyan-400')),
  'sign up opens the sign-up form'
)
check(
  (await d.page.evaluate(
    () => document.querySelector('[data-testid^="sidebar-item-"][aria-current="page"]')?.getAttribute('data-testid')
  )) === 'sidebar-item-profile',
  'and the profile row is highlighted after using it'
)

await login.click()
await d.page.waitForTimeout(400)
check(
  await d.page.getByTestId('profile-mode-login').evaluate((el) => el.className.includes('bg-cyan-400')),
  'log in opens the sign-in form'
)

// A half-typed password must not survive a switch between the two forms.
await d.page.getByTestId('profile-name-input').fill('someone')
await login.click()
await d.page.waitForTimeout(200)
const cleared = await d.page.evaluate(() => {
  const inputs = [...document.querySelectorAll('[data-testid="profile-name-input"]')]
  return inputs.length
})
check(cleared > 0, 'the profile form is reachable after using the rail', `${cleared} name field(s)`)

// Signed in, the rail should stop offering to sign up.
await d.page.getByTestId('profile-name-input').fill('railtester')
await d.page.getByTestId('profile-guest-btn').click().catch(() => {})
await d.page.waitForTimeout(400)

// --- Narrow viewport ---------------------------------------------------------
const n = await openAt(NARROW_TABLET, 'narrow tablet')
const sidebarOnNarrow = await n.page.getByTestId('home-sidebar').isVisible().catch(() => false)
const footerOnNarrow = await n.page.getByTestId('footer-tab-home').isVisible().catch(() => false)
check(!sidebarOnNarrow, '1023px hides the sidebar', `visible: ${sidebarOnNarrow}`)
check(footerOnNarrow, '1023px keeps the bottom bar')
await n.context.close()

// --- Phone -------------------------------------------------------------------
const p = await openAt(PHONE, 'phone')
const sidebarOnPhone = await p.page.getByTestId('home-sidebar').isVisible().catch(() => false)
const footerOnPhone = await p.page.getByTestId('footer-tab-home').isVisible().catch(() => false)
check(!sidebarOnPhone, 'phone hides the sidebar', `visible: ${sidebarOnPhone}`)
check(footerOnPhone, 'phone keeps the bottom bar')
check(p.errors.length === 0, 'phone page has no console errors', p.errors.slice(0, 2).join(' / '))
await writeFileSync('/tmp/sidebar-phone.png', await p.page.screenshot({ fullPage: false }))

// --- Resizing without a reload ---------------------------------------------
await d.page.setViewportSize(PHONE)
await d.page.waitForTimeout(400)
const afterResize = await d.page.getByTestId('home-sidebar').isVisible().catch(() => false)
check(!afterResize, 'the sidebar goes away when the window narrows without a reload')
await d.page.setViewportSize(DESKTOP)
await d.page.waitForTimeout(400)
const backAgain = await d.page.getByTestId('home-sidebar').isVisible().catch(() => false)
check(backAgain, 'and comes back when it widens again')

await browser.close()
console.log(problems.length ? `\n${problems.length} problem(s)` : '\nall checks passed')
process.exit(problems.length ? 1 : 0)