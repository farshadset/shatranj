import { expect, test } from '@playwright/test'

import { requireDataApi } from './data-api-guard'

const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3001'
const TEST_PASSWORD = 'test-pass-1'

/** A signed-in cookie: the classroom now refuses guests on create and join. */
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

test.describe('classroom leave and close', () => {
  test.beforeAll(requireDataApi)

  test('a coach can leave without closing, and only the coach can close', async ({ request }) => {
    const suffix = `${Date.now() % 100000}${Math.random().toString(36).slice(2, 5)}`
    const hostCookie = await registerAccount(`cls${suffix}h`)
    const studentCookie = await registerAccount(`cls${suffix}s`)

    const guestCreate = await request.post('/api/classroom/rooms', {
      data: { name: 'مهمان' },
    })
    expect(guestCreate.status()).toBe(401)

    const create = await request.post('/api/classroom/rooms', {
      headers: { cookie: hostCookie },
      data: {
        title: 'کلاس تست چرخه',
        name: 'مربی تست',
        mode: 'online',
        clientId: `e2e-host-${suffix}`,
      },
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
      data: { name: 'دانش‌آموز تست', clientId: `e2e-student-${suffix}` },
    })
    expect(join.ok()).toBe(true)
    const joined = (await join.json()) as { token: string }
    const studentToken = joined.token

    try {
      const studentClose = await request.delete(
        `/api/classroom/rooms/${roomId}?mode=close`,
        { headers: { 'x-classroom-token': studentToken } },
      )
      expect(studentClose.status()).toBe(403)
      expect(((await studentClose.json()) as { error: { code: string } }).error.code).toBe(
        'CLASSROOM_NOT_HOST',
      )

      const hostLeave = await request.delete(`/api/classroom/rooms/${roomId}?mode=leave`, {
        headers: { 'x-classroom-token': hostToken },
      })
      expect(hostLeave.ok()).toBe(true)

      const afterLeave = await request.get(`/api/classroom/rooms/${roomId}`, {
        headers: { 'x-classroom-token': studentToken },
      })
      expect(afterLeave.ok()).toBe(true)
      const session = (await afterLeave.json()) as {
        participants: { role: string; online: boolean }[]
      }
      expect(session.participants.find((entry) => entry.role === 'host')?.online).toBe(false)

      const hostClose = await request.delete(`/api/classroom/rooms/${roomId}?mode=close`, {
        headers: { 'x-classroom-token': hostToken },
      })
      expect(hostClose.ok()).toBe(true)

      const afterClose = await request.get(`/api/classroom/rooms/${roomId}`, {
        headers: { 'x-classroom-token': studentToken },
      })
      expect(afterClose.status()).toBe(404)
      expect(((await afterClose.json()) as { error: { code: string } }).error.code).toBe(
        'CLASSROOM_NOT_FOUND',
      )
    } finally {
      await request
        .delete(`/api/classroom/rooms/${roomId}?mode=close`, {
          headers: { 'x-classroom-token': hostToken },
        })
        .catch(() => undefined)
    }
  })
})

