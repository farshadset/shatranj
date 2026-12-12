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

/**
 * A small in-process LRU in front of the table.
 *
 * The table is one round trip away; the same review asks about dozens of positions,
 * and the same opening comes back in game after game. Keeping the newest few hundred
 * answers in memory turns those repeats into a map lookup without growing without
 * bound. It is per process and dies with it, which is fine: it is a shortcut, not a
 * source of truth.
 */
const MEMORY_LIMIT = 400
const memory = new Map<string, EngineAnswer>()

function memoryKey(fen: string, identity: AnswerIdentity): string {
  return `${positionKey(fen)}|${identity.engineDepth}|${identity.engineVariant}|${
    identity.answerVersion ?? ANSWER_VERSION
  }`
}

function memoryGet(key: string): EngineAnswer | null {
  const hit = memory.get(key)
  if (!hit) return null
  memory.delete(key)
  memory.set(key, hit)
  return hit
}

function memorySet(key: string, answer: EngineAnswer): void {
  memory.delete(key)
  memory.set(key, answer)
  if (memory.size > MEMORY_LIMIT) {
    const oldest = memory.keys().next().value
    if (oldest !== undefined) memory.delete(oldest)
  }
}

/**
 * Hits and misses since this process started.
 *
 * Read by the scale page to answer the only question that matters about the cache:
 * how much of the searching it actually removes. Reset by a deploy, so it is a
 * current reading rather than a lifetime total.
 */
const cacheStats = { hits: 0, misses: 0, memoryHits: 0, deeperHits: 0 }

export function engineCacheStats(): {
  hits: number
  misses: number
  memoryHits: number
  deeperHits: number
  hitRate: number
} {
  const total = cacheStats.hits + cacheStats.misses
  return {
    ...cacheStats,
    hitRate: total === 0 ? 0 : Math.round((cacheStats.hits / total) * 100),
  }
}

function noteLookup(found: boolean, fromMemory: boolean, deeper: boolean): void {
  if (found) {
    cacheStats.hits += 1
    if (fromMemory) cacheStats.memoryHits += 1
    if (deeper) cacheStats.deeperHits += 1
  } else {
    cacheStats.misses += 1
  }
  const total = cacheStats.hits + cacheStats.misses
  if (total > 0 && total % 100 === 0) {
    const stats = engineCacheStats()
    console.info('[engine-cache]', {
      lookups: total,
      hitRate: `${stats.hitRate}%`,
      memoryHits: stats.memoryHits,
      deeperHits: stats.deeperHits,
    })
  }
}

/** The stored answer for a position, or null when there is nothing usable. */
export async function readCachedAnswer(
  fen: string,
  identity: AnswerIdentity
): Promise<EngineAnswer | null> {
  const key = memoryKey(fen, identity)
  const fromMemory = memoryGet(key)
  if (fromMemory) {
    noteLookup(true, true, false)
    return fromMemory
  }

  const client = admin()
  if (!client) {
    noteLookup(false, false, false)
    return null
  }

  try {
    const { data, error } = await client
      .from('engine_answers')
      .select('san, uci, cp, top_moves, engine_depth')
      .eq('position_key', positionKey(fen))
      .gte('engine_depth', identity.engineDepth)
      .eq('engine_variant', identity.engineVariant)
      .eq('answer_version', identity.answerVersion ?? ANSWER_VERSION)
      // The nearest depth at or above the one asked for: a deeper answer is a
      // better answer to the same question, while a shallower one is not.
      .order('engine_depth', { ascending: true })
      .order('computed_at', { ascending: false })
      .limit(1)
    const row = (data ?? [])[0]
    if (error || !row) {
      noteLookup(false, false, false)
      return null
    }
    const answer: EngineAnswer = {
      san: row.san,
      uci: row.uci,
      cp: row.cp,
      topMoves: (row.top_moves ?? []) as EngineAnswer['topMoves'],
    }
    memorySet(key, answer)
    noteLookup(true, false, Number(row.engine_depth) > identity.engineDepth)
    return answer
  } catch {
    noteLookup(false, false, false)
    return null
  }
}

