import {
  classroomNetworkKeyFromRequest,
  createClassroom,
} from '@/lib/classroom/classroom-service'
import { classroomErrorResponse } from '@/lib/classroom/http'
import { parseJson } from '@/lib/chess/http'
import { resolveViewer } from '@/lib/plans/entitlements'

interface CreateClassroomBody {
  title?: string
  name?: string
  clientId?: string
  mode?: 'online' | 'offline'
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJson<CreateClassroomBody>(request)
    const viewer = await resolveViewer(request, { clientId: body.clientId ?? null })
    const mode = body.mode === 'offline' ? 'offline' : 'online'
    const result = await createClassroom({
      title: body.title,
      hostName: body.name?.trim() || viewer.username || 'مربی',
      hostUsername: viewer.username,
      hostPlan: viewer.plan,
      clientId: viewer.clientId ?? body.clientId ?? null,
      mode,
      networkKey: mode === 'offline' ? classroomNetworkKeyFromRequest(request) : null,
    })
    return Response.json(result, {
      status: 201,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    })
  } catch (error: unknown) {
    return classroomErrorResponse(error)
  }
}