test.describe('classroom channel moderation', () => {
  test.beforeAll(requireDataApi)

  test('the coach blocks chat, mic and camera independently', async ({ request }) => {
    const suffix = `${Date.now() % 100000}${Math.random().toString(36).slice(2, 5)}`
    const hostCookie = await registerAccount(`mod${suffix}h`)
    const studentCookie = await registerAccount(`mod${suffix}s`)
    const create = await request.post('/api/classroom/rooms', {
      headers: { cookie: hostCookie },
      data: {
        title: 'کلاس تست دسترسی‌ها',
        name: 'مربی تست',
        mode: 'online',
        clientId: `e2e-host-${suffix}`,
      },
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
      data: { name: 'دانش‌آموز تست', clientId: `e2e-student-${suffix}` },
    })
    expect(join.ok()).toBe(true)
    const joined = (await join.json()) as {
      session: { me: { id: string } }
      token: string
    }
    const studentToken = joined.token
    const studentId = joined.session.me.id

    type ParticipantState = {
      chatMuted: boolean
      micMuted: boolean
      cameraMuted: boolean
    }
    const participant = (session: { participants: (ParticipantState & { id: string })[] }) => {
      const found = session.participants.find((entry) => entry.id === studentId)
      expect(found).toBeDefined()
      return found as ParticipantState
    }

    try {
      const blockChat = await request.post(`/api/classroom/rooms/${roomId}`, {
        headers: { 'x-classroom-token': hostToken },
        data: {
          action: { type: 'moderate', participantId: studentId, chatMuted: true },
        },
      })
      expect(blockChat.ok()).toBe(true)
      expect(participant(await blockChat.json())).toMatchObject({
        chatMuted: true,
        micMuted: false,
        cameraMuted: false,
      })

      const blockedChat = await request.post(`/api/classroom/rooms/${roomId}/chat`, {
        headers: { 'x-classroom-token': studentToken },
        data: { text: 'سلام' },
      })
      expect(blockedChat.status()).toBe(403)
      expect(((await blockedChat.json()) as { error: { code: string } }).error.code).toBe(
        'CLASSROOM_CHAT_MUTED',
      )

      const blockMedia = await request.post(`/api/classroom/rooms/${roomId}`, {
        headers: { 'x-classroom-token': hostToken },
        data: {
          action: {
            type: 'moderate',
            participantId: studentId,
            micMuted: true,
            cameraMuted: true,
          },
        },
      })
      expect(blockMedia.ok()).toBe(true)
      expect(participant(await blockMedia.json())).toMatchObject({
        chatMuted: true,
        micMuted: true,
        cameraMuted: true,
      })

      const unblockChat = await request.post(`/api/classroom/rooms/${roomId}`, {
        headers: { 'x-classroom-token': hostToken },
        data: {
          action: { type: 'moderate', participantId: studentId, chatMuted: false },
        },
      })
      expect(unblockChat.ok()).toBe(true)
      expect(participant(await unblockChat.json())).toMatchObject({
        chatMuted: false,
        micMuted: true,
        cameraMuted: true,
      })

      const allowedChat = await request.post(`/api/classroom/rooms/${roomId}/chat`, {
        headers: { 'x-classroom-token': studentToken },
        data: { text: 'سلام دوباره' },
      })
      expect(allowedChat.ok()).toBe(true)
    } finally {
      await request
        .delete(`/api/classroom/rooms/${roomId}?mode=close`, {
          headers: { 'x-classroom-token': hostToken },
        })
        .catch(() => undefined)
    }
  })
})

test.describe('classroom bans', () => {
  test.beforeAll(requireDataApi)

  test('a kick follows the account even when the browser id changes', async ({ request }) => {
    const suffix = `${Date.now() % 100000}${Math.random().toString(36).slice(2, 5)}`
    const hostCookie = await registerAccount(`bnh${suffix}`)
    const studentCookie = await registerAccount(`bns${suffix}`)

    const create = await request.post('/api/classroom/rooms', {
      headers: { cookie: hostCookie },
      data: { title: 'کلاس تست بن', name: 'مربی بن', mode: 'online' },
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
      data: { name: 'دانش‌آموز بن', clientId: 'ban-before-clear' },
    })
    expect(join.ok()).toBe(true)
    const joined = (await join.json()) as {
      session: { me: { id: string } }
      token: string
    }

    try {
      const kick = await request.post(`/api/classroom/rooms/${roomId}`, {
        headers: { 'x-classroom-token': hostToken },
        data: {
          action: {
            type: 'kick',
            participantId: joined.session.me.id,
            durationMs: null,
          },
        },
      })
      expect(kick.ok()).toBe(true)

      // The kicked tab still holds its token. Its next snapshot must say why the
      // seat is gone, not pretend the token was never valid.
      const kickedSnapshot = await request.get(`/api/classroom/rooms/${roomId}`, {
        headers: { 'x-classroom-token': joined.token },
      })
      expect(kickedSnapshot.status()).toBe(403)
      expect(await kickedSnapshot.json()).toMatchObject({
        error: { code: 'CLASSROOM_BANNED' },
      })

      const rejoin = await request.post(`/api/classroom/rooms/${roomId}/join`, {
        headers: { cookie: studentCookie },
        data: { name: 'دانش‌آموز بن', clientId: 'ban-after-clear' },
      })
      expect(rejoin.status()).toBe(403)
      expect(await rejoin.json()).toMatchObject({
        error: { code: 'CLASSROOM_BANNED' },
      })
    } finally {
      await request
        .delete(`/api/classroom/rooms/${roomId}?mode=close`, {
          headers: { 'x-classroom-token': hostToken },
        })
        .catch(() => undefined)
    }
  })
})

