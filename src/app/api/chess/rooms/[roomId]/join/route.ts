import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { asApiError, jsonResponse, parseJson, normalizeRoomId } from '@/lib/chess/http'
import { resolveViewer } from '@/lib/plans/entitlements'
import { recordViewerIdentity } from '@/lib/identity/account-links'

interface JoinRoomBody {
  name: string
  clientId?: string
}

interface Params {
  params: Promise<{
    roomId: string
  }>
}

export async function POST(request: Request, props: Params): Promise<Response> {
  const params = await props.params;
  try {
    const body = await parseJson<JoinRoomBody>(request)
    const store = getSupabaseRoomService()
    const { snapshot, session } = await store.joinRoom({
      roomId: normalizeRoomId(params.roomId),
      name: body.name ?? '',
      clientId: typeof body.clientId === 'string' ? body.clientId : undefined,
    })

    try {
      const viewer = await resolveViewer(request, {
        clientId: typeof body.clientId === 'string' ? body.clientId : null,
      })
      await recordViewerIdentity(request, viewer, 'room')
    } catch (identityError: unknown) {
      console.warn('[identity] join link skipped', identityError)
    }

    return jsonResponse({
      snapshot,
      session: {
        token: session.token,
        playerId: session.playerId,
        color: session.color,
        name: session.name,
      },
    })
  } catch (error: unknown) {
    const apiError = asApiError(error)
    return jsonResponse({ error: { code: apiError.code, message: apiError.message } }, apiError.status)
  }
}
