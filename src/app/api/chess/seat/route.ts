import { NextRequest } from 'next/server'
import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse } from '@/lib/chess/http'

export const dynamic = 'force-dynamic'

/**
 * Where the caller's seat is now.
 *
 * A room id is not the seat: matchmaking can move a player into another room (and
 * delete the waiting room they were watching), and a browser that missed that
 * response still holds the old URL and the same token. This answers from the
 * token, which is the credential, so a page can follow its seat instead of
 * polling a room that no longer exists. A token with no live room answers null
 * rather than an error: that is a real answer, and the page already knows what to
 * say when there is no seat left.
 */
export async function GET(request: NextRequest): Promise<Response> {
  try {
    const token = request.headers.get('x-room-token') ?? ''
    if (!token) {
      return jsonResponse(
        { error: { code: 'UNAUTHORIZED', message: 'A room token is required.' } },
        401
      )
    }
    const seat = await getSupabaseRoomService().resolveSeatRoom(token)
    return jsonResponse({
      roomId: seat?.roomId ?? null,
      // The seat's current identity, so a page recovering with an old copy of
      // its session learns the colour it was moved to rather than keeping the
      // one from the room it left.
      playerId: seat?.playerId ?? null,
      color: seat?.color ?? null,
      name: seat?.name ?? null,
    })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    if (apiError.status >= 500) {
      console.warn('[seat] lookup failed', error)
    }
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
