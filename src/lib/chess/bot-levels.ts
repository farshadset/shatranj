export interface BotLevel {
  id: string
  label: string
  rating: number
  thinkTimeMs: number
}

/**
 * The offline room's opponent preference, shared with the ladder's offline link:
 * choosing a rung there should hand the offline board the nearest strength rather
 * than starting every offline game at the default.
 */
export const OFFLINE_BOT_LEVEL_STORAGE_KEY = 'offline-chess-bot-level'

/**
 * Set by the ladder when an offline rung is clicked. The offline room consumes it
 * once and starts a fresh game at that strength instead of resuming the saved one;
 * the plain offline link leaves it unset so the saved game comes back.
 */
export const OFFLINE_NEW_GAME_STORAGE_KEY = 'offline-chess-new-game'

/**
 * The offline room's levels. A level's rating is the same number the online
 * ladder uses for that strength, so the offline room resolves the engine from
 * the ladder: 400 is the scripted beginner, 800–1600 are Maia, 2000 is Stockfish.
 * `thinkTimeMs` is only the pause before the bot moves; the engine does the rest.
 */
export const BOT_LEVELS: BotLevel[] = [
  { id: 'beginner', label: 'مبتدی', rating: 400, thinkTimeMs: 280 },
  { id: 'easy', label: 'آسان', rating: 800, thinkTimeMs: 340 },
  { id: 'medium', label: 'متوسط', rating: 1200, thinkTimeMs: 460 },
  { id: 'hard', label: 'سخت', rating: 1600, thinkTimeMs: 580 },
  { id: 'expert', label: 'استاد', rating: 2000, thinkTimeMs: 740 },
]

export const DEFAULT_BOT_LEVEL_ID = 'medium'

export function getBotLevel(id: string): BotLevel {
  return BOT_LEVELS.find((level) => level.id === id) ?? BOT_LEVELS[2]
}