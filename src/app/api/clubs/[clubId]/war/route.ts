import { jsonResponse } from '@/lib/chess/http'
import { clubErrorResponse } from '@/lib/clubs/errors'
import {
  resolveClubViewer,
  setClubWarEnabled,
} from '@/lib/clubs/service'

export const dynamic = 'force-dynamic'

export async function PUT(request: Request, props: { params: Promise<{ clubId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const viewer = await resolveClubViewer(request, { required: true })
    if (!viewer) throw new Error('unreachable')
    const body = (await request.json()) as Record<string, unknown>
    await setClubWarEnabled(viewer, params.clubId, body.enabled === true)
    return jsonResponse({ ok: true }, 200)
  } catch (error) {
    return clubErrorResponse(error)
  }
}
