import { jsonResponse } from '@/lib/chess/http'
import { clubErrorResponse } from '@/lib/clubs/errors'
import { joinWarQueue, leaveWarQueue } from '@/lib/clubs/war'

export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as Record<string, unknown>
    const challengeId = String(body.challengeId ?? '')
    if (!challengeId) {
      return jsonResponse(
        { error: { code: 'INVALID_REQUEST', message: 'چالش انتخاب نشده است.' } },
        400,
      )
    }
    return jsonResponse(await joinWarQueue(request, challengeId), 200)
  } catch (error) {
    return clubErrorResponse(error)
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url)
    let challengeId = url.searchParams.get('challengeId') ?? ''
    if (!challengeId) {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
      challengeId = String(body.challengeId ?? '')
    }
    if (!challengeId) {
      return jsonResponse(
        { error: { code: 'INVALID_REQUEST', message: 'چالش انتخاب نشده است.' } },
        400,
      )
    }
    return jsonResponse(await leaveWarQueue(request, challengeId), 200)
  } catch (error) {
    return clubErrorResponse(error)
  }
}
