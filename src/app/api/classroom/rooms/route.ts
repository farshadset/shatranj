import {
  classroomNetworkKeyFromRequest,
  createClassroom,
} from '@/lib/classroom/classroom-service'
import { requireClassroomAccount } from '@/lib/classroom/auth'
import { recordViewerIdentity } from '@/lib/identity/account-links'
import { classroomErrorResponse } from '@/lib/classroom/http'
import { classroomTokenCookie } from '@/lib/classroom/cookie'
import { parseJson } from '@/lib/chess/http'
import { apiRateLimitResponse, consumeApiRateLimit } from '@/lib/security/api-rate-limit'
import { crossOriginRejection } from '@/lib/security/request-guards'

interface CreateClassroomBody {
  title?: string
  name?: string
  clientId?: string
  mode?: 'online' | 'offline'
}

export async function POST(request: Request): Promise<Response> {
  try {
    const crossOrigin = crossOriginRejection(request)
    if (crossOrigin) return crossOrigin
    const viewer = await requireClassroomAccount(request)
    const limited = consumeApiRateLimit({
      scope: 'classroom-create',
      request,
      identity: viewer.identity,
    })
    if (!limited.allowed) return apiRateLimitResponse(limited)

    const body = await parseJson<CreateClassroomBody>(request)
    const mode = body.mode === 'offline' ? 'offline' : 'online'
    const result = await createClassroom({
      title: body.title,
      hostName: body.name?.trim() || viewer.username || 'مربی',
      hostUsername: viewer.username,
      hostPlan: viewer.plan,
      clientId: body.clientId ?? null,
      mode,
      networkKey: mode === 'offline' ? classroomNetworkKeyFromRequest(request) : null,
    })
    try {
      await recordViewerIdentity(request, viewer, 'classroom')
    } catch (identityError: unknown) {
      console.warn('[identity] classroom link skipped', identityError)
    }
    return Response.json(result, {
      status: 201,
      headers: {
        'Cache-Control': 'no-store, max-age=0',
        'Set-Cookie': classroomTokenCookie(result.session.room.roomId, result.token),
      },
    })
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
