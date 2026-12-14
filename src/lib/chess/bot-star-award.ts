import { getGameAnalysis } from '@/lib/chess/analysis/review-service'
import { awardBotStars } from '@/lib/chess/bot-stars-store'

/**
 * The star a bot game earned, from its review to the stored badge.
 *
 * One function because two places award stars now - the web request when the
 * laptop is not available, and the laptop (or the server's fallback) when the
 * review was queued - and they must agree about the bands and the storage or a
 * player could get different stars for the same game depending on who ran it.
 */

/**
 * The depth the star review runs at.
 *
 * Stars are a win badge, not the paid analysis page: depth 8 is the fastest pass and
 * the same ceiling the free plan already gives a full review. The old depth 12 made
 * every first win cost roughly three times the engine work for a badge nobody reads
 * move by move, and on a phone that had to fall back to the server it was the
 * difference between a result and a timeout.
 */
export const BOT_STAR_REVIEW_DEPTH = 8 as const

/**
 * The accuracy bands, as thirds of the scale so no band is rarer by design.
 *
 * 1–33 → one star, 34–66 → two, 67–100 → three. The split lives here and nowhere
 * else: it is a tuning decision, not a table shape, and tuning it is code review.
 */
export function starsForAccuracy(accuracy: number): 1 | 2 | 3 {
  if (accuracy >= 67) return 3
  if (accuracy >= 34) return 2
  return 1
}

export interface BotStarAward {
  /** Best-ever stars stored for this identity and rung. */
  stars: number
  /** Stars this game earned. */
  earned: number
  accuracy: number
}

/**
 * Reviews the finished game and awards its stars, or returns null when the review
 * produced no honest accuracy to band.
 */
export async function reviewAndAwardBotStars(input: {
  roomId: string
  humanColor: 'white' | 'black'
  clientId: string
  botTierId: string
  status: string
  winner?: string | null
  drawReason?: string | null
  depth?: number
}): Promise<BotStarAward | null> {
  const analysis = await getGameAnalysis(input.roomId, {
    snapshot: {
      status: input.status,
      winner: (input.winner ?? null) as 'white' | 'black' | null,
      drawReason: input.drawReason ?? null,
    },
    engineDepth: input.depth ?? BOT_STAR_REVIEW_DEPTH,
  })
  if (!analysis.available) return null

  const accuracy = analysis[input.humanColor].accuracy
  if (accuracy === null) return null

  const earned = starsForAccuracy(accuracy)
  const stars = await awardBotStars({
    clientId: input.clientId,
    botTierId: input.botTierId,
    stars: earned,
    accuracy,
    roomId: input.roomId,
  })
  return { stars, earned, accuracy }
}
