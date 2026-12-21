import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, normalizeRoomId, parseJson } from '@/lib/chess/http'
import { isReportReason } from '@/lib/chess/anti-cheat/reports'

interface ReportBody {
  token: string
  reason?: string
}

interface Params {
  params: Promise<{
    roomId: string
  }>
}

/**
 * Reports that the opponent used an engine.
 *
 * The report is recorded against the opponent and never against the reporter, and
 * the response deliberately does not say whether the opponent has been warned or
 * what the analysis found. A report that reported back would tell a cheater they
 * had been noticed, and telling them what tripped the detector would teach them
 * how to avoid it.
 */
export async function POST(request: Request, props: Params): Promise<Response> {
  const params = await props.params;
  try {
    const body = await parseJson<ReportBody>(request)
    const roomId = normalizeRoomId(params.roomId)
    const reason = body.reason ?? null

    // An unrecognised reason is dropped rather than rejected: the report is still
    // worth having, and a client that sent a reason this server does not know
    // about should not lose it over the wording.
    const result = await getSupabaseRoomService().reportOpponent({
      roomId,
      token: body.token ?? '',
      reason: isReportReason(reason) ? reason : undefined,
    })

    return jsonResponse({ ok: true, reported: result.reported })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status
    )
  }
}