/**
 * The engine half of the bot ladder: turning a rung into search settings.
 *
 * The ladder hands a rating to `scripted` below 1100 and to Maia up to 1900, and
 * this module covers everything above that, where a real engine plays.
 *
 * The numbers themselves — the bands and the engine's own Elo range — live in
 * `engine-protocol.ts` now, because the browser runs this opponent through a Web
 * Worker with the very same settings and a second table there would drift from
 * this one. What stays here is the server call.
 */

import { suggestEngineMove } from './anti-cheat/engine'
import { engineOptionsForRating, type EngineMoveOptions } from './anti-cheat/engine-protocol'

export { engineOptionsForRating } from './anti-cheat/engine-protocol'
export type { EngineMoveOptions } from './anti-cheat/engine-protocol'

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
