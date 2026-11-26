import { test, expect, type Browser, type Page } from '@playwright/test'

/** The signed-in name key the profile page keeps the reader's username under. */
const KEY = 'chess-profile-name'
const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3001'
const A = `seedpa${Date.now() % 100000}`
const B = `seedpb${Date.now() % 100000}`
let cookieA = ''

async function api(path: string, body?: unknown, cookie?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (cookie) headers.cookie = cookie
  return fetch(`${BASE}${path}`, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
}

async function register(browser: Browser, username: string): Promise<string> {
  const context = await browser.newContext({ baseURL: BASE })
  const page = await context.newPage()
  try {
    await page.goto('/?tab=profile', { waitUntil: 'domcontentloaded' })
    await page.getByTestId('profile-mode-register').click()
    await page.getByTestId('profile-name-input').fill(username)
    await page.getByTestId('profile-password-input').fill('test-pass-1')
    await page.getByTestId('profile-confirm-password-input').fill('test-pass-1')
    await page.getByTestId('profile-register-btn').click()
    await expect(page.getByTestId('profile-username-value')).toContainText(username)
    const session = (await context.cookies(BASE)).find(
      (cookie) => cookie.name === 'chilli-player',
    )
    expect(session?.value).toBeTruthy()
    return `chilli-player=${session!.value}`
  } finally {
    await context.close()
  }
}

async function useSession(page: Page, cookie: string): Promise<void> {
  const separator = cookie.indexOf('=')
  await page.context().addCookies([
    {
      name: cookie.slice(0, separator),
      value: cookie.slice(separator + 1),
      url: BASE,
    },
  ])
}

test.beforeAll(async ({ browser }) => {
  cookieA = await register(browser, A)
})

test('profile friend button follows the relation', async ({ page, browser }) => {
  const cookieB = await register(browser, B)
  await useSession(page, cookieB)
  await page.goto('/profile/x')
  await page.evaluate(
    ([key, name]) => localStorage.setItem(key as string, name as string),
    [KEY, B],
  )

  await page.goto(`/profile/${A}`)
  await expect(page.getByTestId('profile-add-friend')).toBeVisible()

  await api('/api/profile?action=friend-request', { fromUsername: A, toUsername: B }, cookieA)
  await page.reload()
  await expect(page.getByTestId('profile-accept-friend')).toBeVisible()
  await expect(page.getByTestId('profile-reject-friend')).toBeVisible()
  await expect(page.getByTestId('profile-add-friend')).toHaveCount(0)

  await page.getByTestId('profile-accept-friend').click()
  await expect(page.getByTestId('profile-remove-friend')).toBeVisible()
  await expect(page.getByTestId('profile-accept-friend')).toHaveCount(0)

  await page.getByTestId('profile-remove-friend').click()
  await expect(page.getByTestId('profile-add-friend')).toBeVisible()

  await api('/api/profile?action=friend-request', { fromUsername: A, toUsername: B }, cookieA)
  await page.reload()
  await expect(page.getByTestId('profile-reject-friend')).toBeVisible()
  await page.getByTestId('profile-reject-friend').click()
  await expect(page.getByTestId('profile-add-friend')).toBeVisible()
  await expect(page.getByTestId('profile-remove-friend')).toHaveCount(0)
})

test('viewer with a non-ascii name still sees the answer buttons', async ({ page, browser }) => {
  // register only demands three characters, so names with dashes and Persian
  // letters are real accounts; the profile page must not read them as signed
  // out, or their incoming requests render as a plain add button.
  const C = `کاربر-${Date.now() % 100000}`
  const cookieC = await register(browser, C)
  await api('/api/profile?action=friend-request', { fromUsername: A, toUsername: C }, cookieA)

  await useSession(page, cookieC)
  await page.goto('/profile/x')
  await page.evaluate(
    ([key, name]) => localStorage.setItem(key as string, name as string),
    [KEY, C],
  )
  await page.goto(`/profile/${A}`)
  await expect(page.getByTestId('profile-accept-friend')).toBeVisible()
  await expect(page.getByTestId('profile-reject-friend')).toBeVisible()
  await expect(page.getByTestId('profile-add-friend')).toHaveCount(0)

  await page.getByTestId('profile-accept-friend').click()
  await expect(page.getByTestId('profile-remove-friend')).toBeVisible()
})
