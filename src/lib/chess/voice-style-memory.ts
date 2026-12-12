import type { Square } from 'chess.js'

import {
  classifyVoicePhrase,
  voiceSquareSequence,
  type VoicePattern,
  type VoicePreferences,
} from './voice-command'

/**
 * How this player speaks, learned from the commands that worked.
 *
 * The parser understands every style at once, so there is nothing to choose
 * between them most of the time. The exception is the two places where the words
 * genuinely underdetermine the move: «ای» is both the a-file and the e-file in
 * Persian, and two bare squares do not say which is the origin. Both can be
 * learned from what the player then actually played, and this is where those
 * counts live. The rest of the counts are the classification itself: Persian or
 * English or mixed, formal or colloquial, Latin squares or Persian letter names.
 *
 * Per browser and per device, like the board skin: it describes one person's way
 * of speaking, and it is a preference, not an account setting.
 */

const STORAGE_KEY = 'chillichess.voice-style-memory.v1'
const MAX_COUNT = 9999

type Store = {
  patterns: Partial<Record<VoicePattern, number>>
  eeFile: { a: number; e: number }
  originFirst: { first: number; last: number }
}

/**
 * The browser's store, or null where there is none (the server, a unit test).
 *
 * Read off globalThis rather than `window` so a test can stand a small storage in
 * its place and check the learning without a browser.
 */
function storage(): Storage | null {
  return (globalThis as { localStorage?: Storage }).localStorage ?? null
}

function emptyStore(): Store {
  return {
    patterns: {},
    eeFile: { a: 0, e: 0 },
    originFirst: { first: 0, last: 0 },
  }
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(MAX_COUNT, Math.floor(value))
    : 0
}

function read(): Store {
  const memory = storage()
  if (!memory) return emptyStore()
  try {
    const raw = memory.getItem(STORAGE_KEY)
    if (!raw) return emptyStore()
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return emptyStore()
    }
    const record = parsed as Record<string, unknown>
    const store = emptyStore()
    const patterns = record.patterns
    if (patterns && typeof patterns === 'object' && !Array.isArray(patterns)) {
      for (const [name, value] of Object.entries(patterns as Record<string, unknown>)) {
        const amount = count(value)
        if (amount > 0) store.patterns[name as VoicePattern] = amount
      }
    }
    const eeFile = record.eeFile as Record<string, unknown> | undefined
    store.eeFile.a = count(eeFile?.a)
    store.eeFile.e = count(eeFile?.e)
    const originFirst = record.originFirst as Record<string, unknown> | undefined
    store.originFirst.first = count(originFirst?.first)
    store.originFirst.last = count(originFirst?.last)
    return store
  } catch {
    // A corrupt store costs the preferences, never the move.
    return emptyStore()
  }
}

function write(store: Store): void {
  const memory = storage()
  if (!memory) return
  try {
    memory.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // Private mode, a full quota: the parser falls back to its documented defaults.
  }
}

function bump(store: Store, pattern: VoicePattern): void {
  store.patterns[pattern] = Math.min(MAX_COUNT, (store.patterns[pattern] ?? 0) + 1)
}

/**
 * One command that was understood, and optionally the move it became.
 *
 * The move is what turns a sentence into a lesson: the squares it names, compared
 * with the move that was played, say whether this player puts the origin or the
 * destination first, and which file «ای» meant when only one of the two squares is
 * on a or e.
 */
export function rememberVoicePhrase(
  phrase: string,
  move?: { from: Square; to: Square },
): void {
  const text = phrase.trim()
  if (!text) return
  const store = read()
  for (const pattern of classifyVoicePhrase(text)) bump(store, pattern)

  if (move) {
    const sequence = voiceSquareSequence(text)
    const fromIndex = sequence.indexOf(move.from)
    const toIndex = sequence.indexOf(move.to)
    if (fromIndex >= 0 && toIndex >= 0 && fromIndex !== toIndex) {
      if (fromIndex < toIndex) store.originFirst.first += 1
      else store.originFirst.last += 1
    }

    // «ای» with one square on a/e and the other elsewhere: the played move is the
    // only evidence of which file the recogniser's homophone meant.
    if (text.split(/\s+/).includes('ای')) {
      const files = [move.from[0], move.to[0]].filter(
        (file) => file === 'a' || file === 'e',
      )
      if (files.length === 1) {
        store.eeFile[files[0] as 'a' | 'e'] += 1
      }
    }
  }

  write(store)
}

/**
 * What the counts are confident enough to change.
 *
 * A single sentence is an accident, not a habit, so a preference needs at least
 * two observations and a strict majority. Ties and thin evidence return nothing,
 * and the parser keeps its documented defaults.
 */
export function voiceStylePreferences(): VoicePreferences {
  const store = read()
  const preferences: VoicePreferences = {}

  const ee = store.eeFile
  if (ee.a + ee.e >= 2 && ee.a !== ee.e) {
    preferences.eeFile = ee.a > ee.e ? 'a' : 'e'
  }

  const order = store.originFirst
  if (order.first + order.last >= 2 && order.first !== order.last) {
    preferences.originFirst = order.first > order.last
  }

  return preferences
}

/** The classification counts, for tests and for a future "how do I speak" panel. */
export function voicePatternCounts(): Partial<Record<VoicePattern, number>> {
  return read().patterns
}

export function clearVoiceStyleMemory(): void {
  const memory = storage()
  if (!memory) return
  try {
    memory.removeItem(STORAGE_KEY)
  } catch {
    // Nothing to do: the memory is optional.
  }
}
