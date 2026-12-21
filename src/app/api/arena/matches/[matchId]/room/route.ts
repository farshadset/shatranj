import { jsonResponse } from '@/lib/chess/http'
import { arenaErrorResponse } from '@/lib/arena/errors'
import { claimArenaRoom } from '@/lib/arena/service'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, props: { params: Promise<{ matchId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const result = await claimArenaRoom(request, params.matchId)
    return jsonResponse({ ok: true, ...result }, 200)
  } catch (error) {
    return arenaErrorResponse(error)
  }
}
