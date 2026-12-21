import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'

interface AcceptBody {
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
    const body = await parseJson<AcceptBody>(request)
    const store = getSupabaseRoomService()
    const result = await store.acceptRematch({
      roomId: params.roomId,
      token: body.token ?? '',
    })
    return jsonResponse({
      snapshot: result.snapshot,
      session: {
        token: result.session.token,
        playerId: result.session.playerId,
        color: result.session.color,
        name: result.session.name,
      },
    })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
