import { jsonResponse } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import { AdminDataUnavailableError, getOverview } from '@/lib/admin/data'

/** The whole panel's headline numbers, for the dashboard. */

export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  try {
    return jsonResponse(await getOverview(), 200)
  } catch (error) {
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/overview] data unavailable', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/overview] unexpected failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}