/** The stored answers for many positions, keyed by the FEN that was asked about. */
export async function readCachedAnswers(
  fens: string[],
  identity: AnswerIdentity
): Promise<Map<string, EngineAnswer>> {
  const answers = new Map<string, EngineAnswer>()
  const unique = [...new Set(fens)]
  const pending: string[] = []
  for (const fen of unique) {
    const hit = memoryGet(memoryKey(fen, identity))
    if (hit) {
      answers.set(fen, hit)
      noteLookup(true, true, false)
    } else {
      pending.push(fen)
    }
  }

  const client = admin()
  if (!client) {
    for (const fen of pending) noteLookup(false, false, false)
    return answers
  }

  try {
    // Chunked because PostgREST carries the `in` filter in the URL, and a long game
    // would otherwise make a query too long for the request line.
    for (let start = 0; start < pending.length; start += 100) {
      const chunk = pending.slice(start, start + 100)
      const { data, error } = await client
        .from('engine_answers')
        .select('fen, san, uci, cp, top_moves')
        .in('position_key', chunk.map(positionKey))
        .eq('engine_depth', identity.engineDepth)
        .eq('engine_variant', identity.engineVariant)
        .eq('answer_version', identity.answerVersion ?? ANSWER_VERSION)
      if (error) continue
      for (const row of data ?? []) {
        if (!chunk.includes(row.fen)) continue
        const answer: EngineAnswer = {
          san: row.san,
          uci: row.uci,
          cp: row.cp,
          topMoves: (row.top_moves ?? []) as EngineAnswer['topMoves'],
        }
        answers.set(row.fen, answer)
        memorySet(memoryKey(row.fen, identity), answer)
      }
    }
  } catch {
    // A cache that cannot be read is a cache that has no answers. The caller searches.
  }
  for (const fen of pending) noteLookup(answers.has(fen), false, false)
  return answers
}

/** Stores an answer, replacing any earlier one for the same position. */
export async function writeCachedAnswer(
  fen: string,
  answer: EngineAnswer,
  identity: AnswerIdentity
): Promise<void> {
  await writeCachedAnswers([{ fen, answer }], identity)
}

/**
 * Stores a batch of answers in one write.
 *
 * The review path uses this every few positions: a pass that dies on the day's
 * budget then resumes after the last written batch instead of searching the whole
 * game again. One upsert per batch rather than one per position keeps the writes
 * from competing with the engine for the request's time.
 */
export async function writeCachedAnswers(
  entries: Array<{ fen: string; answer: EngineAnswer }>,
  identity: AnswerIdentity
): Promise<void> {
  if (entries.length === 0) return
  for (const entry of entries) memorySet(memoryKey(entry.fen, identity), entry.answer)

  const client = admin()
  if (!client) return

  try {
    // The conflict target is the table's identity key, not `position_key`.
    //
    // The unique constraint is on (position_key, engine_depth, engine_variant,
    // answer_version), because the same position answered at two depths is two
    // answers and the read asks for exactly one. Conflicting on `position_key` alone
    // matched no constraint, so every write answered 42P10 and was dropped — which is
    // why pressing the key re-searched every position of the line, every time.
    const { error } = await client.from('engine_answers').upsert(
      entries.map(({ fen, answer }) => ({
        position_key: positionKey(fen),
        fen,
        san: answer.san,
        uci: answer.uci,
        cp: answer.cp,
        top_moves: answer.topMoves as unknown as Json,
        engine_depth: identity.engineDepth,
        engine_variant: identity.engineVariant,
        answer_version: identity.answerVersion ?? ANSWER_VERSION,
        computed_at: new Date().toISOString(),
      })),
      { onConflict: 'position_key,engine_depth,engine_variant,answer_version' }
    )
    // Not thrown. The caller has already paid for the search and is holding the
    // result; failing the request because it could not be written down would throw away
    // work that was successfully done.
    if (error) {
      console.warn(
        `[analysis] the answers for ${entries.length} positions were not cached: ${error.message}`
      )
    }
  } catch (error: unknown) {
    console.warn(
      '[analysis] the answers were not cached:',
      error instanceof Error ? error.message : String(error)
    )
  }
}
