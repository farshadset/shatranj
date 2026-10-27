import { jsonResponse } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import { AdminDataUnavailableError, listGuests, listPlayers } from '@/lib/admin/data'

/**
 * The registered accounts and the guests, so the administrator can see who the site's
 * players are. They are two tables and two populations: an account has a name and lives
 * in `profiles`, a guest lives in `guest_ratings` under the browser's `client_id`.
 */

export const dynamic = 'force-dynamic'

const ORDERS = ['rating', 'games_played', 'recent'] as const
type PlayerOrder = (typeof ORDERS)[number]

export async function GET(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  const params = new URL(request.url).searchParams
  const kind = params.get('kind') === 'guests' ? 'guests' : 'registered'
  const orderParam = params.get('order') ?? 'recent'
  const order = ORDERS.includes(orderParam as PlayerOrder) ? (orderParam as PlayerOrder) : 'recent'
  const pageRaw = Number(params.get('page'))
  const perPageRaw = Number(params.get('perPage'))
  const perPage = Number.isFinite(perPageRaw) ? Math.min(100, Math.max(5, perPageRaw)) : 25
  const page = Number.isFinite(pageRaw) ? Math.max(1, Math.floor(pageRaw)) : 1

  try {
    if (kind === 'guests') {
      return jsonResponse(
        { kind, ...(await listGuests({ page, perPage })), page, perPage },
        200,
      )
    }
    const result = await listPlayers({
      search: params.get('search') ?? '',
      order,
      page,
      perPage,
    })
    return jsonResponse({ kind, ...result, page, perPage }, 200)
  } catch (error) {
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/players] data unavailable', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/players] unexpected failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}
