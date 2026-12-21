import { jsonResponse } from '@/lib/chess/http'
import { hubClubErrorResponse } from '@/lib/club-hub/errors'
import { joinHubClub, resolveHubClubViewer } from '@/lib/club-hub/service'

export const dynamic = 'force-dynamic'

export async function POST(
  request: Request,
  { params }: { params: { clubId: string } },
): Promise<Response> {
  try {
    const viewer = await resolveHubClubViewer(request, { required: true })
    if (!viewer) throw new Error('unreachable')
    return jsonResponse(
      { ok: true, club: await joinHubClub(viewer, params.clubId) },
      200,
    )
  } catch (error) {
    return hubClubErrorResponse(error)
  }
}
