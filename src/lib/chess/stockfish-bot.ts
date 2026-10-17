/**
 * The engine half of the bot ladder: turning a rung into search settings.
 *
 * The ladder hands a rating to `scripted` below 1100 and to Maia up to 1900, and
 * this module covers everything above that, where a real engine plays.
 *
 * ## What a rung above 1900 is and is not
 *
 * It is a real search at a reduced strength, and it is honest about the
 * search: stronger rungs search longer and deeper, and the top of the ladder
 * runs the engine unrestricted because Stockfish's own strength limit stops at
 * 3190 and a rung at 3800 has to mean "no limit at all".
 *
 * It is not a human of that rating. `UCI_Elo` decides how often the engine finds
 * the move it calculated, which is a good model of a strong human's accuracy and
 * a poor model of everything else: an engine at 2000 still never hangs a queen
 * for free, never blunders a fork it has seen, and never opens with a move no
 * titled player would consider. Nothing in this file can fix that — it is a
 * property of using an engine as a player. A rung named after a real player is
 * therefore a claim about search strength only, and the picker says the FIDE
 * number beside the name so the two are not read as the same thing.
 *
 * ## Where the numbers come from
 *
 * The bands below are the engine's own trade between depth and time, written out
 * rather than fitted, so that a rung can be moved and its cost read off directly.
 * The 2000–2500 band is deliberately shallow: a search that takes longer starts
 * converting the opponent's rating into a clock problem, and a rung that loses on
 * time is not playing at 2000, it is failing.
 */

import { suggestEngineMove, type EngineMoveOptions } from '../chess/anti-cheat/engine'

/**
 * Stockfish's `UCI_Elo` range.
 *
 * Below the floor the engine clamps and silently plays at 1320 whatever it is
 * told, so a rung under it would be a lie by a couple of hundred points. Above
 * the ceiling the limit has to be switched off instead, because there is nothing
 * to ask for: the engine is simply run at full strength.
 */
const ELO_FLOOR = 1320
const ELO_CEILING = 3190

interface Band {
  /** Highest rung this band covers. */
  upTo: number
  depth: number
  movetimeMs: number
}

/**
 * Ordered from weakest rung to strongest.
 *
 * The first band that covers a rating wins, so the bands are a partition rather
 * than a scale: a rung is looked up, not interpolated. Interpolation would look
 * tidier and would hide the fact that the settings change in steps because the
 * trade between depth and time does.
 */
const BANDS: Band[] = [
  // Club strength. Fast enough that the rung is decided by play rather than by
  // whether the engine finished its search before the clock ran out.
  { upTo: 2500, depth: 7, movetimeMs: 120 },
  // Master strength. The first band where a deeper search changes what the
  // engine actually plays rather than just how sure it is of the same move.
  { upTo: 2900, depth: 9, movetimeMs: 260 },
  // Super grandmaster and above, still under the engine's own ceiling.
  { upTo: 3190, depth: 11, movetimeMs: 500 },
  // Past the ceiling. No strength limit and a deeper search, which is the only
  // thing left that separates one rung from the next.
  { upTo: 3400, depth: 12, movetimeMs: 800 },
  { upTo: Infinity, depth: 14, movetimeMs: 1200 },
]

/**
 * The settings for a rung.
 *
 * `elo` is the rung itself wherever the engine will take it, so the number the
 * player chose is the number the engine is told — which is the whole point of
 * showing it. Above the ceiling the limit is dropped rather than the number being
 * clamped to 3190 and left looking like a strength it does not have.
 */
export function engineOptionsForRating(rating: number): EngineMoveOptions {
  const band = BANDS.find((entry) => rating <= entry.upTo) ?? BANDS[BANDS.length - 1]
  const withinEngineRange = rating >= ELO_FLOOR && rating <= ELO_CEILING
  return {
    elo: withinEngineRange ? rating : null,
    depth: band.depth,
    movetimeMs: band.movetimeMs,
  }
}

/**
 * The engine's move for a rung, as UCI, or null when it had none to offer.
 *
 * Null is returned rather than thrown for a position with no legal move, because
 * that is a finished game rather than a failure; an engine that cannot be reached
 * at all rejects, and the caller treats that as the bot being unavailable.
 */
export function suggestStockfishBotMove(fen: string, rating: number): Promise<string | null> {
  return suggestEngineMove(fen, engineOptionsForRating(rating))
}