import { expect, test, type Browser } from '@playwright/test'
import { envValue } from './helpers/admin'

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3001'
const username = `guard${Date.now() % 100000}`
const password = 'test-pass-1'
const adminPassword = envValue('ADMIN_PASSWORD')
let cookie = ''

async function register(browser: Browser, name: string): Promise<string> {
  const context = await browser.newContext({ baseURL: BASE })
  const page = await context.newPage()
  try {
    await page.goto('/?tab=profile', { waitUntil: 'domcontentloaded' })
    await page.getByTestId('profile-mode-register').click()
    await page.getByTestId('profile-name-input').fill(name)
    await page.getByTestId('profile-password-input').fill(password)
    await page.getByTestId('profile-confirm-password-input').fill(password)
    await page.getByTestId('profile-register-btn').click()
    await expect(page.getByTestId('profile-username-value')).toContainText(name)
    const session = (await context.cookies(BASE)).find(
      (item) => item.name === 'chilli-player',
    )
    expect(session?.value).toBeTruthy()
    return `chilli-player=${session!.value}`
  } finally {
    await context.close()
  }
}

test.beforeAll(async ({ browser }) => {
  cookie = await register(browser, username)
})

test('profile writes refuse requests that do not own the named account', async ({ request }) => {
  const noSession = await request.post('/api/profile?action=friend-request', {
    data: { fromUsername: username, toUsername: 'someone' },
  })
  expect(noSession.status()).toBe(401)
  expect(await noSession.json()).toMatchObject({ error: { code: 'NO_SESSION' } })

  const missingPassword = await request.post('/api/profile?action=change-password', {
    data: { username, currentPassword: 'wrong', newPassword: 'new-pass-1', confirmNewPassword: 'new-pass-1' },
  })
  expect(missingPassword.status()).toBe(401)
  expect(await missingPassword.json()).toMatchObject({ error: { code: 'NO_SESSION' } })

  const mismatch = await request.post('/api/profile?action=friend-request', {
    headers: { cookie },
    data: { fromUsername: 'someone-else', toUsername: username },
  })
  expect(mismatch.status()).toBe(403)
  expect(await mismatch.json()).toMatchObject({ error: { code: 'SESSION_MISMATCH' } })

  const notifications = await request.get(
    `/api/profile?action=notifications&username=someone-else`,
    { headers: { cookie } },
  )
  expect(notifications.status()).toBe(403)
  expect(await notifications.json()).toMatchObject({ error: { code: 'SESSION_MISMATCH' } })
})

test('wrong current passwords are limited per account and IP', async ({ request }) => {
  const headers = {
    cookie,
    'x-real-ip': `198.51.100.${Math.floor(Math.random() * 200) + 10}`,
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await request.post('/api/profile?action=change-password', {
      headers,
      data: {
        username,
        currentPassword: 'wrong-password',
        newPassword: 'new-pass-1',
        confirmNewPassword: 'new-pass-1',
      },
    })
    expect(response.status()).toBe(401)
    expect(await response.json()).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } })
  }

  const blocked = await request.post('/api/profile?action=change-password', {
    headers,
    data: {
      username,
      currentPassword: 'wrong-password',
      newPassword: 'new-pass-1',
      confirmNewPassword: 'new-pass-1',
    },
  })
  expect(blocked.status()).toBe(429)
  expect(await blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
  expect(Number(blocked.headers()['retry-after'])).toBeGreaterThan(0)
})

test('admin sign-in is limited per IP', async ({ request }) => {
  test.skip(!adminPassword, 'ADMIN_PASSWORD is not configured')
  const headers = {
    'x-real-ip': `203.0.113.${Math.floor(Math.random() * 200) + 10}`,
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await request.post('/api/admin/session', {
      headers,
      data: { password: 'not-the-admin-password' },
    })
    expect(response.status()).toBe(401)
  }

  const blocked = await request.post('/api/admin/session', {
    headers,
    data: { password: 'not-the-admin-password' },
  })
  expect(blocked.status()).toBe(429)
  expect(await blocked.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })
})

test('renaming an account refreshes the session cookie', async ({ request }) => {
  const nextName = `guardnew${Date.now() % 100000}`
  const renamed = await request.post('/api/profile?action=update-username', {
    headers: { cookie },
    data: { currentUsername: username, newUsername: nextName },
  })
  expect(renamed.status()).toBe(200)

  const setCookie = renamed.headers()['set-cookie'] ?? ''
  expect(setCookie).toContain('chilli-player=')
  const freshCookie = setCookie.split(';')[0]

  const stale = await request.post('/api/profile?action=update-presence', {
    headers: { cookie },
    data: { username: nextName, visibility: 'everyone' },
  })
  expect(stale.status()).toBe(403)
  expect(await stale.json()).toMatchObject({ error: { code: 'SESSION_MISMATCH' } })

  const fresh = await request.post('/api/profile?action=update-presence', {
    headers: { cookie: freshCookie },
    data: { username: nextName, visibility: 'everyone' },
  })
  expect(fresh.status()).toBe(200)
})
