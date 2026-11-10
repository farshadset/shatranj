import { buildReview } from '@/lib/chess/anti-cheat/review'
import type { GameForAnalysis } from '@/lib/chess/anti-cheat/types'
import type { ClassifiedMove, GameReview, PlayerReview } from '@/lib/chess/anti-cheat/review'
import { analyseGame } from '@/lib/chess/anti-cheat/replay'
import { readGameForAnalysis } from '@/lib/chess/anti-cheat/store'
import { readRating } from '@/lib/chess/supabase-game-store'
import { MAIA_OPPONENT_NAME } from '@/lib/chess/maia/levels'
import type { PlayerColor } from '@/lib/chess/types'
import {
  dropCachedReview,
  REVIEW_ENGINE_DEPTH,
  hasCachedReview,
  readCachedReview,
  writeCachedReview,
  REVIEW_VERSION,
  type ReviewIdentity,
} from './review-store'
import type { AnalysisMove, AnalysisPlayer, GameAnalysis } from './types'

/**
 * What a stored review has to match to be served, which is the depth the analysis ran
 * at and the version of the review itself.
 *
 * The depth is read from the analyser rather than repeated here, so that tuning it
 * invalidates every stored review on its own. That is the point: a review is only
 * worth keeping if it is the answer the page would give now, and a row that outlives a
 * change to the thing that produced it is a row quietly lying.
 */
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
 * The part of a room state the review's wording needs.
 *
 * A live room carries a full snapshot; a game reviewed from its record carries only
 * what the words on the page need — how it ended and, where it matters, why. The
 * room's shape satisfies this by structure, so either kind of caller hands over the
 * same field.
 */
export interface ReviewOutcome {
  status: string
  winner?: PlayerColor | null
  drawReason?: string | null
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
  }
): Promise<{ analysis: GameAnalysis; cached: boolean }> {
  const { snapshot } = options
  const identity = options.engineDepth ? identityAt(options.engineDepth) : DEFAULT_IDENTITY

  if (options.force) {
    await dropCachedReview(roomId)
  } else {
    const stored = await readCachedReview(roomId, identity)
    if (stored) return { analysis: stored, cached: true }
  }

  const payload = await computeAnalysis(roomId, snapshot, identity.engineDepth, options.game)
  await writeCachedReview(roomId, payload, identity)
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

async function computeAnalysis(
  roomId: string,
  snapshot: ReviewOutcome,
  engineDepth: number,
  providedGame?: GameForAnalysis & { botRating?: number | null }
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
  })

  const review = buildReview(
    analysis,
    game.startFen,
    game.moves.map((move) => ({
      san: move.san,
      fromSquare: move.fromSquare,
      toSquare: move.toSquare,
    })),
    { white: game.whiteName, black: game.blackName }
  )

  const [whiteRating, blackRating] = await Promise.all([
    ratingFor(game.whiteKey),
    ratingFor(game.blackKey),
  ])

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

  return {
    roomId,
    status: snapshot.status,
    white: seatFor(review.white, game.whiteName, game.whiteKey, whiteRating, botColor === 'white', botColor === 'white' ? game.botRating : null),
    black: seatFor(review.black, game.blackName, game.blackKey, blackRating, botColor === 'black', botColor === 'black' ? game.botRating : null),
    result: resultFor(snapshot),
    available: review.available,
    unavailableReason: review.available
      ? null
      : unavailableReason(game.moves.length, analysis.skippedReason),
    reviewedPlies: review.white.moves.length + review.black.moves.length,
    totalPlies: game.moves.length,
    whiteMoves: review.white.moves.map(toWireMove),
    blackMoves: review.black.moves.map(toWireMove),
    arc: review.arc,
  }
}

/** The classified move in the shape the wire uses. */
function toWireMove(move: ClassifiedMove): AnalysisMove {
  return {
    ply: move.ply,
    san: move.san,
    from: move.from,
    to: move.to,
    piece: move.piece,
    color: move.color,
    class: move.class,
    expectedPointsLost: move.expectedPointsLost,
    cpLoss: move.cpLoss,
    isBestMove: move.isBestMove,
    bestMoveSan: move.bestMoveSan,
    bestMoveFrom: move.bestMoveFrom,
    bestMoveTo: move.bestMoveTo,
    note: move.note,
    evalBeforeCp: move.evalBeforeCp,
    evalAfterCp: move.evalAfterCp,
    thinkMs: move.thinkMs,
  }
}

