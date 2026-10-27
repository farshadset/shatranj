import { jsonResponse } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import {
  AdminDataUnavailableError,
  listUnmatchedQuickMatches,
} from '@/lib/admin/data'

/**
 * The quick-match requests nobody sat down in, newest first.
 *
 * Read straight from the games table through its own aggregate function: a closed
 * request keeps the player who asked and the control they asked for, and both are what
 * this endpoint hands the panel without editorialising them into a player count.
 */

export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  try {
    const requests = await listUnmatchedQuickMatches()
    return jsonResponse({ requests }, 200)
  } catch (error) {
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/unmatched] data unavailable', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/unmatched] unexpected failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}