/** Opens the classroom as a signed-in participant with a stored room token. */
async function openClassroom(
  page: import('@playwright/test').Page,
  cookie: string,
  roomId: string,
  token: string,
): Promise<void> {
  const separator = cookie.indexOf('=')
  const name = cookie.slice(0, separator)
  const value = cookie.slice(separator + 1)
  await page.context().addCookies([{ name, value, url: BASE }])
  await page.addInitScript(
    ([id, roomToken]) => {
      window.localStorage.setItem(`chillichess.classroom.${id}.token`, roomToken)
    },
    [roomId, token],
  )
  await page.goto(`/classroom?room=${roomId}`)
}

test.describe('classroom exit notices', () => {
  test.beforeAll(requireDataApi)

  test('a coach can re-enter or close an open class from the lobby', async ({ request, page }) => {
    const suffix = `${Date.now() % 100000}${Math.random().toString(36).slice(2, 5)}`
    const hostCookie = await registerAccount(`lby${suffix}`)
    const otherCookie = await registerAccount(`lbo${suffix}`)

    const create = await request.post('/api/classroom/rooms', {
      headers: { cookie: hostCookie },
      data: { title: 'کلاس تست لابی', name: 'مربی لابی', mode: 'online' },
    })
    expect(create.ok()).toBe(true)
    const created = (await create.json()) as {
      session: { room: { roomId: string } }
      token: string
    }
    const roomId = created.session.room.roomId

    try {
      await openClassroom(page, hostCookie, roomId, created.token)
      await expect(page.getByRole('button', { name: 'خروج از کلاس' })).toBeVisible({
        timeout: 20_000,
      })

      await page.getByRole('button', { name: 'خروج از کلاس' }).click()
      const leaveDialog = page.getByRole('dialog')
      await expect(leaveDialog).toBeVisible()
      await leaveDialog.getByRole('button', { name: 'خروج از کلاس' }).click()
      await leaveDialog.getByRole('button', { name: 'بله، خارج می‌شوم' }).click()

      await expect(page.getByRole('heading', { name: 'کلاس باز شما' })).toBeVisible({
        timeout: 20_000,
      })

      const otherAccountPeek = await request.get(`/api/classroom/rooms/${roomId}?peek=1`, {
        headers: { cookie: otherCookie, 'x-classroom-token': created.token },
      })
      expect(otherAccountPeek.ok()).toBe(true)
      expect(((await otherAccountPeek.json()) as { myRole: string }).myRole).toBe('student')

      await page.getByRole('button', { name: 'ورود به کلاس' }).first().click()
      await expect(page.getByRole('button', { name: 'خروج از کلاس' })).toBeVisible({
        timeout: 20_000,
      })

      await page.goto('/classroom')
      await expect(page.getByRole('heading', { name: 'کلاس باز شما' })).toBeVisible({
        timeout: 20_000,
      })
      await page.getByRole('button', { name: 'بستن کلاس' }).click()
      const closeDialog = page.getByRole('dialog')
      await expect(closeDialog).toBeVisible()
      await closeDialog.getByRole('button', { name: 'بله، کلاس بسته شود' }).click()

      await expect(page.getByText('کلاس بسته شد.')).toBeVisible({ timeout: 20_000 })
      await expect(page.getByRole('heading', { name: 'کلاس باز شما' })).toHaveCount(0)

      const peek = await request.get(`/api/classroom/rooms/${roomId}?peek=1`, {
        headers: { cookie: hostCookie, 'x-classroom-token': created.token },
      })
      expect(peek.status()).toBe(404)
    } finally {
      await request
        .delete(`/api/classroom/rooms/${roomId}?mode=close`, {
          headers: { 'x-classroom-token': created.token },
        })
        .catch(() => undefined)
    }
  })

  test('a closed room explains the closure on the entry card', async ({ request, page }) => {
    const suffix = `${Date.now() % 100000}${Math.random().toString(36).slice(2, 5)}`
    const hostCookie = await registerAccount(`cln${suffix}`)

    const create = await request.post('/api/classroom/rooms', {
      headers: { cookie: hostCookie },
      data: { title: 'کلاس تست بسته', name: 'مربی بسته', mode: 'online' },
    })
    expect(create.ok()).toBe(true)
    const created = (await create.json()) as {
      session: { room: { roomId: string } }
      token: string
    }
    const roomId = created.session.room.roomId

    try {
      await openClassroom(page, hostCookie, roomId, created.token)
      await expect(page.getByRole('button', { name: 'خروج از کلاس' })).toBeVisible({
        timeout: 20_000,
      })

      const close = await request.delete(`/api/classroom/rooms/${roomId}?mode=close`, {
        headers: { 'x-classroom-token': created.token },
      })
      expect(close.ok()).toBe(true)

      await expect(
        page.getByText('این کلاس بسته شده است. برای ساخت کلاس تازه یا پیوستن به کلاس دیگر، شناسه را وارد کنید.'),
      ).toBeVisible({ timeout: 20_000 })
      await expect(page.getByRole('heading', { name: 'ورود به کلاس' })).toBeVisible()
    } finally {
      await request
        .delete(`/api/classroom/rooms/${roomId}?mode=close`, {
          headers: { 'x-classroom-token': created.token },
        })
        .catch(() => undefined)
    }
  })

  test('a kicked student sees the ban reason without rejoining', async ({ request, page }) => {
    const suffix = `${Date.now() % 100000}${Math.random().toString(36).slice(2, 5)}`
    const hostCookie = await registerAccount(`bnh${suffix}`)
    const studentCookie = await registerAccount(`bnr${suffix}`)

    const create = await request.post('/api/classroom/rooms', {
      headers: { cookie: hostCookie },
      data: { title: 'کلاس تست اخراج', name: 'مربی اخراج', mode: 'online' },
    })
    expect(create.ok()).toBe(true)
    const created = (await create.json()) as {
      session: { room: { roomId: string } }
      token: string
    }
    const roomId = created.session.room.roomId

    const join = await request.post(`/api/classroom/rooms/${roomId}/join`, {
      headers: { cookie: studentCookie },
      data: { name: 'دانش‌آموز اخراجی', clientId: `e2e-kicked-${suffix}` },
    })
    expect(join.ok()).toBe(true)
    const joined = (await join.json()) as {
      session: { me: { id: string } }
      token: string
    }

    try {
      await openClassroom(page, studentCookie, roomId, joined.token)
      await expect(page.getByRole('button', { name: 'خروج از کلاس' })).toBeVisible({
        timeout: 20_000,
      })

      const kick = await request.post(`/api/classroom/rooms/${roomId}`, {
        headers: { 'x-classroom-token': created.token },
        data: {
          action: {
            type: 'kick',
            participantId: joined.session.me.id,
            durationMs: null,
          },
        },
      })
      expect(kick.ok()).toBe(true)

      await expect(page.getByText('شما از این کلاس اخراج شده‌اید.')).toBeVisible({
        timeout: 20_000,
      })
      await expect(page.getByRole('heading', { name: 'ورود به کلاس' })).toBeVisible()
    } finally {
      await request
        .delete(`/api/classroom/rooms/${roomId}?mode=close`, {
          headers: { 'x-classroom-token': created.token },
        })
        .catch(() => undefined)
    }
  })
})

