/**
 * The clock as it is drawn.
 *
 * One formatter rather than the four copies this used to have, because the four had
 * drifted: two of them grew an hours branch and two did not, so the same remaining time
 * was written two different ways depending on which component happened to render it.
 *
 * The unit is chosen by how much is left, not by how long the game is. A correspondence
 * clock that has barely been touched still has days on it, and `168:00:00` is a number
 * nobody reads at a glance; `3d 04:12:00` is. So a day or more gets days, an hour or
 * more gets hours, and below that the clock drops into the two shapes a player actually
 * watches — centiseconds while it is nearly gone, minutes and seconds while it is not.
 */

const SECOND_MS = 1000
const MINUTE_MS = 60 * SECOND_MS
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatClock(ms: number): string {
  const clampedMs = Math.max(0, Math.floor(ms))
  const totalSeconds = Math.floor(clampedMs / SECOND_MS)
  const seconds = totalSeconds % 60
  const minutes = Math.floor(totalSeconds / 60)
  const minutesRemainder = minutes % 60
  const hours = Math.floor(minutes / 60)
  const centiseconds = Math.floor((clampedMs % SECOND_MS) / 10)

  if (totalSeconds * SECOND_MS >= DAY_MS) {
    const days = Math.floor(hours / 24)
    return `${days}d ${pad(hours % 24)}:${pad(minutesRemainder)}:${pad(seconds)}`
  }
  if (minutes >= 60) {
    return `${pad(hours)}:${pad(minutesRemainder)}:${pad(seconds)}`
  }
  if (minutes < 1) {
    return `${pad(seconds)}.${pad(centiseconds)}`
  }
  return `${pad(minutes)}:${pad(seconds)}`
}