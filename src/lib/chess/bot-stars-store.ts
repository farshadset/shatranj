import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'

/**
 * Bot stars, read and written against the database.
 *
 * One row per player identity per bot rung: the best star count a win against
 * that rung earned. The awarding itself is the database's job (`award_bot_star`
 * does the greatest-of upsert), so a weaker re-win cannot take stars back even
 * with two instances writing at once.
 *
 * The identity is the browser's own `client_id` — the same identity bot games
 * resume by — so a guest keeps their stars and a signed-in account keeps theirs,
 * but the two are not one history. That is the same trade the open-game offer
 * makes, and chess.com's crowns are per-account too.
 */

export interface BotStarEntry {
  /** 1–3, the best ever earned against this rung. */
  stars: number
  /** The accuracy the winning game was judged at, 0–100. */
  accuracy: number
}

/**
 * Every rung this identity has earned stars on, keyed by the rung's id (`rating`
 * as a string — the same id the picker's cards carry).
 */
export async function readBotStars(clientId: string): Promise<Record<string, BotStarEntry>> {
  const client = getSupabaseAdmin()
  if (!client) return {}

  // `bot_stars` is not in the generated types the profile store reads through, so
  // the table is named through the same escape hatch the news store uses: the row
  // shape is asserted once here and nowhere else.
  const { data, error } = await client
    .from('bot_stars' as never)
    .select('bot_tier_id, stars, accuracy')
    .eq('client_id', clientId)
  if (error) {
    // A read that fails is not a reason to empty the cards — but it is also not
    // something to swallow silently: an unset table and a network fault look the
    // same from the picker otherwise.
    console.warn('[bot-stars] could not read stars', error)
    return {}
  }

  const rows = ((data ?? []) as unknown) as Array<{
    bot_tier_id: string
    stars: number
    accuracy: number | null
  }>
  const map: Record<string, BotStarEntry> = {}
  for (const row of rows) {
    if (row.accuracy === null) continue
    map[row.bot_tier_id] = { stars: row.stars, accuracy: row.accuracy }
  }
  return map
}

/**
 * Records one win's verdict under identity + rung, and answers the stored count.
 *
 * The count returned is the stored one — the greatest so far — rather than this
 * game's, so the caller can show the badge that stands after the upsert.
 */
export async function awardBotStars(input: {
  clientId: string
  botTierId: string
  stars: 1 | 2 | 3
  accuracy: number
  roomId: string
}): Promise<number> {
  const client = getSupabaseAdmin()
  if (!client) throw new Error('Supabase is not configured on this server.')

  // The generated types predate the function, so the call goes through the same
  // escape hatch the reads do: the argument names are the SQL function's, asserted
  // once here. Bound to the client: `rpc` reads `this.rest`, so a detached
  // reference throws before the request is ever made.
  const rpc = client.rpc.bind(client) as unknown as (
    name: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const { data, error } = await rpc('award_bot_star', {
    p_client_id: input.clientId,
    p_bot_tier_id: input.botTierId,
    p_stars: input.stars,
    p_accuracy: input.accuracy,
    p_room_id: input.roomId,
  })
  if (error) throw new Error(`[bot-stars] award failed: ${error.message}`)
  return Number(data ?? input.stars)
}
