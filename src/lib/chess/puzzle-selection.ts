/**
 * Choosing which puzzle to serve.
 *
 * The rules, in the order they matter:
 *
 *  1. A puzzle the player has already played is never served again. Retrying a
 *     failed puzzle teaches nothing and, worse, would let a solver farm rating by
 *     replaying one they already beat. The one exception is a player who has
 *     genuinely played everything within reach: at that point a random repeat is
 *     strictly better than showing nothing.
 *  2. A puzzle must be at the player's level. With "all levels" selected the
 *     window is centred on their puzzle rating, not on the whole catalogue, so
 *     "all levels" means "whatever is right for me" rather than "610 to 2796".
 *  3. Within that, the closest match to the player's rating wins, and ties are
 *     broken randomly so two players of the same rating do not get the same
 *     thousand puzzles.
 *
 * The window follows Lichess's puzzle path: it is narrow near 1500 and widens as
 * the player moves away from it, because a 2400 solver's honest uncertainty is
 * larger than a 1200 solver's. When a window runs dry of unplayed puzzles the
 * window itself grows, outward from the player's rating, rather than repeating:
 * the band is there to match the player, and a player who has beaten everything
 * in it has outgrown it. Only once no reachable window has anything new left does
 * the tab fall back to repeats, and those are random rather than closest-to-rating,
 * because a repeat is not being served for its difficulty any more.
 */

/** Never look further than this from the player's rating, however high it is. */
const MAX_HALF_WIDTH = 400

/**
 * How much wider than its own half-width the window may grow when the band runs
 * dry, tried in order. The cap is what keeps this a window: a player rated far
 * above the catalogue is told there is nothing for them rather than handed the
 * 610-rated puzzles that would prove nothing.
 */
const WIDENING_STEPS = [1, 2, 4]
const MAX_WIDENED_HALF_WIDTH = MAX_HALF_WIDTH * 2

/** A window of `halfWidth` either side of the player's rating. */
function windowAround(rating: number, halfWidth: number): { min: number; max: number } {
  return {
    min: Math.max(0, Math.round(rating - halfWidth)),
    max: Math.round(rating + halfWidth),
  }
}

function baseHalfWidth(rating: number): number {
  return Math.min(
    MAX_HALF_WIDTH,
    BASE_HALF_WIDTH + Math.abs(rating - CENTRE) / WIDENING_PER_RATING
  )
}

/**
 * Half the width of the rating-relative window for a player at `rating`.
 *
 * Exported because the UI shows it: "your puzzles are picked from 1430 to 1770"
 * is the honest way to say what "at your level" means.
 */
export function ratingWindow(rating: number): { min: number; max: number } {
  return windowAround(rating, baseHalfWidth(rating))
}

/**
 * The windows to search, in order, for the "all levels" selection.
 *
 * The first is the player's own band. The rest are that band grown outwards from
 * the same centre, so the search always stays anchored to where they actually
 * are rather than drifting off to whatever happens to be unplayed. Exported so
 * what "reachable" means can be asked of it rather than guessed at.
 */
export function wideningWindows(rating: number): Array<{ min: number; max: number }> {
  const half = baseHalfWidth(rating)
  return WIDENING_STEPS.map((step) =>
    windowAround(rating, Math.min(MAX_WIDENED_HALF_WIDTH, half * step))
  )
}

export interface PuzzleCatalogueEntry {
  id: string
  rating: number
  /** Only used to break ties and to order the fallback pass. */
  ratingDeviation?: number
}

export type PuzzleDifficultyId = 'all' | 'easy' | 'medium' | 'hard' | 'expert'

export interface PuzzleDifficulty {
  id: PuzzleDifficultyId
  label: string
  min: number
  max: number
}

/**
 * Fixed bands for the explicitly chosen difficulties. "all" is absent on
 * purpose: it is not a band, it is the rating-relative default handled below.
 */
export const PUZZLE_DIFFICULTIES: PuzzleDifficulty[] = [
  { id: 'easy', label: 'آسان', min: 0, max: 1199 },
  { id: 'medium', label: 'متوسط', min: 1200, max: 1799 },
  { id: 'hard', label: 'سخت', min: 1800, max: 2399 },
  { id: 'expert', label: 'خیلی سخت', min: 2400, max: Infinity },
]

export const ALL_DIFFICULTIES_LABEL = 'همه سطوح'

/** The rating every player starts from, and the centre of the rating-relative window. */
const CENTRE = 1500

/** Half the width of the window for a player sitting exactly at the centre. */
const BASE_HALF_WIDTH = 150

/**
 * How fast the window widens as the player moves away from the centre. One
 * point of rating per four, matching Lichess, so a 2200 player is served from a
 * window roughly half again as wide as a 1200 player's.
 */
const WIDENING_PER_RATING = 4

export interface PuzzleSelection {
  puzzle: PuzzleCatalogueEntry | null
  /** The window that was searched, whether or not anything was in it. */
  window: { min: number; max: number }
  /**
   * True only when every reachable window was already played out and the choice
   * fell back to a repeat. A band that merely ran dry does not set it: that is
   * answered by searching further, not by repeating.
   */
  exhausted: boolean
  /** How many puzzles were playable in the window that answered. */
  available: number
}

const EMPTY: ReadonlySet<string> = new Set()

/**
 * Picks a puzzle.
 *
 * @param catalogue every puzzle the site ships
 * @param playedIds  puzzles this player has already had
 * @param difficulty the chosen difficulty, or 'all' for the rating-relative window
 * @param rating     the player's puzzle rating, which 'all' is centred on
 * @param avoidIds   puzzles that must not be served right now, whatever else is
 *                   true of them. The puzzle already on the board goes here, so a
 *                   repeat is only ever offered once the player has moved on.
 * @param random     injected for deterministic tests
 */
