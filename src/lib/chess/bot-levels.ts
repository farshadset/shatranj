export interface BotLevel {
  id: string
  label: string
  rating: number
  thinkTimeMs: number
  randomDelayMs: number
  blunderChance: number
  randomNoise: number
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

export const BOT_LEVELS: BotLevel[] = [
  {
    id: 'beginner',
    label: 'مبتدی',
    rating: 400,
    thinkTimeMs: 280,
    randomDelayMs: 180,
    blunderChance: 0.38,
    randomNoise: 260,
  },
  {
    id: 'easy',
    label: 'آسان',
    rating: 800,
    thinkTimeMs: 340,
    randomDelayMs: 200,
    blunderChance: 0.24,
    randomNoise: 160,
  },
  {
    id: 'medium',
    label: 'متوسط',
    rating: 1200,
    thinkTimeMs: 460,
    randomDelayMs: 220,
    blunderChance: 0.12,
    randomNoise: 90,
  },
  {
    id: 'hard',
    label: 'سخت',
    rating: 1600,
    thinkTimeMs: 580,
    randomDelayMs: 240,
    blunderChance: 0.05,
    randomNoise: 40,
  },
  {
    id: 'expert',
    label: 'استاد',
    rating: 2000,
    thinkTimeMs: 740,
    randomDelayMs: 280,
    blunderChance: 0.02,
    randomNoise: 18,
  },
]

export const DEFAULT_BOT_LEVEL_ID = 'medium'

export function getBotLevel(id: string): BotLevel {
  return BOT_LEVELS.find((level) => level.id === id) ?? BOT_LEVELS[2]
}