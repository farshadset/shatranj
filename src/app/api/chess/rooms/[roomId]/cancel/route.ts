import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, normalizeRoomId } from '@/lib/chess/http'

export const dynamic = 'force-dynamic'

interface Params {
  params: Promise<{
    roomId: string
  }>
}

/**
 * Withdraws a waiting game the caller published to the lobby.
 *
 * POST rather than DELETE on the room itself, because this is not "delete this room":
 * it is one player giving up one advertisement, and it must stay refused once the game
 * has started. `abandonWaitingRoom` is what draws that line, so the route only has to
 * hand it the caller's identity.
 *
 * The identity arrives as `x-chess-client-id`, the same header the lobby list is read
 * with, because it is the same question asked twice: whose row is this. A caller that
 * sends none gets `released: false` rather than an error, matching the list endpoint,
 * which also serves an unidentifiable caller rather than refusing them.
 *
 * Always 200. Not withdrawing is either "somebody took the seat a moment ago" or "that
 * was never your row", and both leave the lobby exactly as the cancel was meant to, so
 * an error status would only tell the player to press it again.
 */
export async function POST(request: Request, props: Params): Promise<Response> {
  const params = await props.params;
  try {
    const clientId = (request.headers.get('x-chess-client-id') ?? '').trim()
    const result = await getSupabaseRoomService().cancelLobbyRoom({
      roomId: normalizeRoomId(params.roomId),
      clientId: clientId || undefined,
    })

    return jsonResponse(result)
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}