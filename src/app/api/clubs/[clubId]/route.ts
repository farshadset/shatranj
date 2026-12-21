import { jsonResponse } from '@/lib/chess/http'
import { clubErrorResponse } from '@/lib/clubs/errors'
import { getOnlineMemberCount } from '@/lib/clubs/presence'
import {
  disbandClub,
  getClubDetail,
  resolveClubViewer,
  updateClub,
} from '@/lib/clubs/service'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, props: { params: Promise<{ clubId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const viewer = await resolveClubViewer(request, { required: false })
    const club = await getClubDetail(params.clubId, viewer)
    const onlineMemberCount = await getOnlineMemberCount(
      club,
      viewer?.username ?? null,
    )
    return jsonResponse(
      {
        club:
          onlineMemberCount === null
            ? club
            : { ...club, onlineMemberCount },
        viewer: viewer
          ? { username: viewer.username, profileId: viewer.profileId }
          : null,
      },
      200,
    )
  } catch (error) {
    return clubErrorResponse(error)
  }
}

export async function PATCH(request: Request, props: { params: Promise<{ clubId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const viewer = await resolveClubViewer(request, { required: true })
    if (!viewer) throw new Error('unreachable')
    const body = (await request.json()) as Record<string, unknown>
    return jsonResponse(
      {
        ok: true,
        club: await updateClub(viewer, params.clubId, {
          name: body.name,
          tag: body.tag,
          description: body.description,
          emblem: body.emblem,
        }),
      },
      200,
    )
  } catch (error) {
    return clubErrorResponse(error)
  }
}

export async function DELETE(request: Request, props: { params: Promise<{ clubId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const viewer = await resolveClubViewer(request, { required: true })
    if (!viewer) throw new Error('unreachable')
    await disbandClub(viewer, params.clubId)
    return jsonResponse({ ok: true }, 200)
  } catch (error) {
    return clubErrorResponse(error)
  }
}
