import { jsonResponse } from '@/lib/chess/http'
import { clubErrorResponse } from '@/lib/clubs/errors'
import { getViewerClubId } from '@/lib/clubs/service'

export const dynamic = 'force-dynamic'

/**
 * Where the navigation's «باشگاه» item should send this viewer.
 *
 * A member gets their club's id; a visitor, or a signed-in player without a club,
 * gets null and the item opens the public list.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    return jsonResponse({ clubId: await getViewerClubId(request) }, 200)
  } catch (error) {
    return clubErrorResponse(error)
  }
}
