import { suggestStockfishBotMove } from '@/lib/chess/stockfish-bot'
import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, normalizeRoomId, parseJson } from '@/lib/chess/http'

interface EngineMoveBody {
  token: string
}

/**
 * Plays the bot's move with the engine, on the server.
 *
 * Maia runs in the player's browser and posts the move it chose, so
 * `bot-move` takes that move as untrusted input and re-checks it. An engine
 * opponent is the other way round: the client says only "it is the bot's turn",
 * and the move is computed here and never leaves this process. A caller
 * therefore cannot ask for a particular move, and cannot ask for one at all
 * unless the room really is a bot game sitting on the bot's turn — both of which
 * are checked before the engine is loaded.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ roomId: string }> }
): Promise<Response> {
  try {
    const { roomId } = await context.params
    const normalizedRoomId = normalizeRoomId(roomId)
    const body = await parseJson<EngineMoveBody>(request)

    const service = getSupabaseRoomService()
    const turn = await service.botEngineTurn({
      roomId: normalizedRoomId,
      token: body.token ?? '',
    })

    const chosen = await suggestStockfishBotMove(turn.fen, turn.rating)
    // A finished position has no move to offer. The game state already says so,
    // and answering with one would fail for a reason the caller cannot act on.
    if (!chosen) {
      return jsonResponse({ skipped: true })
    }

    const snapshot = await service.makeBotMove({
      roomId: normalizedRoomId,
      token: body.token ?? '',
      from: chosen.slice(0, 2),
      to: chosen.slice(2, 4),
      promotion: (chosen.slice(4, 5) || undefined) as 'q' | 'r' | 'b' | 'n' | undefined,
    })

    return jsonResponse({ snapshot })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}