import { jsonResponse } from '@/lib/chess/http'
import { clubErrorResponse } from '@/lib/clubs/errors'
import {
  joinClub,
  leaveClub,
  resolveClubViewer,
} from '@/lib/clubs/service'

export const dynamic = 'force-dynamic'

export async function POST(
  request: Request,
  { params }: { params: { clubId: string } },
): Promise<Response> {
  try {
    const viewer = await resolveClubViewer(request, { required: true })
    if (!viewer) throw new Error('unreachable')
    return jsonResponse({ ok: true, club: await joinClub(viewer, params.clubId) }, 200)
  } catch (error) {
    return clubErrorResponse(error)
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: { clubId: string } },
): Promise<Response> {
  try {
    const viewer = await resolveClubViewer(request, { required: true })
    if (!viewer) throw new Error('unreachable')
    await leaveClub(viewer, params.clubId)
    return jsonResponse({ ok: true }, 200)
  } catch (error) {
    return clubErrorResponse(error)
  }
}
