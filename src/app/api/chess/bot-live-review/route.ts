import { asApiError, jsonResponse, normalizeRoomId, parseJson } from '@/lib/chess/http'
import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { getLiveBotEval } from '@/lib/chess/analysis/live-eval'

// The first call of a game searches the position before the move as well as the one
// after it, and the engine's own search timeout is thirty seconds. Two searches fit
// inside a minute; anything longer is already a failed search, not a slow one.
export const maxDuration = 60
export const dynamic = 'force-dynamic'

interface LiveReviewBody {
  roomId?: unknown
  token?: unknown
  /** The ply the client saw land, so a fast bot reply cannot hide the player's move. */
  ply?: unknown
}

/**
 * Evaluates the latest move of a bot game while it is being played.
 *
 * The answer is also the cache the post-game star review reads, so the request the
 * room makes after every move is doing two jobs: it draws the live bar, and it means
 * there is no whole-game engine pass left to pay for when the game ends.
 *
 * This is intentionally not an open analysis endpoint. The room must be one the token
 * belongs to and its opponent must be a bot, so a caller cannot use it to have the
 * engine score arbitrary positions for them.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<LiveReviewBody>(request)
    const roomId = normalizeRoomId(typeof body.roomId === 'string' ? body.roomId : '')
    const token = typeof body.token === 'string' ? body.token : ''
    const ply =
      typeof body.ply === 'number' && Number.isInteger(body.ply)
        ? body.ply
        : undefined
    if (!roomId || !token) {
      return jsonResponse(
        { error: { code: 'BAD_REQUEST', message: 'اتاق و توکن لازم‌اند.' } },
        400,
      )
    }

    const room = await getSupabaseRoomService().getRoomSnapshot(roomId, token)
    const botSeat = room.players.white?.isBot
      ? room.players.white
      : room.players.black?.isBot
        ? room.players.black
        : null
    if (!botSeat || !botSeat.botRating) {
      return jsonResponse(
        { error: { code: 'NOT_A_BOT_GAME', message: 'این بازی با ربات نیست.' } },
        409,
      )
    }
    if (room.status === 'waiting' || room.moves.length === 0) {
      return jsonResponse(
        { error: { code: 'NO_MOVES_YET', message: 'این بازی هنوز حرکتی ندارد.' } },
        409,
      )
    }

    const evaluation = await getLiveBotEval(roomId, ply)
    return jsonResponse(evaluation, 200)
  } catch (error: unknown) {
    const apiError = asApiError(error)
    if (apiError.status === 500) {
      console.warn('[bot-live-review] evaluation failed', error)
    }
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status,
    )
  }
}
