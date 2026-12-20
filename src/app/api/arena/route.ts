import { jsonResponse } from '@/lib/chess/http'
import { arenaErrorResponse } from '@/lib/arena/errors'
import { getArenaState } from '@/lib/arena/service'

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url)
    return jsonResponse(await getArenaState(request, url.searchParams.get('arenaId')), 200)
  } catch (error) {
    return arenaErrorResponse(error)
  }
}
