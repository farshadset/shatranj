import { buildReview } from '@/lib/chess/anti-cheat/review'
import type { GameForAnalysis } from '@/lib/chess/anti-cheat/types'
import type { GameReview } from '@/lib/chess/anti-cheat/review'
import { analyseGame } from '@/lib/chess/anti-cheat/replay'
import { readGameForAnalysis } from '@/lib/chess/anti-cheat/store'
import { readRating } from '@/lib/chess/supabase-game-store'
import {
  dropCachedReview,
  REVIEW_ENGINE_DEPTH,
  hasCachedReview,
  readCachedReview,
  writeCachedReview,
  REVIEW_VERSION,
  type ReviewIdentity,
} from './review-store'
import {
  botColorOf,
  buildWireAnalysis,
  type ReviewOutcome,
  type WireSeat,
} from './review-mapping'
import type { GameAnalysis } from './types'
import { sharedReviewLimiter } from '@/lib/server/live-activity'
import { generateAndSavePlayerPuzzles } from '@/lib/chess/player-puzzles-server'
import type { PlayerPuzzleSource } from '@/lib/chess/my-puzzles'

const reviewLimiter = sharedReviewLimiter()

export type { ReviewOutcome } from './review-mapping'

/**
 * The identity a review is stored and served under when no depth was named.
 *
 * The depth is read from the analyser rather than repeated here, so that tuning it
 * invalidates every stored review on its own. That is the point: a review is only
 * worth keeping if it is the answer the page would give now, and a row that outlives a
 * change to the thing that produced it is a row quietly lying.
 */
const DEFAULT_IDENTITY: ReviewIdentity = {
  engineDepth: REVIEW_ENGINE_DEPTH,
  reviewVersion: REVIEW_VERSION,
}

/**
 * The identity of a review at the depth the reader asked for.
 *
 * Two depths are two answers to the same question, so the depth is carried in the key
 * rather than the argument being thrown away: a review asked at twelve does not serve
 * one previously stored at sixteen, and a stored review is only ever the answer at the
 * depth it was computed at.
 */
const identityAt = (engineDepth: number): ReviewIdentity => ({
  engineDepth,
  reviewVersion: REVIEW_VERSION,
})

/**
 * Turns a finished game into the review the analysis page draws.
 *
 * This runs on the server for two reasons that are not interchangeable. The engine
 * is a Node WASM module that cannot be bundled for the browser at all, and the
 * moves come from the database rather than from the client's snapshot, because a
 * client-supplied move list would let anyone generate a review of whichever game
 * they liked and then argue with the one about their own.
 *
 * The cost is a full engine pass over the game, which is why the result is stored: a
 * finished game cannot change, so the review for one room id is the same answer for as
 * long as it is kept. It is kept in the database rather than in this process, so the
 * next request, another instance and the next deploy all read one answer instead of
 * paying for it again.
 */

/**
 * Thrown when a room cannot be reviewed at all, carrying the status the route
 * should answer with so the caller does not have to classify the failure itself.
 */
export class AnalysisError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string
  ) {
    super(message)
    this.name = 'AnalysisError'
  }
}

/**
 * Reads the review for one room.
 *
 * The snapshot is passed in rather than read again: the route has already fetched
 * it, and fetching it a second time would be a query spent to learn something the
 * caller is holding. It also carries the token check, so the review is only ever
 * built for someone who was in the room.
 *
 * `force` recomputes rather than serving the stored review, and discards what was
 * stored so the room is analysed again on the next read too.
 *
 * `game` supplies the game instead of reading it from the store. The review of a game
 * that is not one of ours — a provider game a reader reached through their own history
 * link — has no stored row to read, so its route hands the game it already loaded here
 * under a key that cannot collide with a room id. The names, the scores and the verdicts
 * are built from that game the same way; only where the game came from differs.
 */
export async function getGameAnalysis(
  roomId: string,
  options: {
    snapshot: ReviewOutcome
    engineDepth?: number
    force?: boolean
    game?: GameForAnalysis & { botRating?: number | null }
    priority?: 'high' | 'low'
    engineBudgetSeconds?: number
    /** Where the game came from, for the personal puzzles cut out of it. */
    puzzleSource?: {
      source: PlayerPuzzleSource
      sourceGameId: string
      gameUrl?: string | null
    }
  }
): Promise<GameAnalysis> {
  return (await getGameAnalysisCached(roomId, options)).analysis
}

/**
 * The same read, saying whether the answer was already stored.
 *
 * Routes return that flag to the page, and asking a second question to learn what this
 * call already knew cost a second read of the same row on every visit. One read, one
 * answer: the flag is about the work, and the work happens here.
 */
export async function getGameAnalysisCached(
  roomId: string,
  options: {
    snapshot: ReviewOutcome
    engineDepth?: number
    force?: boolean
    game?: GameForAnalysis & { botRating?: number | null }
    /** Where the game came from, for the personal puzzles cut out of it. */
    puzzleSource?: {
      source: PlayerPuzzleSource
      sourceGameId: string
      gameUrl?: string | null
    }
    /**
     * Runs only when the review is not already stored, immediately before the engine
     * pass. This is where a daily quota is spent: a cached review costs no engine
     * work, and a request that is refused here has not started any.
     */
    beforeCompute?: () => Promise<unknown>
    /** Queue priority for the engine pass: paid requests ahead of free ones. */
    priority?: 'high' | 'low'
    /** The daily engine budget ceiling this request is checked against. */
    engineBudgetSeconds?: number
  }
): Promise<{ analysis: GameAnalysis; cached: boolean }> {
  const { snapshot } = options
  const identity = options.engineDepth ? identityAt(options.engineDepth) : DEFAULT_IDENTITY

  if (options.force) {
    await dropCachedReview(roomId)
  } else {
    const stored = await readCachedReview(roomId, identity)
    if (stored) {
      await savePersonalPuzzles(roomId, stored, options)
      return { analysis: stored, cached: true }
    }
  }

  const payload = await reviewLimiter.run(async () => {
    await options.beforeCompute?.()
    return computeAnalysis(
      roomId,
      snapshot,
      identity.engineDepth,
      options.game,
      options.priority ?? 'low',
      options.engineBudgetSeconds
    )
  })
  await writeCachedReview(roomId, payload, identity)
  await savePersonalPuzzles(roomId, payload, options)
  return { analysis: payload, cached: false }
}

