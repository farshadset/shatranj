import { postClassroomSignal, readClassroomToken } from '@/lib/classroom/classroom-service'
import { classroomErrorResponse, normalizeClassroomRoomId } from '@/lib/classroom/http'
import { ChessApiError, parseJson } from '@/lib/chess/http'
import { apiRateLimitResponse, consumeApiRateLimit } from '@/lib/security/api-rate-limit'
import type { ClassroomSignal } from '@/lib/classroom/types'

interface SignalBody {
  targetId?: string | null
  signal?: ClassroomSignal
}

function isSignal(value: unknown): value is ClassroomSignal {
  if (!value || typeof value !== 'object') return false
  const signal = value as Record<string, unknown>
  if (signal.type === 'offer' || signal.type === 'answer') {
    return typeof signal.sdp === 'string' && signal.sdp.length > 0
  }
  if (signal.type === 'ice') {
    return (
      Array.isArray(signal.candidates) &&
      signal.candidates.length > 0 &&
      signal.candidates.length <= 64 &&
      signal.candidates.every((candidate) => candidate && typeof candidate === 'object')
    )
  }
  if (signal.type === 'media') {
    return typeof signal.audio === 'boolean'
  }
  if (signal.type === 'hangup') {
    return true
  }
  return false
}

export async function POST(request: Request, props: { params: Promise<{ roomId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const roomId = normalizeClassroomRoomId(params.roomId)
    const token = readClassroomToken(request, roomId)
    const limited = consumeApiRateLimit({
      scope: 'classroom-signal',
      request,
      identity: token ? `classroom-token:${token}` : null,
    })
    if (!limited.allowed) return apiRateLimitResponse(limited)

    const body = await parseJson<SignalBody>(request)
    if (!isSignal(body.signal)) {
      throw new ChessApiError(400, 'CLASSROOM_BAD_SIGNAL', 'پیام تماس نامعتبر است.')
    }
    const targetId = typeof body.targetId === 'string' && body.targetId.trim()
      ? body.targetId.trim()
      : null
    await postClassroomSignal(roomId, token, targetId, body.signal)
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
