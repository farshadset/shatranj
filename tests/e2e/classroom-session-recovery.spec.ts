import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test'

import { requireDataApi } from './data-api-guard'

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3001'
const TEST_PASSWORD = 'test-pass-1'

async function registerAccount(username: string): Promise<string> {
  const response = await fetch(`${BASE}/api/profile/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({
      username,
      password: TEST_PASSWORD,
      confirmPassword: TEST_PASSWORD,
    }),
  })
  const body = await response.text()
  expect(response.status, body).toBe(201)
  const cookie = response.headers.get('set-cookie')?.split(';')[0] ?? ''
  expect(cookie).toContain('chilli-player=')
  return cookie
}

async function openClassroom(
  page: Page,
  cookie: string,
  roomId: string,
  token: string,
): Promise<void> {
  const separator = cookie.indexOf('=')
  const name = cookie.slice(0, separator)
  const value = cookie.slice(separator + 1)
  await page.context().addCookies([
    { name, value, url: BASE },
    { name: `chilli-classroom-${roomId}`, value: token, url: `${BASE}/api/classroom/rooms/${roomId}` },
  ])
  await page.addInitScript((id) => {
    window.localStorage.setItem(`chillichess.classroom.${id}.seat`, '1')
  }, roomId)
  await page.goto(`/classroom?room=${roomId}`)
}

async function seedClassroom(request: APIRequestContext, suffix: string) {
  const hostCookie = await registerAccount(`rch${suffix}`)
  const studentCookie = await registerAccount(`rcs${suffix}`)
  const create = await request.post('/api/classroom/rooms', {
    headers: { cookie: hostCookie },
    data: { title: 'کلاس تست بازیابی', name: 'مربی بازیابی', mode: 'online' },
  })
  expect(create.ok()).toBe(true)
  const created = (await create.json()) as {
    session: { room: { roomId: string } }
    token: string
  }
  const roomId = created.session.room.roomId
  const hostToken = created.token

  const join = await request.post(`/api/classroom/rooms/${roomId}/join`, {
    headers: { cookie: studentCookie },
    data: { name: 'دانش‌آموز بازیابی', clientId: `e2e-recover-${suffix}` },
  })
  expect(join.ok()).toBe(true)
  const joined = (await join.json()) as { token: string }
  return {
    roomId,
    hostCookie,
    hostToken,
    studentCookie,
    studentToken: joined.token,
  }
}

/**
 * Holds requests open without answering, like a proxy that went silent. The
 * page's own abort is what has to end the wait; nothing is ever fulfilled here,
 * so any update that appears in the UI came from polling.
 */
class HeldRequests {
  private routes: Route[] = []
  held = 0

  handle(route: Route) {
    this.held += 1
    this.routes.push(route)
  }

  abortAll() {
    for (const route of this.routes.splice(0)) {
      void route.abort().catch(() => undefined)
    }
  }
}

test.describe('classroom session recovery', () => {
  test.beforeAll(requireDataApi)

  test('a silent doorbell falls back to polling and still syncs the room', async ({
    request,
    page,
  }) => {
    const suffix = `${Date.now() % 100000}${Math.random().toString(36).slice(2, 5)}`
    const seeded = await seedClassroom(request, suffix)
    const { roomId, hostToken, studentCookie, studentToken } = seeded

    const doorbells = new HeldRequests()
    await page.route(`**/api/classroom/rooms/${roomId}/events`, (route) => doorbells.handle(route))

    try {
      await openClassroom(page, studentCookie, roomId, studentToken)
      await expect(page.getByRole('button', { name: 'خروج از کلاس' })).toBeVisible({
        timeout: 20_000,
      })

      const ownConnection = page.getByTestId('classroom-connection-self')
      await expect(ownConnection).toHaveAttribute('data-level', '4', { timeout: 20_000 })
      await expect.poll(() => doorbells.held).toBeGreaterThan(0)

      // The 20-second watchdog aborts the held doorbell and drops the link to
      // retrying, five seconds before the first fallback poll can refresh it.
      await expect(ownConnection).toHaveAttribute('data-level', '0', { timeout: 30_000 })

      await page.getByRole('button', { name: 'گفتگو' }).click()
      const text = `پیام بازیابی ${suffix}`
      const sent = await request.post(`/api/classroom/rooms/${roomId}/chat`, {
        headers: { 'x-classroom-token': hostToken },
        data: { text },
      })
      expect(sent.ok()).toBe(true)

      // Every doorbell is still unanswered, so this message can only have arrived
      // through the five-second heartbeat-and-snapshot polling fallback.
      await expect(page.getByText(text)).toBeVisible({ timeout: 15_000 })

      // After four fallback polls the loop probes the channel again, opening a
      // second doorbell — still held by this test, so the fallback stays in charge.
      await expect.poll(() => doorbells.held, { timeout: 30_000 }).toBeGreaterThan(1)
    } finally {
      doorbells.abortAll()
      await request
        .delete(`/api/classroom/rooms/${roomId}?mode=close`, {
          headers: { 'x-classroom-token': hostToken },
        })
        .catch(() => undefined)
    }
  })

  test('a room that stays unreachable reloads once and the guard stops a loop', async ({
    request,
    page,
  }) => {
    const suffix = `${Date.now() % 100000}${Math.random().toString(36).slice(2, 5)}`
    const seeded = await seedClassroom(request, suffix)
    const { roomId, hostToken, studentCookie, studentToken } = seeded

    const doorbells = new HeldRequests()
    let blockAll = false
    await page.route(`**/api/classroom/rooms/${roomId}**`, async (route) => {
      const { pathname } = new URL(route.request().url())
      if (blockAll) {
        await route.abort()
        return
      }
      if (pathname === `/api/classroom/rooms/${roomId}/events`) {
        doorbells.handle(route)
        return
      }
      await route.continue()
    })

    let documentLoads = 0
    page.on('request', (request) => {
      if (request.resourceType() === 'document') documentLoads += 1
    })

    await page.clock.install()
    try {
      await openClassroom(page, studentCookie, roomId, studentToken)
      await expect(page.getByRole('button', { name: 'خروج از کلاس' })).toBeVisible({
        timeout: 20_000,
      })
      await expect.poll(() => doorbells.held).toBeGreaterThan(0)
      const beforeOutage = documentLoads
      expect(beforeOutage).toBe(1)

      // Cut every room request. The held doorbell fails first, then each poll.
      blockAll = true
      doorbells.abortAll()

      const ownConnection = page.getByTestId('classroom-connection-self')
      await expect(ownConnection).toHaveAttribute('data-level', '0', { timeout: 5_000 })

      // 50 seconds of uninterrupted failure is the last resort: one guarded reload.
      const reloaded = page.waitForEvent('load', { timeout: 15_000 })
      for (let elapsed = 0; elapsed < 55; elapsed += 5) {
        await page.clock.fastForward(5_000)
        await page.waitForTimeout(80)
        if (documentLoads > beforeOutage) break
      }
      await reloaded
      expect(documentLoads).toBe(beforeOutage + 1)

      const guardKey = `chillichess.classroom.room-reload.${roomId}`
      const guard = await page.evaluate((key) => sessionStorage.getItem(key), guardKey)
      expect(guard, 'the guard timestamp should be stamped before reloading').toBeTruthy()

      const afterReload = documentLoads

      // The outage continues, but inside the 120-second guard the page must not
      // reload again; the fallback keeps polling until the network returns.
      for (let elapsed = 0; elapsed < 70; elapsed += 5) {
        await page.clock.fastForward(5_000)
        await page.waitForTimeout(80)
      }
      expect(documentLoads).toBe(afterReload)
    } finally {
      doorbells.abortAll()
      await request
        .delete(`/api/classroom/rooms/${roomId}?mode=close`, {
          headers: { 'x-classroom-token': hostToken },
        })
        .catch(() => undefined)
    }
  })
})
