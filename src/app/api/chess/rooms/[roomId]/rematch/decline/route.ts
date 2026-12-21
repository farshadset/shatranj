import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'

interface DeclineBody {
  token: string
}

interface Params {
  params: Promise<{
    roomId: string
  }>
}

export async function POST(request: Request, props: Params): Promise<Response> {
  const params = await props.params;
  try {
    const body = await parseJson<DeclineBody>(request)
    const store = getSupabaseRoomService()
    const snapshot = await store.declineRematch({
      roomId: params.roomId,
      token: body.token ?? '',
    })
    return jsonResponse({ snapshot })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
