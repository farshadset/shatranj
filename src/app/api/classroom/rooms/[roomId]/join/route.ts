import { joinClassroom, readClassroomToken } from '@/lib/classroom/classroom-service'
import { requireClassroomAccount } from '@/lib/classroom/auth'
import { recordViewerIdentity } from '@/lib/identity/account-links'
import { classroomErrorResponse, normalizeClassroomRoomId } from '@/lib/classroom/http'
import { classroomTokenCookie } from '@/lib/classroom/cookie'
import { parseJson } from '@/lib/chess/http'
import { apiRateLimitResponse, consumeApiRateLimit } from '@/lib/security/api-rate-limit'
import { crossOriginRejection } from '@/lib/security/request-guards'

interface JoinClassroomBody {
  name?: string
  clientId?: string
}

export async function POST(request: Request, props: { params: Promise<{ roomId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const crossOrigin = crossOriginRejection(request)
    if (crossOrigin) return crossOrigin
    const viewer = await requireClassroomAccount(request)
    const limited = consumeApiRateLimit({
      scope: 'classroom-join',
      request,
      identity: viewer.identity,
    })
    if (!limited.allowed) return apiRateLimitResponse(limited)

    const roomId = normalizeClassroomRoomId(params.roomId)
    const body = await parseJson<JoinClassroomBody>(request)
    const result = await joinClassroom(roomId, {
      name: body.name,
      token: readClassroomToken(request, roomId),
      clientId: body.clientId ?? null,
      username: viewer.username,
    })
    try {
      await recordViewerIdentity(request, viewer, 'classroom')
    } catch (identityError: unknown) {
      console.warn('[identity] classroom link skipped', identityError)
    }
    return Response.json(result, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store, max-age=0',
        'Set-Cookie': classroomTokenCookie(roomId, result.token),
      },
    })
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
