import { asApiError, jsonResponse } from '@/lib/chess/http'
import { resolveViewer } from '@/lib/plans/entitlements'

/**
 * The plan limits the browser needs before it searches anything.
 *
 * The server remains the authority: every route that runs the engine clamps to the
 * plan again. This endpoint exists so the settings panel can hide depths the reader
 * cannot use and the browser review can key its cache on the same depth the server
 * would have chosen, instead of running a deeper search and then being refused.
 *
 * A guest is a free plan and needs no database read; a signed-in reader is one short
 * profile lookup. The response is private because it names the reader's plan.
 */
export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  try {
    const viewer = await resolveViewer(request)
    const entitlements = viewer.entitlements
    return jsonResponse(
      {
        plan: entitlements.id,
        label: entitlements.label,
        maxLocalReviewDepth: entitlements.maxLocalReviewDepth,
        maxServerReviewDepth: entitlements.maxServerReviewDepth,
        maxKeyDepth: entitlements.maxKeyDepth,
        analysisPerDay: entitlements.analysisPerDay,
        keysPerDay: entitlements.keysPerDay,
      },
      200,
      { 'Cache-Control': 'private, max-age=30' }
    )
  } catch (error: unknown) {
    const apiError = asApiError(error)
    if (apiError.status === 500) {
      console.warn('[plans] failed to read the viewer plan:', error)
    }
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status
    )
  }
}
