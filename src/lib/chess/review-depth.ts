/**
 * How deep the review engine searches, as the reader asked for it.
 *
 * A review is the analysis page's pass over every move of a finished game, and its
 * cost grows with the depth superlinearly — measured on this deployment, a game of
 * eighty-seven plies took 183 seconds at depth sixteen and a game of one hundred and
 * three took 143, while the tables in the analyser's own code put depth twelve under
 * half a second a ply and depth nineteen closer to four. Three minutes is more than a
 * reader agreed to wait, so the depth is theirs to choose, in four steps rather than
 * a free number: a free field invites a value whose cost nobody can predict, and a
 * search that outlives the function that serves it only answers with an error.
 *
 * The steps follow what a search visibly does: eight answers quickly and disagrees
 * with sixteen on moves the reader would see mislabelled; twelve is where the pass
 * becomes cheap enough not to be noticed twice in one visit and is the default,
 * because it is the depth that finishes on any game this site is given; sixteen is
 * where the engine stops changing its mind between sixteen and eighteen; nineteen is
 * what a careful reader asks for and what a long game may not have time for. Chess.com
 * draws the same line from their own measurements: diminishing returns past the low
 * twenties, and a local analysis whose maximum depth is a setting alongside it.
 *
 * Nothing here decides the review is wrong at a shallower depth — a review at one
 * depth and a review at another are two answers to one question, and the cache keys
 * on the depth so neither borrows the other's word.
 */

/** The four depths a reader can pick between, in the order the panel shows them. */
export const REVIEW_DEPTHS = [
  { depth: 8, label: 'سریع' },
  { depth: 12, label: 'متعادل' },
  { depth: 16, label: 'دقیق' },
  { depth: 19, label: 'عمیق' },
] as const satisfies ReadonlyArray<{ depth: number; label: string }>

export type ReviewDepth = (typeof REVIEW_DEPTHS)[number]['depth']

/** The depth a review runs at when nobody has asked for a specific one. */
export const DEFAULT_REVIEW_DEPTH: ReviewDepth = 12

/**
 * The seconds a function on this deployment may run for, already paid down.
 *
 * The route is allowed three hundred; a review that plans for all three hundred is a
 * review that is killed by the plan's ceiling with nothing written down, so this
 * budget is the ceiling minus the room a slow function needs to finish speaking.
 */
const REVIEW_BUDGET_SECONDS = 240

/**
 * Roughly the seconds one ply costs the search at, measured here.
 *
 * Deliberately on the expensive side of the measurements they come from: a budget
 * that underestimates lets the pass run into the ceiling, while one that
 * overestimates only asks a long game a shallower question sooner.
 */
const SECONDS_PER_PLY: { [depth in ReviewDepth]: number } = {
  8: 0.25,
  12: 0.55,
  16: 2.2,
  19: 4.6,
}

/**
 * The measured cost of one ply at a depth, for capacity estimates rather than
 * billing: the review route charges real seconds, this only plans with them.
 */
export function estimatedSecondsPerPly(depth: ReviewDepth): number {
  return SECONDS_PER_PLY[depth]
}

/**
 * The depth a review of a game with `plies` moves should run at.
 *
 * The reader's choice is served whenever the plies fit in the budget at that depth;
 * a game longer than the choice can afford steps down through the depths until the
 * estimate fits, because an answer at depth twelve — always finished, always stored
 * — is worth more than a request that dies at depth nineteen with the game
 * unreviewable until somebody retries it at a lower number. Depth eight never steps
 * down: at its cost even a game written out in full fits the budget.
 */
export function effectiveReviewDepth(requested: number, plies: number): ReviewDepth {
  const wanted = normalizeReviewDepth(requested)
  let current = wanted
  while (current !== REVIEW_DEPTHS[0].depth) {
    const next = REVIEW_DEPTHS[Math.max(0, REVIEW_DEPTHS.findIndex((d) => d.depth === current) - 1)]
    if (plies * SECONDS_PER_PLY[current] <= REVIEW_BUDGET_SECONDS) return current
    current = next.depth
  }
  return current
}

/** Any value that is not one of the four depths is the default, not an error. */
export function normalizeReviewDepth(raw: unknown): ReviewDepth {
  const depth = typeof raw === 'string' ? Number.parseInt(raw, 10) : raw
  const match = REVIEW_DEPTHS.find((step) => step.depth === depth)
  return match ? match.depth : DEFAULT_REVIEW_DEPTH
}

