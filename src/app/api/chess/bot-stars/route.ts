import { asApiError, jsonResponse, normalizeRoomId } from '@/lib/chess/http'
import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { getGameAnalysis } from '@/lib/chess/analysis/review-service'
import { effectiveReviewDepth } from '@/lib/chess/review-depth'
import { awardBotStars, readBotStars } from '@/lib/chess/bot-stars-store'
import { TaskLimitError } from '@/lib/server/task-limiter'

// The award can turn into a full engine review on first call, which is seconds of
// work per move; the analysis route's budget covers the same work for the same
// reason. Next must not serve a second award of one room from its own disk cache.
export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * The depth the star review runs at.
 *
 * Stars are a win badge, not the paid analysis page: depth 8 is the fastest pass and
 * the same ceiling the free plan already gives a full review. The old depth 12 made
 * every first win cost roughly three times the engine work for a badge nobody reads
 * move by move, and on a phone that had to fall back to the server it was the
 * difference between a result and a timeout.
 */
const BOT_STAR_REVIEW_DEPTH = 8 as const

/**
 * The accuracy bands, as thirds of the scale so no band is rarer by design.
 *
 * 1–33 → one star, 34–66 → two, 67–100 → three. The split lives here and nowhere
 * else: it is a tuning decision, not a table shape, and tuning it is code review.
 */
function starsForAccuracy(accuracy: number): 1 | 2 | 3 {
  if (accuracy >= 67) return 3
  if (accuracy >= 34) return 2
  return 1
}

/**
 * The human's color in the room, from the seat the bot is not on.
 *
 * The seat flags come from the room itself rather than from the request, so a
 * client cannot claim the other side of the board was the bot.
 */
function humanColorOf(room: {
  players: { white: { isBot?: boolean } | null; black: { isBot?: boolean } | null }
}): 'white' | 'black' | null {
  if (room.players.white?.isBot && !room.players.black?.isBot) return 'black'
  if (room.players.black?.isBot && !room.players.white?.isBot) return 'white'
  return null
}

/** GET: every rung this identity sits on, as the picker's cards read it. */
export async function GET(request: Request): Promise<Response> {
  const clientId = new URL(request.url).searchParams.get('clientId')?.trim() ?? ''
  if (!clientId) {
    return jsonResponse(
      { error: { code: 'BAD_REQUEST', message: 'شناسه بازیکن لازم است.' } },
      400,
    )
  }

  try {
    const stars = await readBotStars(clientId)
    return jsonResponse({ stars }, 200)
  } catch (error) {
    console.warn('[bot-stars] read failed', error)
    return jsonResponse(
      { error: { code: 'BOT_STARS_UNAVAILABLE', message: 'خواندن ستاره‌ها ممکن نشد.' } },
      503,
    )
  }
}

/**
 * POST: the automatic award after a bot game ends.
 *
 * The room was won by the human — the route checks that itself — and this call is
 * what turns it into stars: it runs the same review the analysis page runs (one
 * engine pass, cached once it lands), reads the accuracy the winning game was
 * judged at, cuts the scale into thirds, and stores the best count under
 * identity + rung. A draw or a loss analyses nothing: stars are for beating the
 * bot, and a game whose review never produced a verdict stars no player.
 */
