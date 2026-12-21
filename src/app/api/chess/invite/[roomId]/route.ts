import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, normalizeRoomId } from '@/lib/chess/http'

export const dynamic = 'force-dynamic'

interface Params {
  params: Promise<{
    roomId: string
  }>
}

/**
 * What a private invite link leads to now.
 *
 * The link is the only credential a friend has: they hold no seat in the room,
 * so the answer has to come from the room itself. `host-elsewhere` carries the
 * host's current game, which is what the page offers to watch; `open` and
 * `gone` are answered as before (the page sends a link with no seat home).
 *
 * Read-only: watching is a separate POST, which mints the seat-less session.
 */
export async function GET(_request: Request, props: Params): Promise<Response> {
  const params = await props.params;
  try {
    const invite = await getSupabaseRoomService().resolveInvite(
      normalizeRoomId(params.roomId)
    )
    return jsonResponse(invite)
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