/**
 * The deepest step a plan allows, as one of the four real steps.
 *
 * Not `Math.min`: a plan capped at ten must not produce a depth the engine was never
 * measured at. The steps are the vocabulary the cache and the engine are keyed on,
 * so a cap lands on the nearest step at or below it.
 */
export function clampReviewDepth(requested: number, maxDepth: number): ReviewDepth {
  const normalized = normalizeReviewDepth(requested)
  let allowed: ReviewDepth = REVIEW_DEPTHS[0].depth
  for (const step of REVIEW_DEPTHS) {
    if (step.depth <= maxDepth) allowed = step.depth
  }
  return normalized <= allowed ? normalized : allowed
}

/**
 * The step the server picks when the reader does not: the plan's own ceiling,
 * stepped down until the game's length and the day's remaining engine seconds
 * both fit. The plan ceiling is the first thing every limit is applied to, so a
 * free request can never start from a paid step.
 */
export function autoReviewDepth(input: {
  planMaxDepth: number
  plies: number
  remainingEngineSeconds?: number | null
}): ReviewDepth {
  const plies = Math.max(1, Math.round(input.plies) || 1)
  let current = clampReviewDepth(input.planMaxDepth, input.planMaxDepth)
  current = effectiveReviewDepth(current, plies)

  const remaining = input.remainingEngineSeconds
  if (typeof remaining === 'number' && Number.isFinite(remaining)) {
    while (current !== REVIEW_DEPTHS[0].depth && plies * SECONDS_PER_PLY[current] > remaining) {
      const index = REVIEW_DEPTHS.findIndex((step) => step.depth === current)
      current = REVIEW_DEPTHS[Math.max(0, index - 1)].depth
    }
  }
  return current
}

/**
 * Where the browser keeps the choice, written by the room's settings panel and read
 * by the page that runs the review.
 */
const REVIEW_DEPTH_STORAGE_KEY = 'chill-review-depth'

const store = () => {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/**
 * The step a browser with this many cores should start on.
 *
 * The first review runs in the reader's own browser when they have no server
 * engine, so the default has to fit the machine doing the search: four cores or
 * fewer (a phone, a cheap laptop) starts at the cheap step, anything stronger
 * starts at the default. A stored choice always wins over this guess.
 */
function hardwareDefaultDepth(cores: number | undefined): ReviewDepth {
  if (cores === undefined || !Number.isFinite(cores)) return DEFAULT_REVIEW_DEPTH
  return cores <= 4 ? REVIEW_DEPTHS[0].depth : DEFAULT_REVIEW_DEPTH
}

/** The depth this browser asked for last, or the default when it has never asked. */
export function readPreferredReviewDepth(): ReviewDepth {
  const raw = store()?.getItem(REVIEW_DEPTH_STORAGE_KEY)
  if (raw !== null && raw !== undefined) return normalizeReviewDepth(raw)
  const cores = typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency
  return hardwareDefaultDepth(cores)
}

/** Stores the choice for the next review, whatever storage thinks about it. */
export function writePreferredReviewDepth(depth: ReviewDepth): void {
  store()?.setItem(REVIEW_DEPTH_STORAGE_KEY, String(depth))
}

/**
 * The choice, shared between every surface that reads it.
 *
 * The same arrangement the board skin uses, so a setting written by the room is read
 * by the analysis page in the same visit without either having to know the other:
 * the value module holds it once per browser tab, the listeners let the next reader
 * of the hook hear the change, and `hooks/use-review-depth` is the React-facing half
 * of this kept apart so a server route can import the depths without pulling in
 * a component.
 */
let currentDepth: ReviewDepth | null = null
export const reviewDepthListeners = new Set<(depth: ReviewDepth) => void>()

/** What the module currently holds, read once from storage by the first listener. */
export function peekReviewDepth(): ReviewDepth {
  if (currentDepth === null) currentDepth = readPreferredReviewDepth()
  return currentDepth
}

/** The module-held choice, told to every listener, then written to storage. */
export function setPreferredReviewDepth(next: ReviewDepth): void {
  currentDepth = next
  reviewDepthListeners.forEach((listener) => listener(next))
  writePreferredReviewDepth(next)
}
