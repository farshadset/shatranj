import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import {
  asApiError,
  ChessApiError,
  jsonResponse,
  parseJson,
  normalizeRoomId,
} from '@/lib/chess/http'

interface ChatBody {
  token: string
  kind: 'text' | 'sticker'
  value?: string
  content: string
}

interface Params {
  params: {
    roomId: string
  }
}

export async function POST(request: Request, { params }: Params): Promise<Response> {
  try {
    const body = await parseJson<ChatBody>(request)
    const messageValue = (body.value ?? body.content ?? '').trim()
    // The content filter runs in the room service, where the sender's seat is
    // known: a refusal is recorded against the sender without keeping the text.
    const store = getSupabaseRoomService()
    const snapshot = await store.sendChatMessage({
      roomId: normalizeRoomId(params.roomId),
      token: body.token ?? '',
      kind: body.kind,
      value: messageValue,
    })
    return jsonResponse({ snapshot })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
