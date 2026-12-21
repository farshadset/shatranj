import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, normalizeRoomId } from '@/lib/chess/http'

export const dynamic = 'force-dynamic'

interface Params {
  params: Promise<{
    roomId: string
  }>
}

/**
 * Turns an invite link into a read-only seat in the host's current game.
 *
 * Answers the room and the session the opener stores like any other seat. The
 * session has no colour and no client id: the room refuses it every action,
 * hides the players' chat from it, and matchmaking never counts it as a player.
 * A link whose host is not in a game has nothing to watch and answers 409.
 */
export async function POST(_request: Request, props: Params): Promise<Response> {
  const params = await props.params;
  try {
    const result = await getSupabaseRoomService().watchInvite(normalizeRoomId(params.roomId))
    if (!result) {
      return jsonResponse(
        {
          error: {
            code: 'INVITE_SPENT',
            message: 'این لینک دیگر به بازی زنده‌ای وصل نیست.',
          },
        },
        409
      )
    }
    return jsonResponse(result)
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
