import { arenaErrorResponse } from '@/lib/arena/errors'
import { getArenaTimeline } from '@/lib/arena/timeline-service'
import { jsonResponse } from '@/lib/chess/http'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  try {
    return jsonResponse(await getArenaTimeline(), 200)
  } catch (error) {
    return arenaErrorResponse(error)
  }
}
