import { createHmac } from 'node:crypto'

import { requireClassroomAccount } from '@/lib/classroom/auth'
import { peekClassroom, readClassroomToken } from '@/lib/classroom/classroom-service'
import { classroomErrorResponse, normalizeClassroomRoomId } from '@/lib/classroom/http'
import { apiRateLimitResponse, consumeApiRateLimit } from '@/lib/security/api-rate-limit'

export const dynamic = 'force-dynamic'

interface ClassroomRouteContext {
  params: Promise<{ roomId: string }>
}

/**
 * Short-lived TURN credentials for one classroom.
 *
 * The browser cannot be trusted with the coturn secret, and a static credential in
 * the bundle is a public relay for anyone who reads it. This route proves the caller
 * holds a seat in the room, then signs a timestamped username with the secret the
 * TURN server validates. When TURN is not configured it returns an empty list and
 * the call keeps using the free direct/STUN path.
 */
export async function GET(request: Request, props: ClassroomRouteContext): Promise<Response> {
  const params = await props.params;
  try {
    const roomId = normalizeClassroomRoomId(params.roomId)
    const viewer = await requireClassroomAccount(request)
    const token = readClassroomToken(request, roomId)
    const limited = consumeApiRateLimit({
      scope: 'classroom-turn',
      request,
      identity: token ? `classroom-token:${token}` : viewer.username,
    })
    if (!limited.allowed) return apiRateLimitResponse(limited)

    await peekClassroom(roomId, token, viewer.username)

    const secret = process.env.TURN_STATIC_AUTH_SECRET?.trim()
    const urls = (process.env.TURN_URLS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
    if (!secret || urls.length === 0) {
      return Response.json(
        { urls: [], ttl: 0 },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } },
      )
    }

    const configured = Number(process.env.TURN_CREDENTIAL_TTL_SECONDS)
    const ttl =
      Number.isFinite(configured) && configured >= 600 && configured <= 86_400
        ? Math.round(configured)
        : 14_400
    const username = `${Math.floor(Date.now() / 1000) + ttl}:${viewer.username}`
    const credential = createHmac('sha1', secret).update(username).digest('base64')

    return Response.json(
      { urls, username, credential, ttl },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } },
    )
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
