import { expect, test, type Browser } from '@playwright/test'

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3001'
const password = 'test-pass-1'
const suffix = Date.now() % 100000
const owner = `hist${suffix}`
const friend = `histf${suffix}`

async function register(browser: Browser, username: string): Promise<string> {
  const context = await browser.newContext({ baseURL: BASE })
  const page = await context.newPage()
  try {
    await page.goto('/?tab=profile', { waitUntil: 'domcontentloaded' })
    await page.getByTestId('profile-mode-register').click()
    await page.getByTestId('profile-name-input').fill(username)
    await page.getByTestId('profile-password-input').fill(password)
    await page.getByTestId('profile-confirm-password-input').fill(password)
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

test.describe.serial('game history visibility', () => {
  let ownerCookie = ''
  let friendCookie = ''

  test.beforeAll(async ({ browser }) => {
    ownerCookie = await register(browser, owner)
    friendCookie = await register(browser, friend)
  })

  test('the owner chooses who may read the games and the route enforces it', async ({
    request,
  }) => {
    const history = (cookie?: string) =>
      request.get(`/api/history?owner=${owner}&ownerKind=account&limit=1`, {
        headers: cookie ? { cookie } : {},
      })

    // The default is the behaviour every account had before the setting.
    expect((await history()).status()).toBe(200)

    const setVisibility = (visibility: string) =>
      request.post('/api/profile?action=update-game-history-visibility', {
        headers: { cookie: ownerCookie },
        data: { username: owner, visibility },
      })

    const nobody = await setVisibility('nobody')
    expect(nobody.status()).toBe(200)
    expect(await nobody.json()).toMatchObject({
      user: { username: owner, gameHistoryVisibility: 'nobody' },
    })

    const anonymousDenied = await history()
    expect(anonymousDenied.status()).toBe(403)
    expect(await anonymousDenied.json()).toMatchObject({
      error: { code: 'GAME_HISTORY_PRIVATE' },
    })
    expect((await history(friendCookie)).status()).toBe(403)
    expect((await history(ownerCookie)).status()).toBe(200)

    const overview = await request.get(
      `/api/profile?action=friends&username=${owner}&viewer=${friend}`,
    )
    expect(await overview.json()).toMatchObject({
      gameHistoryVisibility: 'nobody',
      canViewGames: false,
    })

    expect((await setVisibility('friends')).status()).toBe(200)
    expect((await history(friendCookie)).status()).toBe(403)

    const sent = await request.post('/api/profile?action=friend-request', {
      headers: { cookie: friendCookie },
      data: { fromUsername: friend, toUsername: owner },
    })
    expect(sent.status()).toBe(200)
    const accepted = await request.post('/api/profile?action=friend-respond', {
      headers: { cookie: ownerCookie },
      data: { username: owner, fromUsername: friend, action: 'accept' },
    })
    expect(accepted.status()).toBe(200)

    expect((await history(friendCookie)).status()).toBe(200)
    const friendOverview = await request.get(
      `/api/profile?action=friends&username=${owner}&viewer=${friend}`,
    )
    expect(await friendOverview.json()).toMatchObject({
      gameHistoryVisibility: 'friends',
      canViewGames: true,
    })

    expect((await setVisibility('everyone')).status()).toBe(200)
    expect((await history()).status()).toBe(200)

    const invalid = await setVisibility('anyone')
    expect(invalid.status()).toBe(400)
    expect(await invalid.json()).toMatchObject({
      error: { code: 'INVALID_VISIBILITY' },
    })
  })

  test('a registered name with dots is a valid history owner', async ({
    request,
    page,
  }) => {
    const dotted = `dot.${suffix}`
    const registered = await request.post('/api/profile?action=register', {
      data: { username: dotted, password, confirmPassword: password },
    })
    expect(registered.status()).toBe(201)

    const history = await request.get(
      `/api/history?owner=${encodeURIComponent(dotted)}&ownerKind=account&limit=1`,
    )
    expect(history.status()).toBe(200)
    expect(await history.json()).toMatchObject({
      owner: { username: dotted.toLowerCase(), kind: 'account' },
    })

    await page.goto(`/profile/${encodeURIComponent(dotted)}`)
    await expect(page.getByTestId('profile-username-value')).toContainText(dotted)
    await page.getByTestId('profile-tab-games').click()
    await expect(page.getByTestId('game-history-panel')).toBeVisible()
    await expect(page.getByText('نام کاربری معتبر نیست.')).toHaveCount(0)
  })
})
