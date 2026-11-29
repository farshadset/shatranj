import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

/**
 * Wakes a bot game the idle sweep paused.
 *
 * A bot game has no clock, so the sweep only pauses one nobody has polled for a
 * while; the row and its moves are still there, and this puts the same game back in
 * front of the player instead of dealing a new one. The client id is the identity the
 * ladder used to find the game, and the room still needs its session token to be
 * played, so this cannot hand somebody else's game to a caller.
 *
 * Idempotent by design: an active game reports `reopened: false` rather than an error,
 * because the caller's next step is the same either way.
 */
export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<{ roomId?: string; clientId?: string }>(request)
    const roomId = (body.roomId ?? '').trim()
    const clientId = (body.clientId ?? '').trim()
    if (!roomId || !clientId) {
      return jsonResponse(
        {
          error: {
            code: 'BAD_REQUEST',
            message: 'roomId and clientId are required.',
          },
        },
        400
      )
    }

    const admin = getSupabaseAdmin()
    if (!admin) {
      return jsonResponse(
        {
          error: {
            code: 'PERSISTENCE_UNAVAILABLE',
            message: 'پایگاه داده در دسترس نیست.',
          },
        },
        503
      )
    }

    // Cast because the generated types predate this migration; regenerating them is
    // part of applying it, and the call is the same either way.
    const { data, error } = await (
      admin.rpc as unknown as (
        name: 'reopen_bot_game',
        args: { p_room_id: string; p_client_id: string }
      ) => Promise<{ data: boolean | null; error: { message: string } | null }>
    )('reopen_bot_game', { p_room_id: roomId, p_client_id: clientId })
    if (error) {
      console.warn('[bot-games] could not reopen game', roomId, error.message)
      return jsonResponse(
        {
          error: {
            code: 'REOPEN_FAILED',
            message: 'بازکردن بازی ممکن نشد.',
          },
        },
        500
      )
    }

    return jsonResponse({ ok: true, reopened: data === true }, 200)
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status
    )
  }
}
