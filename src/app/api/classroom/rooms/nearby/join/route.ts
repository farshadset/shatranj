import {
  classroomNetworkKeyFromRequest,
  findNearbyClassroom,
  joinClassroom,
} from '@/lib/classroom/classroom-service'
import { classroomErrorResponse } from '@/lib/classroom/http'
import { ChessApiError } from '@/lib/chess/api-error'
import { parseJson } from '@/lib/chess/http'

export const dynamic = 'force-dynamic'

interface JoinNearbyBody {
  name?: string
  clientId?: string
}

/**
 * Finds the open in-person room that the host is still running on this network.
 *
 * The room id is never typed by the student: the same Wi-Fi is the shared secret,
 * reduced to a hash of the requesting address. If several rooms exist, the newest
 * one whose host is still polling wins.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<JoinNearbyBody>(request)
    const room = await findNearbyClassroom(classroomNetworkKeyFromRequest(request))
    if (!room) {
      throw new ChessApiError(
        404,
        'CLASSROOM_NEARBY_NOT_FOUND',
        'کلاسی روی این شبکه پیدا نشد. مطمئن شوید به وای‌فای مشترک با مربی وصل هستید یا QR کلاس را اسکن کنید.',
      )
    }
    const result = await joinClassroom(room.room_id, {
      name: body.name,
      clientId: body.clientId ?? null,
    })
    return Response.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    })
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
