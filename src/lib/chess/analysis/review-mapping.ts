import type { GameAnalysis as MeasuredGameAnalysis } from '@/lib/chess/anti-cheat/types'
import type { ClassifiedMove, GameReview, PlayerReview } from '@/lib/chess/anti-cheat/review'
import { MAIA_OPPONENT_NAME } from '@/lib/chess/maia/levels'
import type { PlayerColor } from '@/lib/chess/types'
import type { AnalysisMove, AnalysisPlayer, GameAnalysis } from './types'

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
 * One seat as the page needs it, before the review is attached.
 *
 * The name, rating and bot badge are not properties of how well the player moved, so
 * they come from the caller: the server reads them from the game and the profile
 * table, the browser reads them from the room snapshot. Everything here is a fact
 * about the seat rather than about the play.
 */
export interface WireSeat {
  name: string | null
  playerId: string | null
  rating: number | null
  isBot: boolean
  botRating: number | null
}

/**
 * Turns a measured game and its classified review into the review the analysis page
 * draws.
 *
 * Shared by the server route and the browser's bot-game review, because a review built
 * on the reader's device has to look exactly like one built on the server: the same
 * classes, the same accuracy, the same words. The only thing the two callers supply
 * differently is the seats, which is where the game came from.
 */
export function buildWireAnalysis(
  roomId: string,
  snapshot: ReviewOutcome,
  analysis: MeasuredGameAnalysis,
  review: GameReview,
  totalPlies: number,
  seats: { white: WireSeat; black: WireSeat }
): GameAnalysis {
  return {
    roomId,
    status: snapshot.status,
    white: seatFor(review.white, seats.white),
    black: seatFor(review.black, seats.black),
    result: resultFor(snapshot),
    available: review.available,
    unavailableReason: review.available
      ? null
      : unavailableReason(totalPlies, analysis.skippedReason),
    reviewedPlies: review.white.moves.length + review.black.moves.length,
    totalPlies,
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
function seatFor(review: PlayerReview, seat: WireSeat): AnalysisPlayer {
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
    name: seat.name ?? review.name,
    rating: seat.rating,
    isBot: seat.isBot,
    botRating: seat.botRating,
    playerId: seat.playerId,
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
export function botColorOf(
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
export function resultFor(snapshot: ReviewOutcome): GameAnalysis['result'] {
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
export function unavailableReason(moveCount: number, skippedReason: string | null): string {
  if (moveCount === 0) return 'این بازی هیچ حرکتی ندارد و قابل تحلیل نیست.'
  if (skippedReason?.includes('engine could not be started')) {
    return 'موتور تحلیل در این سرور در دسترس نیست، پس حرکت‌ها ارزیابی نشده‌اند. بازی و فهرست حرکت‌ها همچنان قابل مشاهده است.'
  }
  if (skippedReason?.includes('below the minimum')) {
    return 'این بازی آن‌قدر کوتاه بوده که حرکت‌هایش قابل ارزیابی نبوده‌اند.'
  }
  return 'تحلیل حرکت‌به‌حرکت این بازی در دسترس نیست، اما بازی و فهرست حرکت‌ها همچنان قابل مشاهده است.'
}
