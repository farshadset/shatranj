/**
 * How deep the review engine searches, as the reader asked for it.
 *
 * A review is the analysis page's pass over every move of a finished game, and its
 * cost grows with the depth superlinearly. Measured in December 2026 on the Arvan
 * production box (2 vCPU, 2 engine workers, MultiPV 4): the WASM build took 2.6
 * seconds in total for a 106-ply game at depth eight and 16 seconds at depth twelve;
 * the native Stockfish 19 build took 1.8 and 11.2 seconds (about 1.5x faster at those
 * depths, and within noise of it at 19 and 22). The same game on the owner's M5
 * laptop was about twice as fast as Arvan at eight and twelve (1.1 and 6.3 seconds).
 * Three minutes is more than a reader agreed to wait, so the depth is theirs to
 * choose, in five steps rather than a free number: a free field invites a value whose
 * cost nobody can predict, and a search that outlives the function that serves it
 * only answers with an error.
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

/** The five depths a reader can pick between, in the order the panel shows them. */
export const REVIEW_DEPTHS = [
  { depth: 8, label: 'سریع' },
  { depth: 12, label: 'متعادل' },
  { depth: 16, label: 'دقیق' },
  { depth: 19, label: 'عمیق' },
  { depth: 22, label: 'بسیار دقیق' },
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
export const REVIEW_BUDGET_SECONDS = 240

/**
 * Seconds one ply costs the search on the Arvan production server, measured there
 * in December 2026 with 2 engine workers and MultiPV 4.
 *
 * This is the number the budget is planned with, so where a measurement was noisy
 * it is rounded up: a budget that underestimates lets the pass run into the
 * ceiling, while one that overestimates only asks a long game a shallower question
 * sooner. Depths eight and twelve come from a 106-ply game; the deeper steps are
 * from a small sample of the same game, because one of them is minutes of CPU.
 */
const SECONDS_PER_PLY: { [depth in ReviewDepth]: number } = {
  8: 0.03,
  12: 0.16,
  16: 1.6,
  19: 3.6,
  22: 11,
}

/**
 * The same positions with the native Stockfish 19 binary on the same Arvan box.
 *
 * Reference only: native is off by default (`ENGINE_NATIVE`), and the budget is
 * planned with the WASM numbers until a deployment turns it on. Kept beside them
 * because the two engines are the same version and the difference is the question
 * "is native worth a 100MB binary?".
 */
export const SECONDS_PER_PLY_NATIVE: { [depth in ReviewDepth]: number } = {
  8: 0.017,
  12: 0.105,
  16: 1.36,
  19: 3.64,
  22: 11.02,
}

/**
 * The same positions on the owner's M5 laptop, for the admin panel's comparison.
 *
 * Not used for planning: the budget is the server's. It is here because "the server
 * is slow" and "the engine is slow" are different claims, and the panel should be
 * able to show which one is true.
 */
export const SECONDS_PER_PLY_LAPTOP: { [depth in ReviewDepth]: number } = {
  8: 0.01,
  12: 0.06,
  16: 1.25,
  19: 2.9,
  22: 8.9,
}

export interface MeasuredPlyCost {
  /** The Arvan production server running the WASM pool - what the budget uses. */
  server: number
  /** The native Stockfish 19 binary on the same server, when it is switched on. */
  native: number
  /** The owner's M5 laptop, for comparison only. */
  laptop: number
}

/** Every measurement for one depth, for the panel's side-by-side table. */
export function measuredSecondsPerPly(depth: ReviewDepth): MeasuredPlyCost {
  return {
    server: SECONDS_PER_PLY[depth],
    native: SECONDS_PER_PLY_NATIVE[depth],
    laptop: SECONDS_PER_PLY_LAPTOP[depth],
  }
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
 * The longest game the server reviews, in half-moves, per plan.
 *
 * A review's cost is plies × seconds per ply, so its length is the multiplier an
 * attacker controls: a game written out to enormous length would spend the whole
 * day's engine budget in one request.
 *
 * The numbers are far above every real game. The longest recorded tournament game
 * is Nikolić–Arsović, Belgrade 1989, at 269 moves (538 half-moves); the longest
 * decisive one is 237 moves. Lichess caps games at 300 moves and its server
 * analysis at 150 moves, giving CPU cost as the reason. Two hundred moves for the
 * free plan and three hundred and fifty for paid plans leave those games room and
 * still bound one request. At the cheapest depth the planning budget (240 seconds)
 * fits about 960 half-moves, so both caps fit inside one request even on the
 * slowest machine. The browser review is not capped: the reader's own device pays
 * for that one.
 */
export const MAX_SERVER_ANALYSIS_PLIES_FREE = 400
export const MAX_SERVER_ANALYSIS_PLIES_PAID = 700

/**
 * The next step down, or null at the quickest one.
 *
 * Shared by the browser review's one-step fallback and the server-rules page,
 * so the table an administrator reads is the rule the page applies.
 */
export function oneStepBelow(depth: ReviewDepth): ReviewDepth | null {
  const index = REVIEW_DEPTHS.findIndex((step) => step.depth === depth)
  return index > 0 ? REVIEW_DEPTHS[index - 1].depth : null
}

export function maxServerAnalysisPlies(plan: 'free' | 'paid'): number {
  return plan === 'free' ? MAX_SERVER_ANALYSIS_PLIES_FREE : MAX_SERVER_ANALYSIS_PLIES_PAID
}

/**
 * Why the server will not review this game, or null when it will.
 *
 * Shared by the room and history review routes so both say the same thing. The
 * cap is a rule about what the server pays for, not a property of one endpoint.
 * The budget refusal comes before any quota is spent: a pass that cannot finish
 * would burn the day's seconds and return nothing.
 */
export function serverReviewRefusal(input: {
  plies: number
  depth: number
  plan: 'free' | 'paid'
  remainingEngineSeconds?: number | null
}): { status: number; code: string; message: string } | null {
  const plies = Math.max(0, Math.round(input.plies) || 0)
  const cap = maxServerAnalysisPlies(input.plan)
  if (plies > cap) {
    return {
      status: 422,
      code: 'GAME_TOO_LONG_FOR_ANALYSIS',
      message: 'تعداد حرکات شما بیشتر از سقف تحلیل بازی است.',
    }
  }
  const remaining = input.remainingEngineSeconds
  if (
    typeof remaining === 'number' &&
    Number.isFinite(remaining) &&
    plies * (SECONDS_PER_PLY[normalizeReviewDepth(input.depth)] ?? 0) > remaining
  ) {
    return {
      status: 503,
      code: 'ENGINE_BUDGET_EXCEEDED',
      message: 'بودجهٔ موتور امروز برای تحلیل این بازی کافی نیست؛ فردا دوباره تلاش کنید.',
    }
  }
  return null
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

/**
 * The depth picked in settings, or null when the reader never picked one.
 *
 * Separate from `readPreferredReviewDepth`, whose hardware guess is right for a
 * first review on this device but must not silently lower the automatic depth the
 * server would otherwise choose for a plan.
 */
export function readStoredReviewDepth(): ReviewDepth | null {
  const raw = store()?.getItem(REVIEW_DEPTH_STORAGE_KEY)
  return raw === null || raw === undefined ? null : normalizeReviewDepth(raw)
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

/* ---------------------------------------------------------------------------
 * The key's own depth.
 *
 * The key is one MultiPV search on one position, so its cost is a fraction of
 * a review's and the plan's ceiling (maxKeyDepth) is what caps it. The choice
 * here is within that ceiling: a reader who wants an instant line picks the low
 * step, one who wants the engine's real opinion picks the top. It is kept
 * separate from the review depth because the two questions are different - a
 * fast full review with a deep key is a sensible combination.
 * ------------------------------------------------------------------------- */

/** The steps the key may search at; the plan ceiling decides which are offered. */
export const KEY_DEPTH_STEPS = [8, 12, 16, 18] as const
export type KeyDepth = (typeof KEY_DEPTH_STEPS)[number]

const KEY_DEPTH_STORAGE_KEY = 'chill-key-depth'

/** The nearest allowed step at or below a plan's ceiling. */
export function clampKeyDepth(value: number, maxDepth: number): KeyDepth {
  let allowed: KeyDepth = KEY_DEPTH_STEPS[0]
  for (const step of KEY_DEPTH_STEPS) {
    if (step <= maxDepth && step <= value) allowed = step
  }
  return allowed
}

/** Any stored value that is not a step becomes the default, not an error. */
export function normalizeKeyDepth(raw: unknown): KeyDepth {
  const value = typeof raw === 'string' ? Number.parseInt(raw, 10) : Number(raw)
  return KEY_DEPTH_STEPS.find((step) => step === value) ?? KEY_DEPTH_STEPS[0]
}

export function readStoredKeyDepth(): KeyDepth | null {
  const raw = store()?.getItem(KEY_DEPTH_STORAGE_KEY)
  return raw === null || raw === undefined ? null : normalizeKeyDepth(raw)
}

export function writeKeyDepth(depth: KeyDepth): void {
  store()?.setItem(KEY_DEPTH_STORAGE_KEY, String(depth))
}

let currentKeyDepth: KeyDepth | null = null
export const keyDepthListeners = new Set<(depth: KeyDepth) => void>()

/** The stored choice, or the plan ceiling when there is none (the old default). */
export function peekKeyDepth(maxDepth: number): KeyDepth {
  if (currentKeyDepth === null) {
    const stored = readStoredKeyDepth()
    currentKeyDepth = stored === null ? clampKeyDepth(maxDepth, maxDepth) : stored
  }
  return clampKeyDepth(currentKeyDepth, maxDepth)
}

export function setKeyDepth(next: KeyDepth, maxDepth: number): void {
  currentKeyDepth = clampKeyDepth(next, maxDepth)
  keyDepthListeners.forEach((listener) => listener(currentKeyDepth as KeyDepth))
  writeKeyDepth(currentKeyDepth)
}
