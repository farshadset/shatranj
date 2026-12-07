import {
  classroomNetworkKeyFromRequest,
  findNearbyClassroom,
} from '@/lib/classroom/classroom-service'
import { requireClassroomAccount } from '@/lib/classroom/auth'
import { classroomErrorResponse } from '@/lib/classroom/http'

export const dynamic = 'force-dynamic'

/**
 * Names the in-person room this network can join, without joining it.
 *
 * The student's browser checks whether it already holds a token for that room before
 * asking to join, so returning to the lobby does not mint a second participant with
 * a numbered name.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    await requireClassroomAccount(request)
    const room = await findNearbyClassroom(classroomNetworkKeyFromRequest(request))
    return Response.json(
      {
        room: room
          ? { roomId: room.room_id, title: room.title, hostName: room.host_name }
          : null,
      },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } },
    )
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
