import type { ImportedGame } from './types'

function playedAtMs(value: string | null): number {
  if (!value) return 0
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? timestamp : 0
}

/**
 * Keeps the newest games, up to `limit`.
 *
 * chess.com publishes calendar months, not pages of N games. The API has to read a whole
 * month to get any of it, so the request's game count is enforced here rather than by the
 * provider. A missing timestamp sorts last: it is still a game, but it cannot claim to be
 * newer than one with a date.
 */
export function newestGames(games: ImportedGame[], limit: number): ImportedGame[] {
  const count = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0
  return [...games]
    .sort((a, b) => playedAtMs(b.playedAt) - playedAtMs(a.playedAt))
    .slice(0, count)
}
