import { postClassroomChat, readClassroomToken } from '@/lib/classroom/classroom-service'
import { classroomErrorResponse, normalizeClassroomRoomId } from '@/lib/classroom/http'
import { ChessApiError, parseJson } from '@/lib/chess/http'
import { apiRateLimitResponse, consumeApiRateLimit } from '@/lib/security/api-rate-limit'

interface ChatBody {
  text?: string
}

export async function POST(request: Request, props: { params: Promise<{ roomId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const roomId = normalizeClassroomRoomId(params.roomId)
    const token = readClassroomToken(request, roomId)
    const limited = consumeApiRateLimit({
      scope: 'classroom-chat',
      request,
      identity: token ? `classroom-token:${token}` : null,
    })
    if (!limited.allowed) return apiRateLimitResponse(limited)

    const body = await parseJson<ChatBody>(request)
    if (typeof body.text !== 'string') {
      throw new ChessApiError(400, 'CLASSROOM_EMPTY_CHAT', 'پیام خالی است.')
    }
    const event = await postClassroomChat(roomId, token, body.text)
    return Response.json({ event }, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
