import {
  assertClassroomParticipant,
  readClassroomToken,
} from '@/lib/classroom/classroom-service'
import { classroomErrorResponse, normalizeClassroomRoomId } from '@/lib/classroom/http'
import { waitForRoomChange } from '@/lib/chess/realtime-notify'

export const dynamic = 'force-dynamic'

const WAIT_MS = 15_000

/**
 * The classroom doorbell.
 *
 * Same shape as the chess room's held request: it carries no state, only the fact
 * that something changed, and the client answers by asking the authenticated
 * snapshot route with its own token. The participant is checked before the request
 * is held, so a stranger cannot keep a waiter alive.
 */
export async function GET(
  request: Request,
  { params }: { params: { roomId: string } },
): Promise<Response> {
  try {
    const roomId = normalizeClassroomRoomId(params.roomId)
    const token = readClassroomToken(request)
    await assertClassroomParticipant(roomId, token)
    const changed = await waitForRoomChange(`classroom:${roomId}`, WAIT_MS, request.signal)
    return Response.json(
      { changed },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } },
    )
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
