/**
 * Which named opening the game is following, if any.
 *
 * The table is generated from the lessons data, so an opening the site teaches is
 * an opening the coach can recognise. Matching is an exact prefix comparison in
 * SAN: a game is "in" an opening while every move it has played equals the start of
 * a known line. The tightest line wins when several share the prefix, so a specific
 * variation is named over the general opening it belongs to.
 *
 * A game that leaves the line stops matching, which is the point: the coach should
 * name the opening while the position is still the opening, not after the reader
 * has been out of book for ten moves.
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

  let best: OpeningMatch | null = null
  let bestLine = Infinity
  for (const opening of KNOWN_OPENINGS) {
    if (opening.line.length < sans.length || opening.line.length >= bestLine) continue
    let matched = 0
    while (matched < sans.length && opening.line[matched] === sans[matched]) matched += 1
    if (matched !== sans.length) continue
    best = {
      name: opening.name,
      nameEn: opening.nameEn,
      eco: opening.eco,
      plies: sans.length,
    }
    bestLine = opening.line.length
  }
  return best
}
