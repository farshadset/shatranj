import { NextRequest } from 'next/server'
import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, normalizeRoomId } from '@/lib/chess/http'
import {
  AnalysisError,
  getGameAnalysisCached,
} from '@/lib/chess/analysis/review-service'
import { EngineBusyError } from '@/lib/chess/anti-cheat/engine'
import {
  autoReviewDepth,
  clampReviewDepth,
  normalizeReviewDepth,
  serverReviewRefusal,
} from '@/lib/chess/review-depth'
import { consumeQuota, resolveViewer } from '@/lib/plans/entitlements'
import {
  ENGINE_DAILY_BUDGET_SECONDS,
  engineSecondsRemaining,
  freeEngineBudgetSeconds,
} from '@/lib/chess/analysis/engine-budget'
import { TaskLimitError } from '@/lib/server/task-limiter'

// A review costs a full engine pass over the game, which is seconds of work. Next
// would otherwise cache the response on its own terms and serve it from disk after
// the room it describes has been replaced by a rematch.
export const dynamic = 'force-dynamic'

/**
 * The engine pass runs at depth 16 over the position before and after every move, so its
 * cost scales with the length of the game and with the depth superlinearly: measured on
 * this deployment, about 143 seconds for a 103-ply game at depth sixteen.
 *
 * The budget is 300 seconds because that is the ceiling a Hobby plan puts on a
 * function, and a value above it is refused by the build rather than clamped. It is
 * also the budget that lets the review finish judging a game rather than being cut off
 * halfway through it, and it is why the result is stored — a finished game cannot
 * change, so this is paid once per game rather than per request.
 */
export const maxDuration = 300

interface Params {
  params: Promise<{
    roomId: string
  }>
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
export async function GET(request: NextRequest, props: Params): Promise<Response> {
  const params = await props.params;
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

    // A game abandoned before its first move has no result to review. Answering with
    // the reason rather than a failure keeps the button from looking broken. A game
    // aborted after moves were played (an arena ending mid-game) still has a game to
    // judge, so it is reviewed like any other finished one.
    if (
      snapshot.drawReason?.startsWith('aborted:') &&
      (snapshot.moves?.length ?? 0) === 0
    ) {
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

    // The depth is the server's choice now, not a request parameter: the plan's
    // ceiling, stepped down until the game's length and the day's remaining
    // engine seconds both fit. The depth actually used travels with the answer.
    const viewer = await resolveViewer(request, {
      clientId: request.nextUrl.searchParams.get('clientId'),
    })
    const budgetSeconds =
      viewer.plan === 'free'
        ? await freeEngineBudgetSeconds()
        : ENGINE_DAILY_BUDGET_SECONDS
    const remainingEngineSeconds = await engineSecondsRemaining(budgetSeconds)
    const autoDepth = autoReviewDepth({
      planMaxDepth: viewer.entitlements.maxServerReviewDepth,
      plies: snapshot.moves?.length ?? 0,
      remainingEngineSeconds,
    })
    // A client may ask for a faster pass; it can only lower the depth the server
    // already chose, never raise it above the plan or the day's allowance.
    const depthHint = request.nextUrl.searchParams.get('depth')
    const reviewDepth =
      depthHint === null
        ? autoDepth
        : clampReviewDepth(normalizeReviewDepth(depthHint), autoDepth)
    // Refused before the quota is spent: a game past the server's length cap, or one
    // whose cheapest pass would not fit the seconds left, would burn both the day's
    // budget and the reader's quota and return nothing.
    const refusal = serverReviewRefusal({
      plies: snapshot.moves?.length ?? 0,
      depth: reviewDepth,
      plan: viewer.plan === 'free' ? 'free' : 'paid',
      remainingEngineSeconds,
    })
    if (refusal) {
      return jsonResponse(
        { error: { code: refusal.code, message: refusal.message } },
        refusal.status
      )
    }
    const rawEventId = (request.nextUrl.searchParams.get('eventId') ?? '').trim()
    const eventId = rawEventId.length > 0 && rawEventId.length <= 80 ? rawEventId : null
    // Every click spends one, stored review or not: the page is the unit the plan
    // sells, not the engine pass. A browser review that already spent it under this
    // event id makes this call free instead of a second charge.
    await consumeQuota(viewer, 'analysis', { eventId })
    const { analysis, cached } = await getGameAnalysisCached(roomId, {
      snapshot,
      engineDepth: reviewDepth,
      // Paid requests go first when the engine pool is busy; a free request
      // waits in line rather than losing its quota. The budget ceiling keeps a
      // free share reserved for paid plans instead of one shared daily cap.
      priority: viewer.plan === 'free' ? 'low' : 'high',
      engineBudgetSeconds: budgetSeconds,
    })

    return jsonResponse({ analysis, cached, depth: reviewDepth }, 200)
  } catch (error: unknown) {
    if (error instanceof EngineBusyError || error instanceof TaskLimitError) {
      return jsonResponse(
        {
          error: {
            code: error.code,
            message:
              'سرور در این لحظه شلوغ است؛ لطفاً چند لحظه بعد دوباره تلاش کنید. از صبر شما سپاسگزاریم.',
          },
        },
        error.status,
        { 'Retry-After': String(error.retryAfterSeconds) }
      )
    }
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
      {
        error: {
          code: apiError.code,
          message: apiError.message,
          ...(apiError.details ? { details: apiError.details } : {}),
        },
      },
      apiError.status
    )
  }
}