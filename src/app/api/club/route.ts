import { jsonResponse } from '@/lib/chess/http'
import { hubClubErrorResponse } from '@/lib/club-hub/errors'
import {
  createHubClub,
  getHubClubsOverview,
  resolveHubClubViewer,
} from '@/lib/club-hub/service'

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url)
    return jsonResponse(
      await getHubClubsOverview(request, url.searchParams.get('q') ?? ''),
      200,
    )
  } catch (error) {
    return hubClubErrorResponse(error)
  }
}

export async function POST(request: Request): Promise<Response> {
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
        club: await createHubClub(viewer, {
          name: body.name,
          tag: body.tag,
          description: body.description,
          emblem: body.emblem,
        }),
      },
      201,
    )
  } catch (error) {
    return hubClubErrorResponse(error)
  }
}
