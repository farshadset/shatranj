/**
 * The Maia opponent.
 *
 * Maia predicts the move a human of a given strength would play. It is a single
 * neural network, so there is no search to tune and no depth to configure: one
 * forward pass gives a probability per possible move, and the legal ones are sampled
 * from that distribution. That is what makes it worth using instead of a real
 * engine — a real engine handicapped to 1200 still plays like an engine that has
 * been told to lose on purpose, and it shows in the openings.
 *
 * The model runs in the browser rather than on a server. That is a deliberate
 * trade: it costs nothing to serve and never waits on a cold start, but it also
 * means the browser computes the move it is about to play. Bot games are therefore
 * always unrated and always labelled, so a clever user cannot gain anything from
 * knowing the move in advance — there is nothing on the ladder to protect.
 */

import type { InferenceSession } from 'onnxruntime-web/wasm'
import { preprocessMaiaPosition, MOVE_SLOT_TO_UCI, mirrorMove } from './preprocess'
export { MAIA_LEVELS, DEFAULT_MAIA_LEVEL_ID, getMaiaLevel, MAIA_OPPONENT_NAME } from './levels'

const MODEL_URL = '/models/maia3.onnx'
const WASM_BASE_PATH = '/ort/'

export type MaiaStatus = 'idle' | 'loading' | 'ready' | 'error'

let sessionPromise: Promise<InferenceSession> | null = null
let cachedSession: InferenceSession | null = null
let ortPromise: Promise<typeof import('onnxruntime-web/wasm')> | null = null

const loadOrt = () => {
  ortPromise ??= import('onnxruntime-web/wasm')
  return ortPromise
}

/**
 * Loads the model once and shares it.
 *
 * Concurrent callers all await the same promise rather than each fetching their own
 * copy of a 44MB file.
 *
 * The `onnxruntime-web/wasm` entry point is used deliberately. The default entry
 * bundles the WebGPU build, whose loader asks for a separate `.jsep.mjs` beside the
 * wasm and fails with a bare "no available backend found" when it is absent. The
 * wasm-only build is the one this feature needs. Note that it still fetches the
 * onnxruntime wasm binary at run time, which is why `wasmPaths` is set below.
 */
async function getSession(): Promise<InferenceSession> {
  if (cachedSession) return cachedSession
  sessionPromise ??= (async () => {
    const ort = await loadOrt()
    // The runtime fetches its own 11MB wasm at run time, and after bundling it has no
    // package directory left to look in. The copy under /public is what it is pointed
    // at; without this it silently tries to resolve a sibling of the bundle and fails.
    ort.env.wasm.wasmPaths = WASM_BASE_PATH
    const session = await ort.InferenceSession.create(MODEL_URL, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    })
    cachedSession = session
    return session
  })()
  try {
    return await sessionPromise
  } catch (error) {
    // A failed load must not be cached, or one network blip would disable the bot
    // for the rest of the session with no way back.
    sessionPromise = null
    throw error instanceof Error ? error : new Error('Could not load the bot.')
  }
}

/**
 * Computes one move at a time, in order.
 *
 * The model is single threaded, so overlapping inference would not make anything
 * faster; it would only make the moves arrive out of order. Chaining the requests
 * keeps a two-move sequence from being answered as one-move-then-the-other.
 */
let chain: Promise<unknown> = Promise.resolve()

function run(position: string, rating: number, opponentRating: number): Promise<string | null> {
  const next = chain.then(() => pickMove(position, rating, opponentRating))
  // Swallow failures on the chain itself so one bad position cannot poison every
  // request queued behind it.
  chain = next.then(
    () => undefined,
    () => undefined
  )
  return next
}

async function pickMove(
  position: string,
  rating: number,
  opponentRating: number
): Promise<string | null> {
  const ort = await loadOrt()
  const session = await getSession()
  // Recorded before the forward pass rather than after, so a rating is only listed
  // if it really was the one the model was given.
  recordRatingUsed(rating)
  const { board, legalMoves, rotated } = preprocessMaiaPosition(position)

  const outputs = await session.run({
    tokens: new ort.Tensor('float32', board, [1, 64, 12]),
    elo_self: new ort.Tensor('float32', Float32Array.from([rating]), [1]),
    elo_oppo: new ort.Tensor('float32', Float32Array.from([opponentRating]), [1]),
  })

  const logits = outputs.logits_move.data as Float32Array

  // Softmax over the legal moves only. Running it over all 4352 slots would let the
  // thousands of illegal ones soak up probability mass and flatten the choice between
  // the moves that were actually on the board.
  const legal: number[] = []
  let highest = -Infinity
  for (let slot = 0; slot < legalMoves.length; slot += 1) {
    if (legalMoves[slot] === 1) {
      legal.push(slot)
      if (logits[slot] > highest) highest = logits[slot]
    }
  }
  if (legal.length === 0) return null

  let total = 0
  const weights = new Float64Array(legal.length)
  for (let i = 0; i < legal.length; i += 1) {
    weights[i] = Math.exp(logits[legal[i]] - highest)
    total += weights[i]
  }

  let pick = Math.random() * total
  for (let i = 0; i < legal.length; i += 1) {
    pick -= weights[i]
    if (pick <= 0) {
      const uci = MOVE_SLOT_TO_UCI[legal[i]]
      return rotated ? mirrorMove(uci) : uci
    }
  }

  const fallback = MOVE_SLOT_TO_UCI[legal[legal.length - 1]]
  return rotated ? mirrorMove(fallback) : fallback
}

/**
 * Returns the bot's move in UCI, or null when the position offers none.
 *
 * Callers get a null rather than an exception for a finished position, because "the
 * game is over" is an ordinary outcome here and not something to surface as an error.
 */
export function suggestMaiaMove(input: {
  position: string
  rating: number
  opponentRating: number
}): Promise<string | null> {
  return run(input.position, input.rating, input.opponentRating)
}

/**
 * Warms the model up so the first move of a game is not noticeably slower.
 *
 * Worth calling on intent rather than on click. The model is 44MB and the runtime is
 * another 11MB, so a bot game started from cold makes the player wait on both before
 * Maia can answer at all — on a phone that is long enough to look broken. Pointing at
 * a bot button is a good enough signal that the download is wanted.
 *
 * The caller is expected to reach this through a dynamic import, so a visitor who
 * never plays a bot game never downloads the runtime, and a failure here is harmless:
 * the model still loads on demand when the first move is actually needed.
 */
export function preloadMaia(): Promise<unknown> {
  return getSession()
}

/** Test seam: drops the loaded model so a suite can start from a clean state. */
export function resetMaiaForTests(): void {
  cachedSession = null
  sessionPromise = null
  chain = Promise.resolve()
  ratingsUsed.length = 0
}

/**
 * Every rating this page has actually asked the model to play at, in order.
 *
 * Recorded here rather than left to be inferred, because the bug this guards is
 * invisible from the outside: the caller passed the right rating and the model got
 * the right one while a constant stood between them. Only the point of use can say
 * which number reached the forward pass.
 *
 * A bounded ring, so a long game cannot grow it without limit, and it records the
 * value rather than a flag so a test can assert the exact strength.
 */
const ratingsUsed: number[] = []
const RATINGS_RECORDED_MAX = 64

export function recordRatingUsed(rating: number): void {
  if (typeof window === 'undefined') return
  ratingsUsed.push(rating)
  if (ratingsUsed.length > RATINGS_RECORDED_MAX) ratingsUsed.shift()
  const target = window as unknown as { __maiaRatings?: number[] }
  target.__maiaRatings = ratingsUsed
}
