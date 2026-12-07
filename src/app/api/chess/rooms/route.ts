import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { requireEngineAccess, resolveViewer } from '@/lib/plans/entitlements'
import { recordViewerIdentity } from '@/lib/identity/account-links'
import { asApiError, jsonResponse, parseJson } from '@/lib/chess/http'
import { MAX_TIME_CONTROL_MINUTES } from '@/lib/chess/time-control'

interface CreateRoomBody {
  name: string
  timeControlMinutes?: number
  incrementSeconds?: number
  quickMatch?: boolean
  matchAnyTimeControl?: boolean
  excludeRoomId?: string
  abandonRoomId?: string
  clientId?: string
  /** Seats the Maia bot as Black instead of queueing for a human opponent. */
  botLevelId?: string
  /** Publishes this waiting game to the public lobby, where any visitor may join. */
  lobbyOpen?: boolean
  /** Publishes it to the correspondence lobby instead, on a window measured in days. */
  correspondence?: boolean
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<CreateRoomBody>(request)
    const minutes = Number(body.timeControlMinutes ?? 10)
    const incrementSeconds = Number(body.incrementSeconds ?? 2)
    const quickMatch = Boolean(body.quickMatch)
    const matchAnyTimeControl = Boolean(body.matchAnyTimeControl)
    const excludeRoomId = (body.excludeRoomId ?? '').trim()
    const abandonRoomId = (body.abandonRoomId ?? '').trim()
    const clientId = (body.clientId ?? '').trim()
    const botLevelId = (body.botLevelId ?? '').trim()
    const lobbyOpen = Boolean(body.lobbyOpen)
    const correspondence = lobbyOpen && Boolean(body.correspondence)

    if (!Number.isFinite(minutes) || minutes < 1 || minutes > MAX_TIME_CONTROL_MINUTES) {
      return jsonResponse(
        {
          error: {
            code: 'INVALID_TIME_CONTROL',
            message: `timeControlMinutes must be between 1 and ${MAX_TIME_CONTROL_MINUTES}.`,
          },
        },
        400
      )
    }
    if (!Number.isFinite(incrementSeconds) || incrementSeconds < 0 || incrementSeconds > 30) {
      return jsonResponse(
        { error: { code: 'INVALID_INCREMENT', message: 'incrementSeconds must be between 0 and 30.' } },
        400
      )
    }

    // A bot game runs live analysis, which is server engine time. Guests and
    // accounts that never verified through Google are refused before the room is
    // made, so no cost is paid for a game that would not start.
    if (botLevelId) {
      requireEngineAccess(await resolveViewer(request, { clientId }), 'bot')
    }

    const store = getSupabaseRoomService()
    const result = quickMatch
      ? await store.quickMatch({
          name: body.name ?? '',
          clientId: clientId || undefined,
          timeControlMs: Math.floor(minutes * 60_000),
          incrementMs: Math.floor(incrementSeconds * 1_000),
          matchAnyTimeControl,
          excludeRoomId: excludeRoomId || undefined,
          abandonRoomId: abandonRoomId || undefined,
        })
      : await store.createRoom({
          name: body.name ?? '',
          clientId: clientId || undefined,
          timeControlMs: Math.floor(minutes * 60_000),
          incrementMs: Math.floor(incrementSeconds * 1_000),
          botLevelId: botLevelId || undefined,
          lobbyOpen,
          correspondence,
          abandonRoomId: abandonRoomId || undefined,
        })

    try {
      const viewer = await resolveViewer(request, { clientId })
      await recordViewerIdentity(request, viewer, 'room')
    } catch (identityError: unknown) {
      console.warn('[identity] room link skipped', identityError)
    }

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
