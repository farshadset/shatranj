import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, parseJson, normalizeRoomId } from '@/lib/chess/http'

interface DrawBody {
  token: string
  accept?: boolean
}

interface Params {
  params: Promise<{
    roomId: string
  }>
}

export async function POST(request: Request, props: Params): Promise<Response> {
  const params = await props.params;
  try {
    const body = await parseJson<DrawBody>(request)
    const store = getSupabaseRoomService()
    const snapshot = await store.offerDraw({
      roomId: normalizeRoomId(params.roomId),
      token: body.token ?? '',
      accept: body.accept ?? false,
    })
    return jsonResponse({ snapshot })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
