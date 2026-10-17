import { NextRequest } from 'next/server'
import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, normalizeRoomId } from '@/lib/chess/http'
import { AnalysisError, getGameAnalysis, hasCachedAnalysis } from '@/lib/chess/analysis/review-service'

// A review costs a full engine pass over the game, which is seconds of work. Next
// would otherwise cache the response on its own terms and serve it from disk after
// the room it describes has been replaced by a rematch.
export const dynamic = 'force-dynamic'

/**
 * The engine pass runs at depth 12 over the position before and after every move, so its
 * cost scales with the length of the game. Measured on this deployment, that is about
 * 16 seconds for a 40-ply game and grows superlinearly with depth and game length, which
 * is past the default for a serverless function on most hosts. This is what keeps the
 * review from being cut off halfway through a game it was about to finish judging.
 */
export const maxDuration = 120

interface Params {
  params: {
    roomId: string
  }
}

/**
 * The move-by-move review of a finished game.
 *
 * The room token is required, for the same reason the snapshot endpoint requires
 * one: a review names both players, gives a number for how well each of them moved,
 * and is keyed by a room id that appears in every URL that room has ever appeared
 * in. Serving it to anyone who asks would turn a guessable id into a public record
 * of how well two people played.
 *
 * Reads only, and refuses to review a game that is still running: a review of a game
 * in progress would change under the player's feet and would classify moves they
 * have not made yet.
 */
export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const roomId = normalizeRoomId(params.roomId)
  try {
    const token = request.headers.get('x-room-token') ?? ''

    if (!token) {
      return jsonResponse(
        { error: { code: 'UNAUTHORIZED', message: 'A room token is required.' } },
        401
      )
    }

    // Resolves the session, so an invalid token fails before any game data is read.
    // The snapshot it returns is also the source for the result and the seat names,
    // which the review itself does not carry.
    const snapshot = await getSupabaseRoomService().getRoomSnapshot(roomId, token)

    if (snapshot.status === 'waiting') {
      return jsonResponse(
        {
          error: {
            code: 'GAME_NOT_FINISHED',
            message: 'این بازی هنوز شروع نشده است.',
          },
        },
        409
      )
    }
    if (snapshot.status === 'active') {
      // Not an error: the room offers the analysis button the moment a game ends, and
      // a client that races the result can land here. The review of a game in progress
      // would classify moves nobody has played, so it is refused rather than computed.
      return jsonResponse(
        {
          error: {
            code: 'GAME_NOT_FINISHED',
            message: 'تحلیل بازی بعد از پایان بازی در دسترس است.',
          },
        },
        409
      )
    }

    // A game abandoned in the opening has no result to review. Answering with the
    // reason rather than a failure keeps the button from looking broken.
    if (snapshot.drawReason?.startsWith('aborted:')) {
      return jsonResponse(
        {
          error: {
            code: 'GAME_ABORTED',
            message: 'این بازی در شروع لغو شد و حرکتی برای تحلیل ندارد.',
          },
        },
        409
      )
    }

    // Read before computing: the flag is about whether the work had already been
    // done, and asking afterwards would always say yes.
    const cached = await hasCachedAnalysis(roomId)
    const analysis = await getGameAnalysis(roomId, { snapshot })

    return jsonResponse({ analysis, cached }, 200)
  } catch (error: unknown) {
    if (error instanceof AnalysisError) {
      return jsonResponse({ error: { code: error.code, message: error.message } }, error.status)
    }
    const apiError = asApiError(error)
    // Logged rather than only returned. The response deliberately says nothing about
    // what went wrong, because the caller is a player and the room id is guessable,
    // but a failure here is always a server-side fault — a missing table, an engine
    // that will not load, a database read that timed out — and none of those are
    // visible from the outside without this line.
    console.warn(`[analysis] review failed for room ${roomId}:`, error)
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status
    )
  }
}