export function selectPuzzle(input: {
  catalogue: PuzzleCatalogueEntry[]
  playedIds: ReadonlySet<string>
  difficulty: PuzzleDifficultyId
  rating: number
  avoidIds?: ReadonlySet<string>
  random?: () => number
}): PuzzleSelection {
  const random = input.random ?? Math.random
  const played = input.playedIds
  const avoid = input.avoidIds ?? EMPTY

  const band = PUZZLE_DIFFICULTIES.find((entry) => entry.id === input.difficulty)
  // "all" resolves to the rating-relative window, so an unknown id behaves the
  // same way: never fall back to the whole 610-2796 catalogue by accident.
  //
  // An explicitly chosen difficulty is one window and only one. The player named
  // that band, so running out of puzzles inside it is answered by repeating rather
  // than by handing them something they did not ask for.
  const windows = band
    ? [{ min: band.min, max: band.max }]
    : wideningWindows(input.rating)

  // What "closest to" is close to. A named band is anchored at its own middle,
  // not at the player's rating: a beginner who names "آسان" is asking to be
  // served easy puzzles, not the 1199-rated top of the easy band, which the
  // fallback rating of 1500 would otherwise reach for. The rating-relative
  // "all" mode keeps the player as its anchor, which is what that mode is.
  const anchor = band
    ? Number.isFinite(band.max)
      ? Math.round((band.min + band.max) / 2)
      : band.min
    : input.rating

  // Held back until every window has been tried, because a wider one may still
  // have something new in it and repeating is the last resort, not the first.
  let fallback: { window: { min: number; max: number }; pool: PuzzleCatalogueEntry[] } | null = null

  for (const window of windows) {
    const inScope = input.catalogue.filter(
      (puzzle) => puzzle.rating >= window.min && puzzle.rating <= window.max
    )
    if (inScope.length === 0) continue

    const unplayed = inScope.filter((puzzle) => !played.has(puzzle.id) && !avoid.has(puzzle.id))
    if (unplayed.length > 0) {
      return {
        puzzle: closestTo(unplayed, anchor, random),
        window,
        exhausted: false,
        available: inScope.length,
      }
    }

    // Everything here has been played. Remembered rather than served, so that a
    // wider window can still answer first. Only when the whole search comes back
    // empty is a repeat actually the right answer.
    const repeatable = inScope.filter((puzzle) => !avoid.has(puzzle.id))
    fallback = {
      window,
      // A single puzzle that is also the one already on the board still has to be
      // servable: an empty result would leave the tab with nothing to show.
      pool: repeatable.length > 0 ? repeatable : inScope,
    }
  }

  if (fallback === null) {
    // Nothing in reach of this player's rating at all, which is a different thing
    // from having played everything: there is nothing here to have played.
    return { puzzle: null, window: windows[0], exhausted: false, available: 0 }
  }

  // Genuinely played out. A repeat is no longer being served for its difficulty,
  // so it is drawn at random rather than picked as the closest to their rating.
  return {
    puzzle: randomOf(fallback.pool, random),
    window: fallback.window,
    exhausted: true,
    available: fallback.pool.length,
  }
}

/** A puzzle drawn at random from the set, which is what a repeat is. */
function randomOf(
  candidates: PuzzleCatalogueEntry[],
  random: () => number
): PuzzleCatalogueEntry {
  return candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))]
}

/**
 * The puzzle closest to the player's rating.
 *
 * The distance carries a random component so that equally close puzzles are not
 * always chosen in the same order. It is bounded to half a rating band rather
 * than being fully random, so "closest" still means closest: a 2400 player is
 * never handed a 1400 puzzle by chance alone.
 */
function closestTo(
  candidates: PuzzleCatalogueEntry[],
  rating: number,
  random: () => number
): PuzzleCatalogueEntry {
  const jitter = 50
  const scored = candidates.map((puzzle) => ({
    puzzle,
    distance: Math.abs(puzzle.rating - rating) + random() * jitter,
  }))
  scored.sort((a, b) => a.distance - b.distance || a.puzzle.id.localeCompare(b.puzzle.id))
  return scored[0].puzzle
}

/**
 * Picks a puzzle from the player's own generated pool.
 *
 * Personal puzzles are not filtered by the public difficulty bands: they were
 * generated at the player's level when the game was reviewed, and the pool is
 * ordered by nothing the solver chose. The rules that still apply are the two
 * that matter for this mode — never repeat until the pool is exhausted, and when
 * it is, repeat rather than show nothing.
 */
export function selectPersonalPuzzle(input: {
  catalogue: PuzzleCatalogueEntry[]
  playedIds: ReadonlySet<string>
  rating: number
  avoidIds?: ReadonlySet<string>
  random?: () => number
}): PuzzleSelection {
  const random = input.random ?? Math.random
  const avoid = input.avoidIds ?? EMPTY
  const window = ratingWindow(input.rating)

  if (input.catalogue.length === 0) {
    return { puzzle: null, window, exhausted: false, available: 0 }
  }

  const unplayed = input.catalogue.filter(
    (puzzle) => !input.playedIds.has(puzzle.id) && !avoid.has(puzzle.id)
  )
  if (unplayed.length > 0) {
    return {
      puzzle: randomOf(unplayed, random),
      window,
      exhausted: false,
      available: unplayed.length,
    }
  }

  const repeatable = input.catalogue.filter((puzzle) => !avoid.has(puzzle.id))
  const pool = repeatable.length > 0 ? repeatable : input.catalogue
  return {
    puzzle: randomOf(pool, random),
    window,
    exhausted: true,
    available: pool.length,
  }
}
