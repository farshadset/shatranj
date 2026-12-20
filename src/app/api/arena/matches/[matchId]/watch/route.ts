import { jsonResponse } from '@/lib/chess/http'
import { arenaErrorResponse } from '@/lib/arena/errors'
import { watchArenaMatch } from '@/lib/arena/service'

export const dynamic = 'force-dynamic'

export async function POST(
  _request: Request,
  { params }: { params: { matchId: string } },
): Promise<Response> {
  try {
    const result = await watchArenaMatch(params.matchId)
    return jsonResponse(result, 200)
  } catch (error) {
    return arenaErrorResponse(error)
  }
}
