import { jsonResponse, normalizeRoomId } from '@/lib/chess/http'
import { readGame, readRating } from '@/lib/chess/supabase-game-store'
import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

// A rating changes the moment a game finishes. Without this the response is
// statically cached and the result screen keeps showing the pre-game number,
// which is how this route served a stale 2000 after the player had already won.
export const dynamic = 'force-dynamic'

/**
 * Both seats' current ratings, so the room shows real numbers instead of a fixed
 * "+3". The client keeps the values it saw before the game started and subtracts,
 * which is how it shows the change without a second endpoint.
 *
 * Reads only. It deliberately does not require a session token: a spectator
 * seeing the ratings of a public game is not a leak, and the room page loads
 * this on every snapshot poll.
 */
export async function GET(
  _request: Request,
  context: { params: { roomId: string } }
): Promise<Response> {
  const roomId = normalizeRoomId(context.params.roomId)
  if (!roomId) {
    return jsonResponse({ error: { code: 'INVALID_ROOM', message: 'roomId is required.' } }, 400)
  }
  if (!getSupabaseAdmin()) {
    return jsonResponse({ white: null, black: null }, 200)
  }

  try {
    const game = await readGame(roomId)
    if (!game) {
      return jsonResponse({ error: { code: 'ROOM_NOT_FOUND', message: 'Room not found.' } }, 404)
    }

    // The seat identity is the client id recorded when the player sat down.
    const seats = await readSeatIdentities(roomId)

    const [white, black] = await Promise.all([
      seats.white ? readRating(seats.white) : Promise.resolve(null),
      seats.black ? readRating(seats.black) : Promise.resolve(null),
    ])

    // Whether each seat has been warned, so a question mark can sit beside their
    // rating.
    //
    // This is public on purpose, which is the reason the marker is behind the
    // calibration gate rather than behind a settings flag alone: a question mark
    // next to someone's rating is an accusation the opponent reads. The gate means
    // it cannot appear until there is measured evidence that the detector does not
    // fire on honest play.
    const [whiteFlag, blackFlag] = await Promise.all([
      readSuspicion(seats.white),
      readSuspicion(seats.black),
    ])

    return jsonResponse(
      {
        white: white
          ? { rating: white.rating, gamesPlayed: white.gamesPlayed, ...whiteFlag }
          : null,
        black: black
          ? { rating: black.rating, gamesPlayed: black.gamesPlayed, ...blackFlag }
          : null,
      },
      200
    )
  } catch (error) {
    // A missing table or function (migration not applied yet) must not break the
    // board, so degrade to "ratings unavailable" rather than failing the poll.
    console.warn('[ratings] read failed for room', roomId, error)
    return jsonResponse({ white: null, black: null }, 200)
  }
}

/**
 * Whether to show a question mark beside a seat's rating.
 *
 * Only ever true once at least one warning has actually been issued, so a player
 * with a high suspicion score but no warning against them shows nothing. The score
 * alone is not enough: it is produced by thresholds that are still being calibrated,
 * while a warning is a record that the decision path reached its conclusion.
 */
async function readSuspicion(
  seatKey: string | null
): Promise<{ flagged: boolean; warningsIssued: number }> {
  const empty = { flagged: false, warningsIssued: 0 }
  if (!seatKey) return empty
  const admin = getSupabaseAdmin()
  if (!admin) return empty
  try {
    const { readHistory } = await import('@/lib/chess/anti-cheat/store')
    const history = await readHistory(seatKey)
    return {
      flagged: history.warningsIssued > 0,
      warningsIssued: history.warningsIssued,
    }
  } catch {
    // Before the anti-cheat migrations exist this table is absent, and the ratings
    // poll runs on every snapshot. Failing here would take the board down.
    return empty
  }
}

async function readSeatIdentities(
  roomId: string
): Promise<{ white: string | null; black: string | null }> {
  const admin = getSupabaseAdmin()
  if (!admin) return { white: null, black: null }
  const { data } = await admin
    .from('game_sessions')
    .select('color, client_id')
    .eq('room_id', roomId)
  const rows = (data ?? []) as Array<{ color: string | null; client_id: string | null }>
  const pick = (color: 'white' | 'black') => {
    const raw = rows.find((row) => row.color === color)?.client_id?.trim()
    if (!raw) return null
    return raw.startsWith('u:') || raw.startsWith('g:') ? raw : `g:${raw}`
  }
  return { white: pick('white'), black: pick('black') }
}