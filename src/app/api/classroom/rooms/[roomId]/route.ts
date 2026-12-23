import {
  applyClassroomAction,
  getClassroomSession,
  heartbeatClassroom,
  leaveClassroom,
  peekClassroom,
  readClassroomToken,
} from '@/lib/classroom/classroom-service'
import { classroomErrorResponse, normalizeClassroomRoomId } from '@/lib/classroom/http'
import { clearClassroomTokenCookie } from '@/lib/classroom/cookie'
import { requireClassroomAccount } from '@/lib/classroom/auth'
import { ChessApiError } from '@/lib/chess/api-error'
import { parseJson } from '@/lib/chess/http'
import { apiRateLimitResponse, consumeApiRateLimit } from '@/lib/security/api-rate-limit'
import type { ClassroomStateAction } from '@/lib/classroom/types'

export const dynamic = 'force-dynamic'

interface ClassroomRouteContext {
  params: Promise<{ roomId: string }>
}

export async function GET(request: Request, props: ClassroomRouteContext): Promise<Response> {
  const params = await props.params;
  try {
    const roomId = normalizeClassroomRoomId(params.roomId)
    const token = readClassroomToken(request, roomId)
    const url = new URL(request.url)

    if (url.searchParams.get('peek') === '1') {
      const viewer = await requireClassroomAccount(request)
      const summary = await peekClassroom(roomId, token, viewer.username)
      return Response.json(summary, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
    }

    if (url.searchParams.get('heartbeat') === '1') {
      await heartbeatClassroom(roomId, token)
      return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
    }

    const sinceRaw = url.searchParams.get('since')
    let since: number | undefined
    if (sinceRaw !== null) {
      since = Number(sinceRaw)
      if (!Number.isFinite(since) || since < 0) {
        throw new ChessApiError(400, 'CLASSROOM_BAD_SINCE', 'شناسه پیام نامعتبر است.')
      }
    }

    const beforeRaw = url.searchParams.get('before')
    let before: number | undefined
    if (beforeRaw !== null) {
      before = Number(beforeRaw)
      if (!Number.isFinite(before) || before <= 0) {
        throw new ChessApiError(400, 'CLASSROOM_BAD_BEFORE', 'شناسه پیام نامعتبر است.')
      }
      if (since !== undefined) {
        throw new ChessApiError(400, 'CLASSROOM_BAD_RANGE', 'فقط یکی از since یا before مجاز است.')
      }
    }

    const session = await getClassroomSession(roomId, token, since, before)
    return Response.json(session, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}

export async function POST(request: Request, props: ClassroomRouteContext): Promise<Response> {
  const params = await props.params;
  try {
    const roomId = normalizeClassroomRoomId(params.roomId)
    const token = readClassroomToken(request, roomId)
    const limited = consumeApiRateLimit({
      scope: 'classroom-action',
      request,
      identity: token ? `classroom-token:${token}` : null,
    })
    if (!limited.allowed) return apiRateLimitResponse(limited)

    const body = await parseJson<{ action?: ClassroomStateAction }>(request)
    if (!body.action || typeof body.action.type !== 'string') {
      throw new ChessApiError(400, 'CLASSROOM_ACTION_MISSING', 'عملیات مشخص نشده است.')
    }
    const session = await applyClassroomAction(roomId, token, body.action)
    return Response.json(session, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}

export async function DELETE(request: Request, props: ClassroomRouteContext): Promise<Response> {
  const params = await props.params;
  try {
    const roomId = normalizeClassroomRoomId(params.roomId)
    const token = readClassroomToken(request, roomId)
    const limited = consumeApiRateLimit({
      scope: 'classroom-action',
      request,
      identity: token ? `classroom-token:${token}` : null,
    })
    if (!limited.allowed) return apiRateLimitResponse(limited)

    const rawMode = new URL(request.url).searchParams.get('mode')
    if (rawMode !== null && rawMode !== 'leave' && rawMode !== 'close') {
      throw new ChessApiError(400, 'CLASSROOM_BAD_MODE', 'حالت خروج نامعتبر است.')
    }
    await leaveClassroom(roomId, token, rawMode ?? undefined)
    return Response.json(
      { ok: true },
      {
        headers: {
          'Cache-Control': 'no-store, max-age=0',
          'Set-Cookie': clearClassroomTokenCookie(roomId),
        },
      },
    )
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
