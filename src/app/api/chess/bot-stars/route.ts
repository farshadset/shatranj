import { asApiError, jsonResponse, normalizeRoomId } from '@/lib/chess/http'
import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { hasCachedAnalysis } from '@/lib/chess/analysis/review-service'
import {
  BOT_STAR_REVIEW_DEPTH,
  reviewAndAwardBotStars,
} from '@/lib/chess/bot-star-award'
import { readBotStars } from '@/lib/chess/bot-stars-store'
import { enqueueBotStarJob } from '@/lib/chess/anti-cheat/laptop-jobs'
import { readLaptopWorkerState } from '@/lib/chess/anti-cheat/laptop-worker'
import { TaskLimitError } from '@/lib/server/task-limiter'
import { apiRateLimitResponse, consumeApiRateLimit } from '@/lib/security/api-rate-limit'

// The award can turn into a full engine review on first call, which is seconds of
// work per move; the analysis route's budget covers the same work for the same
// reason. Next must not serve a second award of one room from its own disk cache.
export const dynamic = 'force-dynamic'
export const maxDuration = 300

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

  // The star review is a whole-game engine pass, so one player finishing bot
  // games in a loop must not be able to fill the review queue with them.
  const limited = consumeApiRateLimit({
    scope: 'bot-star',
    request,
    identity: `client:${clientId}`,
  })
  if (!limited.allowed) return apiRateLimitResponse(limited)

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

    const reviewDepth = BOT_STAR_REVIEW_DEPTH
    const cached = await hasCachedAnalysis(roomId, reviewDepth)
    if (!cached) {
      // The review is a whole-game engine pass. When the manager's machine is
      // on with a good link it does that pass, and this request only queues it:
      // the modal stays in "checking" because the answer arrives later. The
      // server's fallback in the analyse cron takes the job if no machine does.
      const worker = await readLaptopWorkerState().catch(() => null)
      const laptopReady = Boolean(worker?.enabled && worker.online && worker.quality === 'good')
      if (laptopReady) {
        await enqueueBotStarJob({
          roomId,
          payload: {
            clientId,
            botTierId: String(botRating),
            humanColor,
            status: room.status,
            winner: room.winner,
            drawReason: room.drawReason,
          },
        })
        return jsonResponse({ stars: null, pending: true }, 202)
      }
    }

    const award = await reviewAndAwardBotStars({
      roomId,
      humanColor,
      clientId,
      botTierId: String(botRating),
      status: room.status,
      winner: room.winner,
      drawReason: room.drawReason,
      depth: reviewDepth,
    })
    if (!award) {
      // The engine never produced verdicts: there is no honest accuracy to band
      // and no star to award. The stored cached answer is the downside guard —
      // the row that exists is only ever the one the analysis page would show.
      return jsonResponse(
        { error: { code: 'REVIEW_UNAVAILABLE', message: 'امتیازدهی ممکن نشد.' } },
        503,
      )
    }

    return jsonResponse(
      { stars: award.stars, accuracy: award.accuracy, awarded: award.earned },
      200,
    )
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