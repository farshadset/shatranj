import { jsonResponse } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import { AdminDataUnavailableError, listSessions } from '@/lib/admin/data'

/**
 * Who the site has seen recently, straight from `game_sessions`.
 *
 * A session row is one seat in one room, so one visitor may appear several times — once
 * per room they opened. That is the site's own record of presence and the panel does not
 * editorialise it into a visitor count.
 */

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  const params = new URL(request.url).searchParams
  const minutesRaw = Number(params.get('minutes'))
  const minutes = Number.isFinite(minutesRaw) && minutesRaw > 0 ? minutesRaw : 60
  const limitRaw = Number(params.get('limit'))
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : 200

  try {
    const sessions = await listSessions({ minutes, limit })
    return jsonResponse({ sessions, minutes }, 200)
  } catch (error) {
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/sessions] data unavailable', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/sessions] unexpected failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}
