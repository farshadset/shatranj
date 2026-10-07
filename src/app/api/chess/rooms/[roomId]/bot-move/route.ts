import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, normalizeRoomId, parseJson } from '@/lib/chess/http'

interface BotMoveBody {
  token: string
  from: string
  to: string
  promotion?: 'q' | 'r' | 'b' | 'n'
}

/**
 * Records the Maia bot's move.
 *
 * The move is chosen in the player's browser, so this endpoint treats it as untrusted
 * input and the service re-checks it against the real rules. It also refuses any room
 * that was not created against the bot, so this can never be used to move a real
 * opponent's pieces.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<Response> {
  try {
    const { roomId } = await context.params
    const normalizedRoomId = normalizeRoomId(roomId)
    const body = await parseJson<BotMoveBody>(request)

    const snapshot = await getSupabaseRoomService().makeBotMove({
      roomId: normalizedRoomId,
      token: body.token ?? '',
      from: body.from ?? '',
      to: body.to ?? '',
      promotion: body.promotion,
    })

    return jsonResponse({ snapshot })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
