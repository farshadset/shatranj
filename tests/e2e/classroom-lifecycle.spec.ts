import { expect, test } from '@playwright/test'

import { requireDataApi } from './data-api-guard'

test.describe('classroom leave and close', () => {
  test.beforeAll(requireDataApi)

  test('a coach can leave without closing, and only the coach can close', async ({ request }) => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const create = await request.post('/api/classroom/rooms', {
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
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const create = await request.post('/api/classroom/rooms', {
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
