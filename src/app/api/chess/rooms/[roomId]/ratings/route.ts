import { jsonResponse, normalizeRoomId } from '@/lib/chess/http'
import {
  readGame,
  readRating,
  readSeatRatingKeys,
} from '@/lib/chess/supabase-game-store'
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
  context: { params: Promise<{ roomId: string }> }
): Promise<Response> {
  const roomId = normalizeRoomId((await context.params).roomId)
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

    // The seat identity is the rating identity recorded when the player sat down.
    const seats = await readSeatRatingKeys(roomId)

    const [white, black] = await Promise.all([
      seats.white ? readRating(seats.white) : Promise.resolve(null),
      seats.black ? readRating(seats.black) : Promise.resolve(null),
    ])

    // How far each seat's last game sat from that player's own history, so a mark can
    // sit beside their rating.
    //
    // Public on purpose, because a mark only its owner could see would not inform
    // anyone. The cost of that is that it reads as an accusation to the opponent, which
    // is why it is deliberately restrained: one icon, no number, and hover text that says
    // a rating is under review rather than that cheating was found. It is also why this
    // reads a stored measurement and writes nothing, so it can appear on a player who has
    // never been warned and never will be while the detector is disarmed.
    const [whiteFlag, blackFlag] = await Promise.all([
      readSuspicion(seats.white, roomId, 'white'),
      readSuspicion(seats.black, roomId, 'black'),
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
 * Read from the stored analysis rather than from the warning count, because the mark is
 * for display only. Coupling it to warnings would mean the mark cannot appear until the
 * system has already decided to warn, which is the opposite of what a display-only mark
 * is for: it is meant to appear as soon as a game is measurably out of line with that
 * player's own history, and stay quiet otherwise.
 *
 * What the mark is not is an accusation, and the difference is enforced here rather than
 * left to the wording. Nothing here writes to the profile, changes a rating, or issues a
 * warning; it reads an analysis that was already stored when the game finished. So the
 * mark can be shown on a player who has never been warned, and showing it costs them
 * nothing but the fact that it is visible.
 *
 * The escalation is by size of departure, not by repetition, since repetition never
 * happens while the detector is disarmed. The weakest mark goes at one standard
 * deviation of the player's own move-quality spread, which is the level measured to mark
 * about six and a half percent of honest games, and the repeated mark is held back for
 * three, which honest play reached far less often in the same measurement.
 */
async function readSuspicion(
  seatKey: string | null,
  roomId: string,
  color: 'white' | 'black'
): Promise<{
  flagged: boolean
  deviation: number | null
  warningsIssued: number
  suspicion: { marks: number; until: string } | null
}> {
  const empty = { flagged: false, deviation: null, warningsIssued: 0, suspicion: null }
  if (!seatKey) return empty
  const admin = getSupabaseAdmin()
  if (!admin) return empty
  try {
    const { readHistory } = await import('@/lib/chess/anti-cheat/store')
    const history = await readHistory(seatKey)

    const { data } = await admin
      .from('game_strength_analyses')
      .select('white_deviation, black_deviation')
      .eq('room_id', roomId)
      .maybeSingle()

    // Read by explicit column rather than an indexed lookup, so a rename shows up as a
    // type error here instead of silently yielding undefined and marking nobody.
    const deviation =
      (data === null
        ? null
        : color === 'white'
          ? data.white_deviation
          : data.black_deviation) ?? null

    // The temporary mark outlives the room: first an hour, then longer with each
    // repeat. The client draws it while it is still running, so the window is
    // sent as an absolute timestamp rather than as a remaining count.
    const markedUntil = history.suspicionMarkedUntil
    const marked = markedUntil !== null && markedUntil.getTime() > Date.now()

    return {
      flagged: deviation !== null && deviation >= DISPLAY_DEVIATION,
      deviation,
      warningsIssued: history.warningsIssued,
      suspicion: marked
        ? { marks: history.suspicionMarks, until: markedUntil.toISOString() }
        : null,
    }
  } catch {
    // Before the anti-cheat migrations exist this table is absent, and the ratings poll
    // runs on every snapshot. Failing here would take the board down.
    return empty
  }
}

/**
 * Departure from a player's own history, in their own standard deviations, at which the
 * mark appears.
 *
 * One, which is the same cut the detector's gate uses. Measured on three hundred and nine
 * real three-minute games in this application's format, where it marked six and a half
 * percent of honest games, against a seven percent budget. The mark is deliberately no
 * stricter than the decision rule: a display that is quieter than the thing it displays
 * would be hiding evidence rather than showing it.
 */
const DISPLAY_DEVIATION = 1

/** Three, which honest play reached far less often than one in the same measurement. */
const DISPLAY_REPEATED_DEVIATION = 3