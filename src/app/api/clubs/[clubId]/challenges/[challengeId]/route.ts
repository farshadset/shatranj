import { jsonResponse } from '@/lib/chess/http'
import { clubErrorResponse } from '@/lib/clubs/errors'
import { respondClubChallenge } from '@/lib/clubs/challenges-service'
import { resolveClubViewer } from '@/lib/clubs/service'

export const dynamic = 'force-dynamic'

export async function PATCH(
  request: Request,
  props: { params: Promise<{ clubId: string; challengeId: string }> }
): Promise<Response> {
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
    const result = await respondClubChallenge(
      viewer,
      params.clubId,
      params.challengeId,
      body.action,
    )
    return jsonResponse({ ok: true, ...result }, 200)
  } catch (error) {
    return clubErrorResponse(error)
  }
}