export async function POST(request: Request): Promise<Response> {
  let roomId = ''
  let token = ''
  let clientId = ''
  try {
    const body = (await request.json()) as {
      roomId?: unknown
      token?: unknown
      clientId?: unknown
    }
    roomId = normalizeRoomId(typeof body.roomId === 'string' ? body.roomId : '')
    token = typeof body.token === 'string' ? body.token : ''
    clientId = typeof body.clientId === 'string' ? body.clientId.trim() : ''
  } catch {
    return jsonResponse(
      { error: { code: 'BAD_REQUEST', message: 'بدنه‌ی درخواست خوانده نشد.' } },
      400,
    )
  }
  if (!roomId || !token || !clientId) {
    return jsonResponse(
      { error: { code: 'BAD_REQUEST', message: 'اتاق، توکن و شناسه لازم‌اند.' } },
      400,
    )
  }

  try {
    const room = await getSupabaseRoomService().getRoomSnapshot(roomId, token)
    const humanColor = humanColorOf(room)
    if (!humanColor) {
      return jsonResponse(
        { error: { code: 'NOT_A_BOT_GAME', message: 'حریف این بازی ربات نبود.' } },
        409,
      )
    }

    const botSeat = room.players[humanColor === 'white' ? 'black' : 'white']
    const botRating = botSeat?.isBot ? (botSeat.botRating ?? null) : null
    if (botRating === null) {
      return jsonResponse(
        { error: { code: 'NOT_A_BOT_GAME', message: 'حریف این بازی ربات نبود.' } },
        409,
      )
    }

    // Stars were never asked against a running game (a review would classify moves
    // nobody made) nor a rerun of an aborted opening (no moves played, no verdict).
    if (room.status === 'waiting' || room.status === 'active') {
      return jsonResponse(
        { error: { code: 'GAME_NOT_FINISHED', message: 'بازی هنوز تمام نشده است.' } },
        409,
      )
    }
    if (room.drawReason?.startsWith('aborted:')) {
      return jsonResponse(
        { error: { code: 'GAME_ABORTED', message: 'بازی در شروع لغو شد.' } },
        409,
      )
    }

    if (room.winner !== humanColor) {
      // A draw or a loss is a game the player has already seen end. Nothing is
      // stored and nothing is taken away — the route answers quietly so a retry
      // does not look like a fault.
      return jsonResponse({ stars: null, reason: 'not-won' }, 200)
    }

    const reviewDepth = effectiveReviewDepth(BOT_STAR_REVIEW_DEPTH, room.moves?.length ?? 0)
    const analysis = await getGameAnalysis(roomId, {
      snapshot: {
        status: room.status,
        winner: room.winner,
        drawReason: room.drawReason,
      },
      engineDepth: reviewDepth,
    })
    if (!analysis.available) {
      // The engine never produced verdicts: there is no honest accuracy to band
      // and no star to award. The stored cached answer is the downside guard —
      // the row that exists is only ever the one the analysis page would show.
      return jsonResponse(
        { error: { code: 'REVIEW_UNAVAILABLE', message: 'امتیازدهی ممکن نشد.' } },
        503,
      )
    }

    const seat = analysis[humanColor]
    const accuracy = seat.accuracy
    if (accuracy === null) {
      return jsonResponse(
        { error: { code: 'REVIEW_UNAVAILABLE', message: 'دقت بازی محاسبه نشد.' } },
        503,
      )
    }

    const stars = starsForAccuracy(accuracy)
    const stored = await awardBotStars({
      clientId,
      botTierId: String(botRating),
      stars,
      accuracy,
      roomId,
    })

    return jsonResponse({ stars: stored, accuracy, awarded: stars }, 200)
  } catch (error) {
    // A refused room (expired token, deleted room) is an api error with its own
    // status; anything else is a genuine server fault and gets logged. Either way
    // the caller retries nothing: the room is gone or the star stays unawarded.
    if (error instanceof TaskLimitError) {
      return jsonResponse(
        {
          error: {
            code: error.code,
            message:
              'سرور در این لحظه شلوغ است؛ لطفاً چند لحظه بعد دوباره تلاش کنید. از صبر شما سپاسگزاریم.',
          },
        },
        error.status,
        { 'Retry-After': String(error.retryAfterSeconds) },
      )
    }
    const apiError = asApiError(error)
    if (apiError.status !== 500) {
      return jsonResponse(
        { error: { code: apiError.code, message: apiError.message } },
        apiError.status,
      )
    }
    console.warn(`[bot-stars] award failed for room ${roomId}:`, error)
    return jsonResponse(
      { error: { code: 'BOT_STARS_UNAVAILABLE', message: 'ثبت ستاره ممکن نشد.' } },
      503,
    )
  }
}