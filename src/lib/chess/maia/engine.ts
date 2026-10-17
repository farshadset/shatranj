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
 *
 * Which build of the weights runs, and on what, is decided below rather than by the
 * caller, because the two questions are the same question: the device with a GPU is
 * the device that can afford the larger file, and the device without one is the one
 * that cannot.
 */

// Typed off the entry point that is actually imported below rather than off
// `onnxruntime-common`, which is a transitive dependency of onnxruntime-web and is
// nested inside it: importing it by name works in some installs and not others.
import type * as OrtWebgpu from 'onnxruntime-web/webgpu'

import { preprocessMaiaPosition, MOVE_SLOT_TO_UCI, mirrorMove } from './preprocess'
export { DEFAULT_MAIA_RATING, MAIA_OPPONENT_NAME } from './levels'

/** The weights as published: float16, 45MB, and what a GPU wants to read. */
const MODEL_URL_FP16 = '/models/maia3.onnx'
/**
 * The same network quantized to 8 bits, 25MB, for a device that will run it on the
 * CPU. Built by `npm run model:quantize`, which also checks that it plays the same
 * move as the original — it does, in 98% of positions.
 */
const MODEL_URL_INT8 = '/models/maia3-int8.onnx'
const WASM_BASE_PATH = '/ort/'

export type MaiaStatus = 'idle' | 'loading' | 'ready' | 'error'

/** The backend a session ended up on, for the console and for the tests. */
export type MaiaBackend = 'webgpu' | 'wasm'

type Ort = typeof OrtWebgpu
type InferenceSession = OrtWebgpu.InferenceSession

let sessionPromise: Promise<InferenceSession> | null = null
let cachedSession: InferenceSession | null = null
let ortPromise: Promise<Ort> | null = null
let backendUsed: MaiaBackend | null = null

/**
 * Whether this browser can run the model on a GPU.
 *
 * `navigator.gpu` is the whole test, and asking for an adapter is not: a browser
 * will happily report the API on a machine where requesting an adapter fails, and
 * the failure then arrives as an unhandled rejection long after the game has started.
 */
async function webgpuAvailable(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false
  const gpu = (navigator as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu
  if (typeof gpu?.requestAdapter !== 'function') return false
  try {
    // An adapter, not just the API. `navigator.gpu` is present in browsers that will
    // still refuse one — headless Chromium, a machine with the GPU blocklisted, a
    // driver that fails to initialise — and that refusal otherwise arrives as a
    // bare "no available backend found" at session creation.
    return (await gpu.requestAdapter()) != null
  } catch {
    return false
  }
}

const loadOrt = (): Promise<Ort> => {
  ortPromise ??= import('onnxruntime-web/webgpu')
  return ortPromise
}

/**
 * Loads the model once and shares it.
 *
 * Concurrent callers all await the same promise rather than each fetching their own
 * copy of a 25-45MB file.
 *
 * The runtime is the WebGPU build, which carries both backends in one binary, so a
 * device without a GPU pays nothing for the attempt beyond one adapter request.
 *
 * Which weights go with which backend is the whole point. A GPU reads float16
 * natively and does the forward pass fast enough that the bot feels like it is
 * thinking; a CPU does not, and there the 25MB int8 build is the difference between
 * a usable bot and a phone that heats up. So a device is asked once which it is, and
 * never downloads the model it will not use.
 *
 * Three fallbacks, all of them load-bearing:
 *
 *  * An adapter that exists but a driver that cannot run the graph. The session is
 *    rebuilt on the CPU, so a player whose first attempt fails still gets a bot
 *    rather than a board that will not answer.
 *  * The int8 file missing, on a deployment that never ran the quantizer. Same
 *    answer: the float16 weights are always there.
 *  * Neither model reachable. That is the one failure with nowhere to go, and it is
 *    reported rather than swallowed.
 */
async function getSession(): Promise<InferenceSession> {
  if (cachedSession) return cachedSession
  sessionPromise ??= (async () => {
    const ort = await loadOrt()
    // The runtime fetches its own wasm at run time, and after bundling it has no
    // package directory left to look in. The copies under /public are what it is
    // pointed at; without this it silently tries to resolve a sibling of the bundle
    // and fails. Which pair it asks for depends on the backend: the CPU loader wants
    // the plain one, the WebGPU loader the asyncify one. Both are in that folder.
    ort.env.wasm.wasmPaths = WASM_BASE_PATH

    const attempts: Array<{
      backend: MaiaBackend
      model: string
      providers: NonNullable<
        Parameters<typeof ort.InferenceSession.create>[1]
      >['executionProviders']
    }> = []

    if (await webgpuAvailable()) {
      attempts.push({ backend: 'webgpu', model: MODEL_URL_FP16, providers: ['webgpu', 'wasm'] })
    }
    attempts.push({ backend: 'wasm', model: MODEL_URL_INT8, providers: ['wasm'] })
    attempts.push({ backend: 'wasm', model: MODEL_URL_FP16, providers: ['wasm'] })

    let lastError: unknown = null
    for (const attempt of attempts) {
      try {
        const session = await ort.InferenceSession.create(attempt.model, {
          executionProviders: attempt.providers,
          graphOptimizationLevel: 'all',
        })
        cachedSession = session
        backendUsed = attempt.backend
        return session
      } catch (error) {
        lastError = error
        // Reported rather than thrown: the player is about to find out anyway, and a
        // console line naming which attempt failed helps whoever is doing this next.
        console.warn(
          `[maia] ${attempt.backend} with ${attempt.model} failed, trying the next build:`,
          error,
        )
      }
    }

    throw lastError instanceof Error ? lastError : new Error('Could not load the bot.')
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

/** Which backend the loaded session is on, or null before it has loaded. */
export function maiaBackend(): MaiaBackend | null {
  return backendUsed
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
 * Worth calling on intent rather than on click. A bot game started from cold makes the
 * player wait on the weights and the runtime before Maia can answer at all — on a
 * phone that is long enough to look broken. Pointing at a bot button is a good enough
 * signal that the download is wanted.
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
  ortPromise = null
  backendUsed = null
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
