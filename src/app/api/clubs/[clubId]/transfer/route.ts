import { jsonResponse } from '@/lib/chess/http'
import { clubErrorResponse } from '@/lib/clubs/errors'
import {
  resolveClubViewer,
  transferClubLeadership,
} from '@/lib/clubs/service'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, props: { params: Promise<{ clubId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const viewer = await resolveClubViewer(request, { required: true })
    if (!viewer) throw new Error('unreachable')
    const body = (await request.json()) as Record<string, unknown>
    await transferClubLeadership(
      viewer,
      params.clubId,
      String(body.targetProfileId ?? ''),
    )
    return jsonResponse({ ok: true }, 200)
  } catch (error) {
    return clubErrorResponse(error)
  }
}