test.describe('classroom match fairness', () => {
  test.beforeAll(requireDataApi)

  test('the engine stays off only when the coach is playing', async ({ request, page }) => {
    const suffix = `${Date.now() % 100000}${Math.random().toString(36).slice(2, 5)}`
    const hostCookie = await registerAccount(`mfh${suffix}`)
    const whiteCookie = await registerAccount(`mfw${suffix}`)
    const blackCookie = await registerAccount(`mfb${suffix}`)

    const create = await request.post('/api/classroom/rooms', {
      headers: { cookie: hostCookie },
      data: { title: 'کلاس تست انصاف', name: 'مربی انصاف', mode: 'online' },
    })
    expect(create.ok()).toBe(true)
    const created = (await create.json()) as {
      session: { room: { roomId: string }; me: { id: string } }
      token: string
    }
    const roomId = created.session.room.roomId

    const join = async (cookie: string, name: string) => {
      const response = await request.post(`/api/classroom/rooms/${roomId}/join`, {
        headers: { cookie },
        data: { name },
      })
      expect(response.ok()).toBe(true)
      return (await response.json()) as {
        session: { me: { id: string } }
        token: string
      }
    }
    const white = await join(whiteCookie, 'بازیکن سفید')
    const black = await join(blackCookie, 'بازیکن سیاه')

    const post = (data: unknown) =>
      request.post(`/api/classroom/rooms/${roomId}`, {
        headers: { 'x-classroom-token': created.token },
        data,
      })

    type StateResponse = {
      room: {
        state: {
          fen: string
          onlyCoach: boolean
          shareAnalysis: boolean
          analysis: unknown
        }
      }
    }

    try {
      const spectatorMatch = await post({
        action: {
          type: 'startMatch',
          whiteId: white.session.me.id,
          blackId: black.session.me.id,
          timeControlMs: 300_000,
          incrementMs: 0,
        },
      })
      expect(spectatorMatch.ok()).toBe(true)
      const spectatorState = ((await spectatorMatch.json()) as StateResponse).room.state
      expect(spectatorState.onlyCoach).toBe(true)

      const share = await post({ action: { type: 'set', shareAnalysis: true } })
      expect(share.ok()).toBe(true)
      const analysis = await post({
        action: {
          type: 'analysis',
          analysis: {
            fen: spectatorState.fen,
            cp: 18,
            bestFrom: 'e2',
            bestTo: 'e4',
          },
        },
      })
      expect(analysis.ok()).toBe(true)
      expect(((await analysis.json()) as StateResponse).room.state.analysis).not.toBeNull()

      const end = await post({ action: { type: 'endMatch' } })
      expect(end.ok()).toBe(true)
      const coachMatch = await post({
        action: {
          type: 'startMatch',
          whiteId: created.session.me.id,
          blackId: white.session.me.id,
          timeControlMs: 300_000,
          incrementMs: 0,
        },
      })
      expect(coachMatch.ok()).toBe(true)
      const coachState = ((await coachMatch.json()) as StateResponse).room.state
      expect(coachState.onlyCoach).toBe(false)
      expect(coachState.shareAnalysis).toBe(false)
      expect(coachState.analysis).toBeNull()

      const studentView = await request.get(`/api/classroom/rooms/${roomId}`, {
        headers: { 'x-classroom-token': white.token },
      })
      expect(studentView.ok()).toBe(true)
      const studentState = ((await studentView.json()) as StateResponse).room.state
      expect(studentState.shareAnalysis).toBe(false)
      expect(studentState.analysis).toBeNull()

      const lockedToggle = await post({ action: { type: 'set', onlyCoach: true } })
      expect(lockedToggle.status()).toBe(409)
      expect(((await lockedToggle.json()) as { error: { code: string } }).error.code).toBe(
        'CLASSROOM_ANALYSIS_LOCKED',
      )

      const lockedAnalysis = await post({
        action: {
          type: 'analysis',
          analysis: {
            fen: coachState.fen,
            cp: 18,
            bestFrom: 'e2',
            bestTo: 'e4',
          },
        },
      })
      expect(lockedAnalysis.status()).toBe(409)

      await openClassroom(page, hostCookie, roomId, created.token)
      await expect(page.getByText('تحلیل خاموش')).toBeVisible({ timeout: 20_000 })
      await page.getByRole('button', { name: 'ابزار مربی' }).click()
      await expect(
        page.getByText('شما در این مسابقه بازی می‌کنید؛ ارزیابی و فلش موتور تا پایان مسابقه خاموش'),
      ).toBeVisible()
      await expect(page.getByRole('button', { name: /ارزیابی مربی/ })).toBeDisabled()
    } finally {
      await request
        .delete(`/api/classroom/rooms/${roomId}?mode=close`, {
          headers: { 'x-classroom-token': created.token },
        })
        .catch(() => undefined)
    }
  })
})