/**
 * Whether a review at this depth is already computed.
 *
 * The page polls this to decide whether to show a spinner, so that a reload lands
 * on the review rather than on a loading state for work that is already done.
 */
export async function hasCachedAnalysis(
  roomId: string,
  engineDepth?: number
): Promise<boolean> {
  return hasCachedReview(roomId, engineDepth ? identityAt(engineDepth) : DEFAULT_IDENTITY)
}

/**
 * Files the human seats' puzzles after a review is available.
 *
 * Best effort: the review is the page's answer, and a failure to record a
 * personal puzzle must not turn a successful analysis into an error. The game is
 * read only where the caller did not already supply it, which is every site
 * review that let the service load its own room.
 */
async function savePersonalPuzzles(
  roomId: string,
  analysis: GameAnalysis,
  options: {
    game?: GameForAnalysis & { botRating?: number | null }
    puzzleSource?: {
      source: PlayerPuzzleSource
      sourceGameId: string
      gameUrl?: string | null
    }
  }
): Promise<void> {
  if (!analysis.available) return
  try {
    const game = options.game ?? (await readGameForAnalysis(roomId).catch(() => null))
    if (!game) return
    const source = options.puzzleSource ?? { source: 'site' as const, sourceGameId: roomId }
    await generateAndSavePlayerPuzzles({
      analysis,
      game,
      source: source.source,
      sourceGameId: source.sourceGameId,
      gameUrl: source.gameUrl,
    })
  } catch (error) {
    console.warn('[puzzles] personal puzzle generation skipped', error)
  }
}

async function computeAnalysis(
  roomId: string,
  snapshot: ReviewOutcome,
  engineDepth: number,
  providedGame?: GameForAnalysis & { botRating?: number | null },
  priority: 'high' | 'low' = 'low',
  engineBudgetSeconds?: number
): Promise<GameAnalysis> {
  const game = providedGame ?? (await readGameForAnalysis(roomId))
  if (!game) {
    throw new AnalysisError(
      'ROOM_NOT_ANALYSABLE',
      404,
      'No game with stored moves was found for this room.'
    )
  }

  // Every position is scored, including the opening.
  //
  // The anti-cheat analyser skips the opening because opening play is not evidence
  // about a player's strength. A review is the opposite case: the opening is part of
  // the game and the move list has to show every move that was played. The opening
  // is labelled Book rather than dropped, so nothing disappears and nothing is
  // mistaken for the player's own decision.
  const analysis = await analyseGame(game, {
    skipOpeningPlies: 0,
    // Judged from the opening, even a short game has enough moves to say something
    // about. The anti-cheat floor of 16 exists to make its statistics meaningful,
    // which is not a requirement for showing a player what they played.
    minPlies: 1,
    engineDepth,
    priority,
    engineBudgetSeconds,
  })

  const [whiteRating, blackRating] = await Promise.all([
    ratingFor(game.whiteKey),
    ratingFor(game.blackKey),
  ])

  const review = buildReview(
    analysis,
    game.startFen,
    game.moves.map((move) => ({
      san: move.san,
      fromSquare: move.fromSquare,
      toSquare: move.toSquare,
    })),
    { white: game.whiteName, black: game.blackName },
    { whiteRating, blackRating }
  )

  const botColor = botColorOf(game.opponentIsBot, game.whiteName, game.blackName)

  // Logged here rather than returned: the page is shown a Persian sentence and the
  // reason is a Node error, but the difference between "the engine would not load"
  // and "this game could not be replayed" is the whole diagnosis and neither is
  // visible from the response.
  if (!review.available) {
    console.warn(
      `[analysis] no verdicts produced for room ${roomId}:`,
      analysis.skippedReason ?? 'the engine returned no evaluations'
    )
  }

  const whiteSeat: WireSeat = {
    name: game.whiteName,
    playerId: game.whiteKey,
    rating: whiteRating,
    isBot: botColor === 'white',
    botRating: botColor === 'white' ? game.botRating ?? null : null,
  }
  const blackSeat: WireSeat = {
    name: game.blackName,
    playerId: game.blackKey,
    rating: blackRating,
    isBot: botColor === 'black',
    botRating: botColor === 'black' ? game.botRating ?? null : null,
  }

  return buildWireAnalysis(
    roomId,
    snapshot,
    analysis,
    review,
    game.moves.length,
    { white: whiteSeat, black: blackSeat }
  )
}

/** The stored rating for a seat, or null when it has none. */
async function ratingFor(playerKey: string | null): Promise<number | null> {
  if (!playerKey) return null
  try {
    const stored = await readRating(playerKey)
    return stored?.rating ?? null
  } catch {
    // The review is the point of this page. A missing rating is decoration, and must
    // not be the reason the page fails.
    return null
  }
}

export { PROVIDER_REVIEW_KEY_PREFIX } from './review-store'

export type { GameReview }