import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import type { Json } from '@/lib/profile/database.types'

/**
 * Where the engine's answers are kept between requests.
 *
 * An answer is a search of seconds — the full build at depth sixteen is five of them on
 * a busy position — and a reader who presses the key, turns it off and presses it again
 * should not pay for the same searches twice. The position is the key, because the
 * position is what was asked about: the answer to it does not change, and the
 * continuation of an answer is not a position any game of ours ever reached.
 *
 * Nothing here throws. A cache that can fail a page is worse than no cache, because the
 * page then works slowly instead of not at all, so a missing configuration, a missing
 * table and a read error are all reported as a miss and the caller searches.
 */

/** What a stored answer has to match to be served. */
export interface AnswerIdentity {
  /** The depth the answer was searched at. */
  engineDepth: number
  /** The build of the engine that gave it. */
  engineVariant: string
  /** The shape of the answer itself. */
  answerVersion?: string
}

/**
 * The version of the answer's own shape.
 *
 * Bumped when what is kept about an answer changes, so that a row written before the
 * change is not served afterwards. A row that holds the engine's best move and none of
 * the alternatives is not a smaller answer to the same question — it is a different
 * question's answer — and the reader asking for the alternatives would be shown a
 * list with one move in it.
 */
export const ANSWER_VERSION = 'answer-v4'

/** The engine's answer for one position. */
export interface EngineAnswer {
  /** The move in the notation the page reads moves in. */
  san: string
  /** The same move in the engine's own notation. */
  uci: string
  /** The evaluation in centipawns, from the side to move's point of view. */
  cp: number
  /**
   * The engine's other answers for the same position, best first.
   *
   * The engine is asked for several lines at once, so the alternatives come out of the
   * same search that produced the best move. A reader who asks what the engine would
   * play is asking for the next best things as well, and this is where they are.
   */
  topMoves: Array<{ san: string; uci: string; cp: number }>
}

/**
 * A short, stable name for a position.
 *
 * The FEN itself is the name — it is the position, exactly, and two positions that
 * agree on every piece and every right are the same position to the engine. It is
 * shortened with a hash because it is a key and a key wants to be short, and the full
 * FEN is stored beside it so that a row can be read and checked by eye.
 */
export function positionKey(fen: string): string {
  let hash = 2166136261
  for (let index = 0; index < fen.length; index += 1) {
    hash ^= fen.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function admin() {
  // Deliberately not the throwing helper the other stores use. Here a null client means
  // the answer cannot be kept, and the correct response to that is to search.
  return getSupabaseAdmin()
}

/** The stored answer for a position, or null when there is nothing usable. */
export async function readCachedAnswer(
  fen: string,
  identity: AnswerIdentity
): Promise<EngineAnswer | null> {
  const client = admin()
  if (!client) return null

  try {
    const { data, error } = await client
      .from('engine_answers')
      .select('san, uci, cp, top_moves')
      .eq('position_key', positionKey(fen))
      .eq('engine_depth', identity.engineDepth)
      .eq('engine_variant', identity.engineVariant)
      .eq('answer_version', identity.answerVersion ?? ANSWER_VERSION)
      // Newest row rather than `maybeSingle`, so a duplicate left by a racing write is
      // a wasted row rather than a failed read.
      .order('computed_at', { ascending: false })
      .limit(1)
    const row = (data ?? [])[0]
    if (error || !row) return null
    return {
      san: row.san,
      uci: row.uci,
      cp: row.cp,
      topMoves: (row.top_moves ?? []) as EngineAnswer['topMoves'],
    }
  } catch {
    return null
  }
}

/** The stored answers for many positions, keyed by the FEN that was asked about. */
export async function readCachedAnswers(
  fens: string[],
  identity: AnswerIdentity
): Promise<Map<string, EngineAnswer>> {
  const client = admin()
  const answers = new Map<string, EngineAnswer>()
  if (!client) return answers

  const unique = [...new Set(fens)]
  try {
    // Chunked because PostgREST carries the `in` filter in the URL, and a long game
    // would otherwise make a query too long for the request line.
    for (let start = 0; start < unique.length; start += 100) {
      const chunk = unique.slice(start, start + 100)
      const { data, error } = await client
        .from('engine_answers')
        .select('fen, san, uci, cp, top_moves')
        .in('position_key', chunk.map(positionKey))
        .eq('engine_depth', identity.engineDepth)
        .eq('engine_variant', identity.engineVariant)
        .eq('answer_version', identity.answerVersion ?? ANSWER_VERSION)
      if (error) continue
      for (const row of data ?? []) {
        if (!unique.includes(row.fen)) continue
        answers.set(row.fen, {
          san: row.san,
          uci: row.uci,
          cp: row.cp,
          topMoves: (row.top_moves ?? []) as EngineAnswer['topMoves'],
        })
      }
    }
  } catch {
    // A cache that cannot be read is a cache that has no answers. The caller searches.
  }
  return answers
}

/** Stores an answer, replacing any earlier one for the same position. */
export async function writeCachedAnswer(
  fen: string,
  answer: EngineAnswer,
  identity: AnswerIdentity
): Promise<void> {
  const client = admin()
  if (!client) return

  try {
    const key = positionKey(fen)
    // Delete, then insert — not an upsert.
    //
    // The hosted project's `engine_answers` table has no unique constraint on
    // `position_key`, so every `on conflict` write answered 42P10 and was dropped: the
    // 268 rows it holds were written before the table drifted, and every search since
    // was paid for again. Measured 2026-11-10, pressing the key re-searched each
    // position of the line on every press. A delete by key needs no constraint and
    // matches the old upsert's one-row-per-position behavior.
    const { error: clearError } = await client
      .from('engine_answers')
      .delete()
      .eq('position_key', key)
    if (clearError) {
      console.warn(
        `[analysis] the answer for a position was not cached: ${clearError.message}`
      )
      return
    }
    const { error } = await client.from('engine_answers').insert({
      position_key: key,
      fen,
      san: answer.san,
      uci: answer.uci,
      cp: answer.cp,
      top_moves: answer.topMoves as unknown as Json,
      engine_depth: identity.engineDepth,
      engine_variant: identity.engineVariant,
      answer_version: identity.answerVersion ?? ANSWER_VERSION,
      computed_at: new Date().toISOString(),
    })
    // Not thrown. The caller has already paid for the search and is holding the
    // result; failing the request because it could not be written down would throw away
    // work that was successfully done.
    if (error) {
      console.warn(`[analysis] the answer for a position was not cached: ${error.message}`)
    }
  } catch (error: unknown) {
    console.warn(
      '[analysis] the answer for a position was not cached:',
      error instanceof Error ? error.message : String(error)
    )
  }
}
