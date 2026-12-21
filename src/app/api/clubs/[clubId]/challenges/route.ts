import { jsonResponse } from '@/lib/chess/http'
import { clubErrorResponse } from '@/lib/clubs/errors'
import {
  createClubChallenge,
  getClubChallengeInbox,
} from '@/lib/clubs/challenges-service'
import { resolveClubViewer } from '@/lib/clubs/service'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, props: { params: Promise<{ clubId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const viewer = await resolveClubViewer(request, { required: true })
    if (!viewer) throw new Error('unreachable')
    return jsonResponse(await getClubChallengeInbox(viewer, params.clubId), 200)
  } catch (error) {
    return clubErrorResponse(error)
  }
}

export async function POST(request: Request, props: { params: Promise<{ clubId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const viewer = await resolveClubViewer(request, { required: true })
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
    const result = await createClubChallenge(viewer, params.clubId, {
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      timeControl: body.timeControl,
      description: body.description,
    })
    return jsonResponse({ ok: true, challenge: result.challenge }, 201)
  } catch (error) {
    return clubErrorResponse(error)
  }
}
