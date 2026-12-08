import { postClassroomChat, readClassroomToken } from '@/lib/classroom/classroom-service'
import { classroomErrorResponse, normalizeClassroomRoomId } from '@/lib/classroom/http'
import { ChessApiError, parseJson } from '@/lib/chess/http'
import { apiRateLimitResponse, consumeApiRateLimit } from '@/lib/security/api-rate-limit'
import { CHAT_BLOCKED_MESSAGE, filterChatText } from '@/lib/moderation/chat-filter'

interface ChatBody {
  text?: string
}

export async function POST(
  request: Request,
  { params }: { params: { roomId: string } },
): Promise<Response> {
  try {
    const roomId = normalizeClassroomRoomId(params.roomId)
    const token = readClassroomToken(request)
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
    if (!filterChatText(body.text).allowed) {
      throw new ChessApiError(400, 'CLASSROOM_CHAT_BLOCKED', CHAT_BLOCKED_MESSAGE)
    }
    const event = await postClassroomChat(roomId, token, body.text)
    return Response.json({ event }, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
