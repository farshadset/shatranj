import { NextRequest } from 'next/server'
import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, normalizeRoomId } from '@/lib/chess/http'

export const dynamic = 'force-dynamic'

interface RouteContext {
  params: {
    roomId: string
  }
}

/**
 * Returns the room snapshot.
 *
 * When the caller sends the `version` it already holds and nothing has changed,
 * the response is 304 with no body. That is what makes polling affordable: a quiet
 * room costs one small row read instead of a full snapshot transfer.
 *
 * Reading requires a room token, supplied as `x-room-token`. This is not a behaviour
 * change: the third player to `joinRoom` is refused with ROOM_FULL, so there is no
 * spectator role to read without a session. Requiring the token stops the endpoint
 * from being a public dump of every room id on the instance.
 */
export async function GET(request: NextRequest, context: RouteContext): Promise<Response> {
  try {
    const roomId = normalizeRoomId(context.params.roomId)
    const token = request.headers.get('x-room-token') ?? ''
    const rawVersion = request.nextUrl.searchParams.get('version')
    const clientVersion = rawVersion === null ? NaN : Number(rawVersion)

    if (!token) {
      return jsonResponse(
        { error: { code: 'UNAUTHORIZED', message: 'A room token is required.' } },
        401
      )
    }

    // getRoomSnapshot resolves the session, so an invalid token fails here rather
    // than leaking the room.
    //
    // The version the client already holds is passed down so that an unchanged room
    // is answered from the row alone. Building the full snapshot first and only then
    // discarding it on line 45 spent the moves, chat and opening-timer reads on every
    // quiet poll, which is most polls: three Supabase round trips to learn there was
    // nothing to send.
    const clientIsCurrent =
      Number.isFinite(clientVersion) && clientVersion > 0 ? clientVersion : undefined
    const snapshot = await getSupabaseRoomService().getRoomSnapshotIfChanged(
      roomId,
      token,
      clientIsCurrent
    )

    if (snapshot === null) {
      return new Response(null, { status: 304 })
    }

    return jsonResponse({ snapshot })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
