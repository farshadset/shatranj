import { NextRequest } from 'next/server'
import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, normalizeRoomId } from '@/lib/chess/http'

export const dynamic = 'force-dynamic'

interface RouteContext {
  params: Promise<{
    roomId: string
  }>
}

/**
 * Where a finished room's accepted rematch went, if one happened.
 *
 * The old room stays readable after the rematch, but the session row moved to
 * the new room. A reload can therefore arrive with a token the old room no
 * longer resolves. This endpoint reads the old room's pointer and the token's
 * current room and only answers when they agree.
 */
export async function GET(request: NextRequest, context: RouteContext): Promise<Response> {
  try {
    const roomId = normalizeRoomId((await context.params).roomId)
    const token = request.headers.get('x-room-token') ?? ''
    if (!token) {
      return jsonResponse(
        { error: { code: 'UNAUTHORIZED', message: 'A room token is required.' } },
        401
      )
    }

    const result = await getSupabaseRoomService().resolveRematchRoom({
      roomId,
      token,
    })
    return jsonResponse({ roomId: result?.roomId ?? null })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    if (apiError.status >= 500) {
      console.warn('[rematch/result] lookup failed', error)
    }
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
