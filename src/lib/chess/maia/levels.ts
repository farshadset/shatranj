/**
 * What Maia's own callers still need, derived from the bot ladder.
 *
 * Kept apart from the inference code on purpose. A route handler needs the default
 * rating and the bot's name marker in order to seat a game, and it must not pull in
 * the ONNX runtime to get them: that would put a browser inference library into the
 * server bundle for the sake of two constants.
 *
 * The levels themselves are not here. They are the Maia half of `bot-ladder.ts`,
 * which is also what the picker renders and what the room stores, so a second list
 * here could only ever disagree with it.
 */

import {
  BOT_OPPONENT_MARKER,
  DEFAULT_BOT_TIER,
  getBotTier,
} from '../bot-ladder'

/**
 * The rating used when a game carries no stored strength.
 *
 * Only reachable for a room created before strengths were persisted. It is the
 * default rung's rating, and it is also what every one of those rooms was actually
 * played at, so falling back to it continues the game as it would have been played
 * rather than silently changing the opponent's strength.
 */
export const DEFAULT_MAIA_RATING = DEFAULT_BOT_TIER.rating

/** How the bot appears on the opponent's bar. It is labelled, never disguised. */
export const MAIA_OPPONENT_NAME = BOT_OPPONENT_MARKER

/**
 * The level for a stored id, for callers that still speak in Maia levels.
 *
 * Routed through the ladder, so a rung keeps its name and its rating in one place.
 * A room written before the ladder existed carries an id the ladder no longer
 * lists, and the ladder knows those.
 */
export const getMaiaLevel = (levelId: string | null | undefined) => {
  const tier = getBotTier(levelId)
  return { id: tier.id, label: tier.label, rating: tier.rating }
}