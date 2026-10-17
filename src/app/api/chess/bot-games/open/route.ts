import { jsonResponse } from '@/lib/chess/http'
import { listOpenBotGames } from '@/lib/chess/supabase-game-store'

/**
 * This browser's unfinished games against the bot.
 *
 * A bot game has no clock, so a player who closes the tab in the middle of one has not
 * lost anything and the position is still there. This is how the ladder offers it back
 * rather than making them start again.
 *
 * Keyed on the client id rather than on a player id because `createRoom` mints a fresh
 * `randomUUID()` per room; the client id is the only identity that survives a reload.
 * It is a bearer-ish value only in the sense that it is a browser's own id: it is not a
 * secret, it cannot open a room (that takes a session token), and a caller can only
 * ever be shown its own games.
 */
export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  const clientId = (new URL(request.url).searchParams.get('clientId') ?? '').trim()
  if (!clientId) {
    return jsonResponse(
      { error: { code: 'CLIENT_ID_REQUIRED', message: 'clientId is required.' } },
      400
    )
  }

  try {
    const games = await listOpenBotGames(clientId)
    return jsonResponse({ games }, 200)
  } catch {
    // The ladder is a page of faces; a player who cannot be told what they were playing
    // can still start a game. This is not worth an error page.
    return jsonResponse({ games: [] }, 200)
  }
}
