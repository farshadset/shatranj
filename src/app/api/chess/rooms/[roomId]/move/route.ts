import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, parseJson, normalizeRoomId } from '@/lib/chess/http'

interface MoveBody {
  token: string
  from: string
  to: string
  promotion?: 'q' | 'r' | 'b' | 'n'
}

export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<Response> {
  try {
    const body = await parseJson<MoveBody>(request)
    const roomId = normalizeRoomId((await context.params).roomId)
    const snapshot = await getSupabaseRoomService().makeMove({
      roomId,
      token: body.token ?? '',
      from: body.from ?? '',
      to: body.to ?? '',
      promotion: body.promotion,
    })
    return jsonResponse({ snapshot })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    // A rejected move can still have ended the game, as happens when the clock has
    // already run out. Handing back the finished snapshot saves the client a poll.
    return jsonResponse(
      {
        error: { code: apiError.code, message: apiError.message },
        ...(apiError.snapshot ? { snapshot: apiError.snapshot } : {}),
      },
      apiError.status
    )
  }
}
