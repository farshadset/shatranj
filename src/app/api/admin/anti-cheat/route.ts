import { jsonResponse } from '@/lib/chess/http'
import { isAdminApiRequest } from '@/lib/admin/guard'
import { AdminDataUnavailableError, listAntiCheat } from '@/lib/admin/data'

/**
 * The anti-cheat readings, read-only.
 *
 * The measurements and the reports are shown exactly as the analyser stored them. The
 * panel does not arm or disarm anything and issues no warning itself: those decisions
 * shape a player's standing, and they belong to the analyser's knobs rather than to a
 * button that could be pressed on this page.
 */

export const dynamic = 'force-dynamic'

const FILTERS = ['all', 'suspicious', 'watch', 'flagged'] as const
type AnalysisFilter = (typeof FILTERS)[number]

export async function GET(request: Request): Promise<Response> {
  if (!(await isAdminApiRequest())) {
    return jsonResponse(
      { error: { code: 'UNAUTHORISED', message: 'دسترسی مجاز نیست.' } },
      401,
    )
  }

  const params = new URL(request.url).searchParams
  const rawFilter = params.get('filter') ?? 'suspicious'
  const filter = FILTERS.includes(rawFilter as AnalysisFilter)
    ? (rawFilter as AnalysisFilter)
    : 'suspicious'
  const limitRaw = Number(params.get('limit'))
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : 100

  try {
    return jsonResponse(await listAntiCheat({ analysisFilter: filter, limit }), 200)
  } catch (error) {
    if (error instanceof AdminDataUnavailableError) {
      console.warn('[admin/anti-cheat] data unavailable', error)
      return jsonResponse(
        { error: { code: 'DATA_UNAVAILABLE', message: error.message } },
        503,
      )
    }
    console.warn('[admin/anti-cheat] unexpected failure', error)
    return jsonResponse(
      { error: { code: 'INTERNAL_ERROR', message: 'خطای غیرمنتظرهٔ سرور.' } },
      500,
    )
  }
}
