import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'

interface DeclineBody {
  token: string
}

interface Params {
  params: {
    roomId: string
  }
}

export async function POST(request: Request, { params }: Params): Promise<Response> {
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
