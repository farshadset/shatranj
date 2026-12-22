import { jsonResponse } from '@/lib/chess/http'
import { hubClubErrorResponse } from '@/lib/club-hub/errors'
import {
  deleteHubClub,
  resolveHubClubViewer,
  updateHubClub,
} from '@/lib/club-hub/service'

export const dynamic = 'force-dynamic'

export async function PATCH(
  request: Request,
  props: { params: Promise<{ clubId: string }> },
): Promise<Response> {
  const params = await props.params
  try {
    const viewer = await resolveHubClubViewer(request, { required: true })
    if (!viewer) throw new Error('unreachable')
    let body: Record<string, unknown>
    try {
      body = (await request.json()) as Record<string, unknown>
    } catch {
      return jsonResponse(
        { error: { code: 'INVALID_BODY', message: 'درخواست نامعتبر است.' } },
        400,
      )
    }
    return jsonResponse(
      {
        ok: true,
        club: await updateHubClub(viewer, params.clubId, {
          name: body.name,
          tag: body.tag,
          description: body.description,
          emblem: body.emblem,
        }),
      },
      200,
    )
  } catch (error) {
    return hubClubErrorResponse(error)
  }
}

export async function DELETE(
  request: Request,
  props: { params: Promise<{ clubId: string }> },
): Promise<Response> {
  const params = await props.params
  try {
    const viewer = await resolveHubClubViewer(request, { required: true })
    if (!viewer) throw new Error('unreachable')
    await deleteHubClub(viewer, params.clubId)
    return jsonResponse({ ok: true }, 200)
  } catch (error) {
    return hubClubErrorResponse(error)
  }
}
