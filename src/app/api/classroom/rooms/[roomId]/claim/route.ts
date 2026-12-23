import { classroomTokenCookie } from '@/lib/classroom/cookie'
import { holdClassroomParticipant } from '@/lib/classroom/classroom-service'
import { classroomErrorResponse, normalizeClassroomRoomId } from '@/lib/classroom/http'
import { ChessApiError } from '@/lib/chess/api-error'

export const dynamic = 'force-dynamic'

/**
 * Moves a seat token left in localStorage by an older build into the HttpOnly
 * classroom cookie. One-time migration; the browser drops the old value after this
 * succeeds.
 */
export async function POST(
  request: Request,
  props: { params: Promise<{ roomId: string }> },
): Promise<Response> {
  try {
    const params = await props.params
    const roomId = normalizeClassroomRoomId(params.roomId)
    const token = (request.headers.get('x-classroom-token') ?? '').trim()
    if (!token) {
      throw new ChessApiError(400, 'CLASSROOM_TOKEN_MISSING', 'نشست کلاس پیدا نشد.')
    }
    await holdClassroomParticipant(roomId, token)
    return Response.json(
      { ok: true },
      {
        headers: {
          'Cache-Control': 'no-store, max-age=0',
          'Set-Cookie': classroomTokenCookie(roomId, token),
        },
      },
    )
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
