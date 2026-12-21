import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, normalizeRoomId, parseJson } from '@/lib/chess/http'
import { WARNING_MESSAGE } from '@/lib/chess/anti-cheat/notify'

interface WarningBody {
  token: string
  acknowledge?: boolean
}

interface Params {
  params: Promise<{
    roomId: string
  }>
}

/**
 * Reads, and optionally dismisses, the caller's own anti-cheat warning.
 *
 * A GET is used to read and a POST to acknowledge rather than a single POST with a
 * flag, because reading happens on every poll of a finished room and dismissing
 * happens once. Keeping them apart means a client that polls cannot accidentally
 * mark a warning seen.
 *
 * The response never contains anything about another player, and never says what
 * specifically was measured. The caller is told only whether they were warned.
 */
export async function GET(request: Request, props: Params): Promise<Response> {
  const params = await props.params;
  try {
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('token') ?? ''
    const roomId = normalizeRoomId(params.roomId)

    const status = await getSupabaseRoomService().readMyWarning({ roomId, token })
    return jsonResponse({
      warned: status.warned,
      acknowledged: status.acknowledged,
      message: status.warned ? WARNING_MESSAGE : null
    })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status
    )
  }
}

export async function POST(request: Request, props: Params): Promise<Response> {
  const params = await props.params;
  try {
    const body = await parseJson<WarningBody>(request)
    const roomId = normalizeRoomId(params.roomId)
    await getSupabaseRoomService().acknowledgeMyWarning({
      roomId,
      token: body.token ?? ''
    })
    return jsonResponse({ ok: true })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse(
      { error: { code: apiError.code, message: apiError.message } },
      apiError.status
    )
  }
}