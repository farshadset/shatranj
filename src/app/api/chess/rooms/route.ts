import { getSupabaseRoomService } from '@/lib/chess/supabase-room-service'
import { resolveViewer } from '@/lib/plans/entitlements'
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

    // Guests may open a bot game. The engine work behind one is already bounded
    // where it happens: the bot's own search is charged against the day's engine
    // budget in bot-engine-move, a free reader's live review runs in their browser
    // and never asks the server, and the server live-review routes keep their own
    // access check. Opening the room itself spends no engine time.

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
    return jsonResponse(
      {
        error: {
          code: apiError.code,
          message: apiError.message,
          // Machine-readable facts (the open game's id, for one) so the page can
          // act on the refusal instead of only showing it.
          ...(apiError.details ? { details: apiError.details } : {}),
        },
      },
      apiError.status
    )
  }
}
