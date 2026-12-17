/**
 * Remembers which strength the player last picked against the bot.
 *
 * Separate from levels.ts on purpose. That module is imported by the server to seat
 * a bot game and must stay free of anything browser-only, whereas this one is
 * nothing but localStorage. Keeping them apart means a level list can be read from a
 * route handler without dragging storage access into the server bundle.
 *
 * The level is a preference rather than something carried in the URL: the waiting room
 * offers "play the bot" as a way out of a search that has found nobody, and at that
 * point the player should get the strength they already chose rather than being asked
 * to choose again.
 */

import { BOT_TIERS, DEFAULT_BOT_TIER_ID, getBotTier } from '../bot-ladder'

const BOT_LEVEL_STORAGE_KEY = 'realtime-chess-bot-level'

/**
 * Falls back to the default for a missing, unreadable or unknown stored value.
 *
 * Validated against the whole ladder rather than against Maia's share of it,
 * because a remembered strength can now be any rung: the bottom of the ladder is
 * played by the scripted heuristic, and a player who chose 300 must still be
 * given 300.
 */
export function readPreferredMaiaLevel(): string {
  try {
    const stored = window.localStorage.getItem(BOT_LEVEL_STORAGE_KEY)?.trim()
    if (stored && BOT_TIERS.some((tier) => tier.id === stored)) return stored
  } catch {
    // Storage can be unavailable, e.g. in private browsing or when cookies are
    // blocked. A bot game is still perfectly playable without a remembered level.
  }
  return DEFAULT_BOT_TIER_ID
}

export function rememberMaiaLevel(levelId: string): void {
  try {
    // Only rungs that can actually be played are written. A room can be seated from
    // a stored id that the ladder no longer offers, and recording it again would
    // make the player re-pick something the picker will not let them start.
    const tier = getBotTier(levelId)
    window.localStorage.setItem(BOT_LEVEL_STORAGE_KEY, tier.id)
  } catch {
    // Nothing depends on the write succeeding; the default level is a fine answer.
  }
}