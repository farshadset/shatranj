import { jsonResponse } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import {
  AdminDataUnavailableError,
  closeStaleGames,
  listGames,
  pruneAbandonedRooms,
  setRatingVoid,
} from '@/lib/admin/data'

/**
 * The room list and the two maintenance levers over it.
 *
 * `GET` is a filtered page of games. `POST` carries one action at a time — the closure
 * of stale games and the deletion of abandoned rooms are the database function's work,
 * and voiding a rating is a marker on the row, never a rewrite of the game itself.
 */

export const dynamic = 'force-dynamic'

const STATUSES = ['all', 'waiting', 'active', 'checkmate', 'draw', 'timeout', 'finished'] as const
type GameStatus = (typeof STATUSES)[number]

export async function GET(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  const params = new URL(request.url).searchParams
  const statusParam = params.get('status') ?? 'all'
  const status = STATUSES.includes(statusParam as GameStatus) ? (statusParam as GameStatus) : 'all'
  const botParam = params.get('bot') ?? 'all'
  const bot = botParam === 'human' || botParam === 'bot' ? botParam : 'all'
  const pageRaw = Number(params.get('page'))
  const perPageRaw = Number(params.get('perPage'))
  const perPage = Number.isFinite(perPageRaw) ? Math.min(100, Math.max(5, perPageRaw)) : 25
  const pageRawFinite = Number.isFinite(pageRaw) ? Math.max(1, Math.floor(pageRaw)) : 1

  try {
    const result = await listGames({
      status,
      bot,
      search: params.get('search') ?? '',
      page: pageRawFinite,
      perPage,
    })
    return jsonResponse({ ...result, page: pageRawFinite, perPage }, 200)
  } catch (error) {
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/games] data unavailable', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/games] unexpected failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}

type GameActionBody =
  | { action?: unknown; hours?: unknown; roomId?: unknown; reason?: unknown }

export async function POST(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  let body: GameActionBody
  try {
    body = (await request.json()) as GameActionBody
  } catch {
    return jsonResponse(
      { error: { code: 'BAD_REQUEST', message: 'بدنه‌ی درخواست خوانده نشد.' } },
      400,
    )
  }

  try {
    if (body.action === 'close_stale') {
      const result = await closeStaleGames(asHours(body.hours))
      return jsonResponse(result, 200)
    }

    if (body.action === 'prune_rooms') {
      const deleted = await pruneAbandonedRooms(asHours(body.hours))
      return jsonResponse({ deleted }, 200)
    }

    if (body.action === 'void_rating' || body.action === 'restore_rating') {
      const roomId = typeof body.roomId === 'string' ? body.roomId : ''
      if (roomId.trim().length === 0) {
        return jsonResponse(
          { error: { code: 'BAD_REQUEST', message: 'شناسه اتاق ارسال نشده است.' } },
          400,
        )
      }
      await setRatingVoid(
        roomId,
        body.action === 'void_rating',
        typeof body.reason === 'string' ? body.reason : undefined,
      )
      return jsonResponse({ ok: true }, 200)
    }

    return jsonResponse(
      { error: { code: 'BAD_REQUEST', message: 'عملیات ناشناخته.' } },
      400,
    )
  } catch (error) {
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/games] action failed', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/games] unexpected failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}

function asHours(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 24
}
