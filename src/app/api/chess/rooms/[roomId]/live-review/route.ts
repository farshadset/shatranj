import { NextRequest } from 'next/server'

import { precomputeLiveEval } from '@/lib/chess/analysis/live-eval'
import { asApiError, jsonResponse, normalizeRoomId, parseJson } from '@/lib/chess/http'
import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { requireEngineAccess, resolveViewer } from '@/lib/plans/entitlements'
import { clampReviewDepth, normalizeReviewDepth } from '@/lib/chess/review-depth'

/**
 * One position of a live game, searched and written to the review cache.
 *
 * This route deliberately returns no evaluation. A player who could ask for the
 * engine's number while the game is running would have an engine on the board, which
 * is the one thing the room's live eval for human games must not provide. What it
 * returns is only whether the cache was filled.
 *
 * The client calls it when its own browser engine cannot run. The same positions are
 * what the post-game review asks about, so filling them now is what makes the review
 * open without a second pass over the whole game.
 */
export const maxDuration = 120
export const dynamic = 'force-dynamic'

interface Params {
  params: {
    roomId: string
  }
}

interface LiveReviewBody {
  token?: unknown
  ply?: unknown
  depth?: unknown
}

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const roomId = normalizeRoomId(params.roomId)
  try {
    const body = await parseJson<LiveReviewBody>(request)
    const token = typeof body.token === 'string' ? body.token : ''
    const ply =
      typeof body.ply === 'number' && Number.isInteger(body.ply) && body.ply >= 1
        ? body.ply
        : null
    if (!token) {
      return jsonResponse(
        { error: { code: 'UNAUTHORIZED', message: 'توکن اتاق لازم است.' } },
        401
      )
    }
    if (ply === null) {
      return jsonResponse(
        { error: { code: 'BAD_PLY', message: 'شماره حرکت نامعتبر است.' } },
        400
      )
    }

    const rooms = getSupabaseRoomService()
    const snapshot = await rooms.getRoomSnapshot(roomId, token)
    if (snapshot.status !== 'active') {
      return jsonResponse(
        {
          error: {
            code: 'GAME_NOT_ACTIVE',
            message: 'تحلیل زنده فقط برای بازی در جریان انجام می‌شود.',
          },
        },
        409
      )
    }
    if (snapshot.moves.length === 0) {
      return jsonResponse(
        { error: { code: 'NO_MOVES_YET', message: 'این بازی هنوز حرکتی ندارد.' } },
        409
      )
    }

    // A seat, not merely a token: a spectator has no review to warm, and an open
    // precompute endpoint would let any room link spend the server's engine time.
    await rooms.assertSeat(roomId, token)

    if (ply > snapshot.moves.length) {
      return jsonResponse(
        { error: { code: 'PLY_NOT_RECORDED', message: 'این حرکت هنوز ثبت نشده است.' } },
        409
      )
    }

    const viewer = await resolveViewer(request)
    requireEngineAccess(viewer, 'analysis')
    // The depth the review will actually ask for, capped by the plan. A free plan can
    // only read depth eight back, so searching deeper would be work the review never
    // uses; a paid plan may warm sixteen or nineteen. An older client that sends no
    // depth gets the plan's own ceiling.
    const requestedDepth =
      typeof body.depth === 'number' || typeof body.depth === 'string'
        ? normalizeReviewDepth(body.depth)
        : viewer.entitlements.maxReviewDepth
    const depth = clampReviewDepth(requestedDepth, viewer.entitlements.maxReviewDepth)
    await precomputeLiveEval(roomId, ply, depth)

    return jsonResponse({ ok: true, ply, depth }, 200)
  } catch (error: unknown) {
    const apiError = asApiError(error)
    if (apiError.status === 500) {
      console.warn(`[live-review] precompute failed for room ${roomId}:`, error)
    }
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status
    )
  }
}