test.describe('classroom mobile layout', () => {
  test.beforeAll(requireDataApi)

  test('the room and the lobby stay inside a phone viewport', async ({ request, page }) => {
    const suffix = `${Date.now() % 100000}${Math.random().toString(36).slice(2, 5)}`
    const hostCookie = await registerAccount(`mbl${suffix}`)

    const create = await request.post('/api/classroom/rooms', {
      headers: { cookie: hostCookie },
      data: { title: 'کلاس تست موبایل', name: 'مربی موبایل', mode: 'online' },
    })
    expect(create.ok()).toBe(true)
    const created = (await create.json()) as {
      session: { room: { roomId: string } }
      token: string
    }
    const roomId = created.session.room.roomId

    try {
      await page.setViewportSize({ width: 390, height: 844 })
      await openClassroom(page, hostCookie, roomId, created.token)
      await expect(page.getByRole('button', { name: 'خروج از کلاس' })).toBeVisible({
        timeout: 20_000,
      })
      const roomOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(roomOverflow).toBeLessThanOrEqual(1)

      await page.goto('/classroom')
      await expect(page.getByRole('heading', { name: 'کلاس باز شما' })).toBeVisible({
        timeout: 20_000,
      })
      await expect(page.getByRole('button', { name: 'ورود به کلاس' }).first()).toBeVisible()
      await expect(page.getByRole('button', { name: 'بستن کلاس' })).toBeVisible()
      const lobbyOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(lobbyOverflow).toBeLessThanOrEqual(1)
    } finally {
      await request
        .delete(`/api/classroom/rooms/${roomId}?mode=close`, {
          headers: { 'x-classroom-token': created.token },
        })
        .catch(() => undefined)
    }
  })
})
