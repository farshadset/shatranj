import { jsonResponse } from '@/lib/chess/http'
import { clubErrorResponse } from '@/lib/clubs/errors'
import { getWarState } from '@/lib/clubs/war'

export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  try {
    return jsonResponse(await getWarState(request), 200)
  } catch (error) {
    return clubErrorResponse(error)
  }
}
