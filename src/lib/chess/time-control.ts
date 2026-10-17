/**
 * How a time control is written when a person has to read it off a screen.
 *
 * The site's clocks are stored in milliseconds because a clock is arithmetic, but a
 * lobby row is a sentence a stranger reads before clicking it: the number has to say
 * what kind of game it is, not just how large it is. `10080+0` says nothing at all —
 * it needs a reader to do the division and remember what a day is — so a control of a
 * day or more is written the way it is said.
 */

import { toPersianDigits } from '@/lib/news/format'

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

/** From here up, a control is counted in days rather than in minutes. */
export const CORRESPONDENCE_MINIMUM_MS = DAY_MS

/**
 * The longest clock a room may be given, in minutes.
 *
 * Fourteen days, because that is the longest correspondence pool on offer. It is also
 * the practical ceiling rather than a chosen one: `time_control_ms` is a 32-bit integer,
 * so a clock above roughly 24.8 days would not fit in the column it is stored in and
 * would fail the write rather than the check.
 *
 * Read rather than written out at each place that needs it, because the check, the
 * sliders and the room that hands its own clock back to this endpoint all have to agree
 * on the same number. A room created at the top of the range that is then replayed into
 * a new room has to be re-offered here unchanged.
 */
export const MAX_TIME_CONTROL_MINUTES = 14 * 24 * 60

/**
 * Whether a time control is a correspondence one.
 *
 * Read from the clock rather than from the game's flag: this is used in places that
 * only have the control in hand — a lobby row, a room snapshot — and the number is the
 * thing that decides how it is written anyway.
 */
export function isCorrespondenceTimeControlMs(timeControlMs: number): boolean {
  return timeControlMs >= CORRESPONDENCE_MINIMUM_MS
}

/**
 * The control as the lobby writes it: `10+2` up to a day, and `۷ روز` above one.
 *
 * The two halves are written differently on purpose. `10+2` is the notation every
 * ladder on the site is drawn in, so it is kept exactly as it is for every control
 * that fits — Latin digits included, because that is what a time control is written in
 * everywhere else on chess. A number of days is not that notation: it has no increment
 * to show and no ladder that runs to a thousand, so it is written out as Persian with
 * Persian digits, because it is now a phrase rather than a code.
 */
export function formatLobbyTimeControl(timeControlMs: number, incrementMs: number): string {
  if (isCorrespondenceTimeControlMs(timeControlMs)) {
    const days = Math.round(timeControlMs / DAY_MS)
    return `${toPersianDigits(String(days))} روز`
  }
  const minutes = Math.round(timeControlMs / MINUTE_MS)
  const seconds = Math.round(incrementMs / 1000)
  return `${minutes}+${seconds}`
}