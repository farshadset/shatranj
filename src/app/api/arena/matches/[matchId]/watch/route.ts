import { jsonResponse } from '@/lib/chess/http'
import { arenaErrorResponse } from '@/lib/arena/errors'
import { watchArenaMatch } from '@/lib/arena/service'

export const dynamic = 'force-dynamic'

export async function POST(_request: Request, props: { params: Promise<{ matchId: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const result = await watchArenaMatch(params.matchId)
    return jsonResponse(result, 200)
  } catch (error) {
    return arenaErrorResponse(error)
  }
}