/**
 * One seat, as the page draws it.
 *
 * The review supplies the tally and the estimated level. The name, rating and bot
 * badge come from elsewhere, because none of them is a property of how well the
 * player moved and reconstructing them from the review would mean guessing.
 */
function seatFor(
  review: PlayerReview,
  storedName: string | null,
  playerId: string | null,
  rating: number | null,
  isBot: boolean,
  botRating: number | null = null
): AnalysisPlayer {
  // The moves are dropped because they are sent once, at the top level, rather than
  // twice. A player has one list split by colour so the move list can pair the two
  // sides up by row, and repeating every move inside each seat's summary would make
  // the payload twice the size for no gain.
  const { moves, ...summary } = review
  void moves
  return {
    ...summary,
    // The stored name wins over the review's fallback, which is only ever the colour
    // and would replace a real name with it.
    name: storedName ?? review.name,
    rating,
    isBot,
    botRating,
    playerId,
  }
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

/**
 * Which seat the bot took.
 *
 * The game stores one flag for the whole game rather than per seat, so the seat's
 * name is the only thing that says which side it was on. The room writes the bot's
 * name from a constant, which is what is matched on: matching on the word "bot"
 * loosely would also match a human who chose that for their username.
 */
function botColorOf(
  opponentIsBot: boolean,
  whiteName: string | null,
  blackName: string | null
): 'white' | 'black' | null {
  if (!opponentIsBot) return null
  const named = (name: string | null) => (name ?? '').startsWith(MAIA_OPPONENT_NAME)
  if (named(blackName)) return 'black'
  if (named(whiteName)) return 'white'
  // The flag is set and neither name carries the marker, which is a game created
  // before the name was written. The bot is seated second by the room, so Black is
  // the only seat it can have been.
  return 'black'
}

/** The result as a number and a word, for the header. */
function resultFor(snapshot: ReviewOutcome): GameAnalysis['result'] {
  if (snapshot.status === 'waiting') return { score: null, label: 'در انتظار حریف' }
  if (snapshot.status === 'active') return { score: null, label: 'در حال بازی' }
  if (snapshot.status === 'draw') {
    // A game abandoned in the opening was never played, so it reports no result
    // rather than a draw: nothing was won.
    if (snapshot.drawReason?.startsWith('aborted:')) {
      return { score: null, label: 'بازی لغو شد' }
    }
    return {
      score: 0.5,
      label: snapshot.drawReason ? `مساوی — ${snapshot.drawReason}` : 'مساوی',
    }
  }
  if (snapshot.winner === 'white') return { score: 1, label: 'برد سفید' }
  if (snapshot.winner === 'black') return { score: 0, label: 'برد مشکی' }
  return { score: null, label: 'پایان یافت' }
}

/**
 * Why there is no review, in words a player can act on.
 *
 * Says so plainly, because the alternative on screen is a game of moves with no
 * verdicts on them and no explanation, which reads as a broken page rather than as
 * a feature that needs a server-side engine. The engine's own message stays in the
 * server log: it is a diagnostic, and an English error string shown to a Persian
 * player reads as a fault rather than as the explanation.
 */
function unavailableReason(moveCount: number, skippedReason: string | null): string {
  if (moveCount === 0) return 'این بازی هیچ حرکتی ندارد و قابل تحلیل نیست.'
  if (skippedReason?.includes('engine could not be started')) {
    return 'موتور تحلیل در این سرور در دسترس نیست، پس حرکت‌ها ارزیابی نشده‌اند. بازی و فهرست حرکت‌ها همچنان قابل مشاهده است.'
  }
  if (skippedReason?.includes('below the minimum')) {
    return 'این بازی آن‌قدر کوتاه بوده که حرکت‌هایش قابل ارزیابی نبوده‌اند.'
  }
  return 'تحلیل حرکت‌به‌حرکت این بازی در دسترس نیست، اما بازی و فهرست حرکت‌ها همچنان قابل مشاهده است.'
}

export { PROVIDER_REVIEW_KEY_PREFIX } from './review-store'

export type { GameReview }