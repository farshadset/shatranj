import { jsonResponse } from '@/lib/chess/http'
import { clubErrorResponse } from '@/lib/clubs/errors'
import { claimWarRoom } from '@/lib/clubs/war'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, props: { params: Promise<{ matchId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const result = await claimWarRoom(request, params.matchId)
    return jsonResponse({ ok: true, ...result }, 200)
  } catch (error) {
    return clubErrorResponse(error)
  }
}
