/**
 * Which named opening the game is following, if any.
 *
 * The table is generated from the lessons data, so an opening the site teaches is
 * an opening the coach can recognise. Matching is an exact prefix comparison in
 * SAN: a game is "in" an opening while every move it has played equals the start
 * of a known line.
 *
 * While the moves match lines with different names (e4 e5 is both the Spanish and
 * the Italian prefix), no opening is named; guessing one of them would announce a
 * line the game has not committed to yet. A game that leaves the line stops
 * matching, which is the point: the coach should name the opening while the
 * position is still the opening, not after the reader has been out of book for
 * ten moves.
 */

import { KNOWN_OPENINGS } from './openings.generated'

export interface OpeningMatch {
  /** The name a Persian reader knows it by. */
  name: string
  nameEn: string
  eco: string | null
  /** How many plies matched, which is the length of the game so far. */
  plies: number
}

/** The opening a game follows, from its moves in SAN, or null outside the book. */
export function openingAt(sans: string[]): OpeningMatch | null {
  if (sans.length < 2) return null

  const matches = KNOWN_OPENINGS.filter(
    (opening) =>
      opening.line.length >= sans.length &&
      sans.every((move, index) => opening.line[index] === move),
  )
  const names = new Set(matches.map((opening) => opening.name))
  if (names.size !== 1) return null

  const opening = matches[0]
  return {
    name: opening.name,
    nameEn: opening.nameEn,
    eco: opening.eco,
    plies: sans.length,
  }
}
