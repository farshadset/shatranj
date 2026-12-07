import { expect, test } from '@playwright/test'

import { requireDataApi } from './data-api-guard'

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3001'
const PASSWORD = 'test-pass-1'

async function registerAccount(username: string): Promise<string> {
  const response = await fetch(`${BASE}/api/profile/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({
      username,
      password: PASSWORD,
      confirmPassword: PASSWORD,
    }),
  })
  const body = await response.text()
  expect(response.status, body).toBe(201)
  const cookie = response.headers.get('set-cookie')?.split(';')[0] ?? ''
  expect(cookie).toContain('chilli-player=')
  return cookie
}

test.describe('classroom sign-in gate', () => {
  test.beforeAll(requireDataApi)

  test('a guest is sent to login and returns to the classroom afterwards', async ({
    browser,
  }) => {
    const username = `gate${Date.now() % 100000}${Math.random().toString(36).slice(2, 4)}`
    await registerAccount(username)

    const context = await browser.newContext({ baseURL: BASE })
    const page = await context.newPage()
    try {
      await page.goto('/classroom')
      await expect(page).toHaveURL(/\/login\?next=%2Fclassroom$/)

      await page.getByTestId('profile-name-input').fill(username)
      await page.getByTestId('profile-password-input').fill(PASSWORD)
      await page.getByTestId('profile-login-btn').click()

      await expect(page).toHaveURL(/\/classroom$/)
      await expect(page.getByRole('heading', { name: 'کلاس درس' })).toBeVisible()
    } finally {
      await context.close()
    }
  })

  test('a free classroom fills at eight people and bounds input', async ({ request }) => {
    const username = `lim${Date.now() % 100000}${Math.random().toString(36).slice(2, 4)}`
    const cookie = await registerAccount(username)

    const create = await request.post('/api/classroom/rooms', {
      headers: { cookie },
      data: { name: 'مربی سقف', title: 'کلاس سقف', mode: 'online' },
    })
    expect(create.ok()).toBe(true)
    const created = (await create.json()) as {
      session: { room: { roomId: string } }
      token: string
    }
    const roomId = created.session.room.roomId
    const join = (name: string, clientId?: string) =>
      request.post(`/api/classroom/rooms/${roomId}/join`, {
        headers: { cookie },
        data: { name, ...(clientId ? { clientId } : {}) },
      })

    try {
      const joined = await join('د'.repeat(200))
      expect(joined.ok()).toBe(true)
      const session = (await joined.json()) as { session: { me: { name: string } } }
      expect(session.session.me.name.length).toBeLessThanOrEqual(40)

      const badClient = await join('دانش‌آموز', 'x,id.gt.0')
      expect(badClient.status()).toBe(400)
      expect(await badClient.json()).toMatchObject({
        error: { code: 'CLASSROOM_BAD_CLIENT_ID' },
      })

      // The host and the long-name join are two seats; six more fill the free cap.
      for (let index = 0; index < 6; index += 1) {
        expect((await join(`دانش‌آموز ${index}`)).ok()).toBe(true)
      }
      const overflow = await join('دانش‌آموز اضافه')
      expect(overflow.status()).toBe(403)
      expect(await overflow.json()).toMatchObject({
        error: { code: 'CLASSROOM_FULL' },
      })
    } finally {
      await request
        .delete(`/api/classroom/rooms/${roomId}?mode=close`, {
          headers: { 'x-classroom-token': created.token },
        })
        .catch(() => undefined)
    }
  })
})
