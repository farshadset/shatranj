import type { EngineResult } from '../anti-cheat/replay-core'

/**
 * The engine's answers, kept in the reader's own browser.
 *
 * A bot game asks the browser's engine about every position it reaches, once for the
 * live bar and again when the finished game is reviewed. Those are the same positions
 * and the same depth, so the second question is already answered: keeping the answers
 * under the FEN is what makes the review of a bot game open at once instead of
 * re-searching the whole game.
 *
 * The key is the position and the depth, the same identity the server's
 * `engine_answers` uses. The width is not part of the key: an answer with four lines is
 * an answer to a one-line question, so a narrower request reads a wider answer and only
 * a request for more lines than are stored searches again.
 *
 * A cache that cannot be written is a cache with nothing in it, never an error: local
 * storage is unavailable in some private windows and full in others, and the analysis
 * still works, it only pays for the search twice.
 */

const CACHE_KEY = 'chillichess.engine-answers.v1'
const MAX_ENTRIES = 4000
const PERSIST_DELAY_MS = 400

interface StoredAnswer extends EngineResult {
  /** When the answer was written, used only to keep the newest entries. */
  at: number
}

let answers: Map<string, StoredAnswer> | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let dirty = false

function keyOf(fen: string, depth: number): string {
  return `${depth}|${fen}`
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function load(): Map<string, StoredAnswer> {
  if (answers) return answers
  answers = new Map()
  const store = storage()
  if (!store) return answers
  try {
    const raw = store.getItem(CACHE_KEY)
    if (!raw) return answers
    const parsed = JSON.parse(raw) as Record<string, StoredAnswer>
    for (const [key, value] of Object.entries(parsed)) {
      if (
        value &&
        typeof value.uci === 'string' &&
        typeof value.cp === 'number' &&
        Array.isArray(value.topMoves)
      ) {
        answers.set(key, value)
      }
    }
  } catch {
    // A corrupt cache is a cache with no answers. The caller searches, which is the
    // same thing it would do on a cold browser.
  }
  return answers
}

function persist(): void {
  dirty = false
  const store = storage()
  if (!store || !answers) return
  try {
    const entries = [...answers.entries()]
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_ENTRIES)
    store.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // Quota exceeded or storage disabled: the in-memory answers still serve this page.
  }
}

function schedulePersist(): void {
  dirty = true
  if (timer !== null) return
  timer = setTimeout(() => {
    timer = null
    if (dirty) persist()
  }, PERSIST_DELAY_MS)
}

if (typeof window !== 'undefined') {
  // The timer may not fire if the reader closes the tab, and a review is exactly the
  // thing they may close the tab over. `pagehide` is the last reliable moment to write.
  window.addEventListener('pagehide', () => {
    if (dirty) persist()
  })
}

/** The stored answer for a position, or null when it is not wide enough. */
export function readCachedBrowserAnswer(
  fen: string,
  depth: number,
  width: number
): EngineResult | null {
  const entry = load().get(keyOf(fen, depth))
  if (!entry || entry.topMoves.length < width) return null
  return { uci: entry.uci, cp: entry.cp, topMoves: entry.topMoves }
}

/**
 * Stores an answer, replacing an earlier one unless the earlier one has more lines.
 *
 * A narrower answer is not a replacement for a wider one: a four-line answer asked for
 * by the live bar must not be overwritten by a one-line answer asked for by the
 * continuation of an engine line, or the review that reads four lines would search the
 * position again.
 */
export function writeCachedBrowserAnswer(
  fen: string,
  depth: number,
  answer: EngineResult
): void {
  const map = load()
  const key = keyOf(fen, depth)
  const existing = map.get(key)
  if (existing && existing.topMoves.length > answer.topMoves.length) return
  map.set(key, { ...answer, at: Date.now() })
  schedulePersist()
}
