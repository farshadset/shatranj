import {
  applyClassroomAction,
  getClassroomSession,
  heartbeatClassroom,
  leaveClassroom,
  readClassroomToken,
} from '@/lib/classroom/classroom-service'
import { classroomErrorResponse, normalizeClassroomRoomId } from '@/lib/classroom/http'
import { ChessApiError } from '@/lib/chess/api-error'
import { parseJson } from '@/lib/chess/http'
import type { ClassroomStateAction } from '@/lib/classroom/types'

export const dynamic = 'force-dynamic'

interface ClassroomRouteContext {
  params: { roomId: string }
}

export async function GET(request: Request, { params }: ClassroomRouteContext): Promise<Response> {
  try {
    const roomId = normalizeClassroomRoomId(params.roomId)
    const token = readClassroomToken(request)
    const url = new URL(request.url)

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

    const session = await getClassroomSession(roomId, token, since)
    return Response.json(session, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}

export async function POST(request: Request, { params }: ClassroomRouteContext): Promise<Response> {
  try {
    const roomId = normalizeClassroomRoomId(params.roomId)
    const token = readClassroomToken(request)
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

export async function DELETE(request: Request, { params }: ClassroomRouteContext): Promise<Response> {
  try {
    const roomId = normalizeClassroomRoomId(params.roomId)
    const token = readClassroomToken(request)
    const rawMode = new URL(request.url).searchParams.get('mode')
    if (rawMode !== null && rawMode !== 'leave' && rawMode !== 'close') {
      throw new ChessApiError(400, 'CLASSROOM_BAD_MODE', 'حالت خروج نامعتبر است.')
    }
    await leaveClassroom(roomId, token, rawMode ?? undefined)
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
