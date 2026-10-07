/**
 * The bot's strength levels and identity.
 *
 * Kept apart from the inference code on purpose. The server needs the level names
 * and the opponent's display name in order to seat a bot game, and it must not pull
 * in the ONNX runtime to get them: that would put a browser inference library into
 * the server bundle for the sake of two constants.
 *
 * Maia takes a rating as an input, so one model covers every level.
 */

export interface MaiaLevel {
  id: string
  label: string
  rating: number
}

/**
 * The band is deliberately kept inside what the model was trained on, roughly 1100 to
 * 1900. Below that it has no idea what such a player looks like and starts playing
 * like a club player, which would be a worse experience than not offering the level.
 */
export const MAIA_LEVELS: MaiaLevel[] = [
  { id: 'novice', label: 'تازه‌کار', rating: 1100 },
  { id: 'beginner', label: 'مبتدی', rating: 1300 },
  { id: 'casual', label: 'آسان', rating: 1500 },
  { id: 'club', label: 'متوسط', rating: 1700 },
  { id: 'strong', label: 'قوی', rating: 1900 },
]

export const DEFAULT_MAIA_LEVEL_ID = 'casual'

/**
 * The rating used when a game carries no stored strength.
 *
 * Only reachable for a room created before strengths were persisted. It is the
 * default level's rating, and it is also what every one of those rooms was
 * actually played at, so falling back to it continues the game as it would have
 * been played rather than silently changing the opponent's strength.
 */
export const getMaiaLevel = (levelId: string | null | undefined): MaiaLevel =>
  MAIA_LEVELS.find((level) => level.id === levelId) ?? MAIA_LEVELS[2]

/**
 * A function declaration rather than a const, because the default rating below
 * calls it while the module is still initialising: an arrow function assigned to
 * a const would not be defined yet at that point.
 */
function getDefaultLevelRating(): number {
  const level = MAIA_LEVELS.find((entry) => entry.id === DEFAULT_MAIA_LEVEL_ID)
  return level?.rating ?? 1500
}

export const DEFAULT_MAIA_RATING = getDefaultLevelRating()

/** How the bot appears on the opponent's bar. It is labelled, never disguised. */
export const MAIA_OPPONENT_NAME = 'ربات شطرنج'
