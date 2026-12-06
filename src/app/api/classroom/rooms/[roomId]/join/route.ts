import { joinClassroom, readClassroomToken } from '@/lib/classroom/classroom-service'
import { classroomErrorResponse, normalizeClassroomRoomId } from '@/lib/classroom/http'
import { parseJson } from '@/lib/chess/http'

interface JoinClassroomBody {
  name?: string
  clientId?: string
}

export async function POST(
  request: Request,
  { params }: { params: { roomId: string } },
): Promise<Response> {
  try {
    const roomId = normalizeClassroomRoomId(params.roomId)
    const body = await parseJson<JoinClassroomBody>(request)
    const result = await joinClassroom(roomId, {
      name: body.name,
      token: readClassroomToken(request),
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
