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

import { DEFAULT_MAIA_LEVEL_ID, MAIA_LEVELS } from './levels'

const BOT_LEVEL_STORAGE_KEY = 'realtime-chess-bot-level'

/** Falls back to the default for a missing, unreadable or unknown stored value. */
export function readPreferredMaiaLevel(): string {
  try {
    const stored = window.localStorage.getItem(BOT_LEVEL_STORAGE_KEY)?.trim()
    if (stored && MAIA_LEVELS.some((level) => level.id === stored)) return stored
  } catch {
    // Storage can be unavailable, e.g. in private browsing or when cookies are
    // blocked. A bot game is still perfectly playable without a remembered level.
  }
  return DEFAULT_MAIA_LEVEL_ID
}

export function rememberMaiaLevel(levelId: string): void {
  try {
    window.localStorage.setItem(BOT_LEVEL_STORAGE_KEY, levelId)
  } catch {
    // Nothing depends on the write succeeding; the default level is a fine answer.
  }
}