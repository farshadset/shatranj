/**
 * The daily anti-cheat audit's arithmetic, with no database in it.
 *
 * The policy: a small share of each day's games is audited, the owner's laptop
 * may do that work before the server does, and the server is the safety net
 * that runs at 02:00 Tehran time only if the laptop did not cover the minimum.
 *
 * These are the numbers both sides must agree on, so they live in one file:
 * the server planner, the laptop script and the tests all read them here.
 */

/** Games the server still audits even when a day had almost no games. */
export const AUDIT_MIN_GAMES = 5
/** Ceiling on the server's share for one day. */
export const AUDIT_MAX_SERVER_GAMES = 20
/** Share of a day's games that should be audited at all. */
export const AUDIT_PERCENT = 5
/** Screening depth. A flagged game is reviewed deeper by a person. */
export const AUDIT_ENGINE_DEPTH = 8
/** Games shorter than this carry too little signal to be worth an engine pass. */
export const AUDIT_MIN_PLIES = 16
/** Tehran time after which the server stops waiting for the laptop. */
export const AUDIT_SERVER_START_HOUR = 2
/** Laptop audits at or above this make the server's pass unnecessary. */
export const AUDIT_LAPTOP_COVER = AUDIT_MIN_GAMES
/** Tehran is UTC+03:30 and has had no daylight saving since 2022. */
const TEHRAN_OFFSET = '+03:30'

const DATE_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tehran',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const HOUR_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Tehran',
  hour: '2-digit',
  hour12: false,
})

/** The Tehran calendar day of a moment, as YYYY-MM-DD. */
export function iranDateKey(date: Date): string {
  const parts = DATE_FORMAT.formatToParts(date)
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${value('year')}-${value('month')}-${value('day')}`
}

/** The Tehran hour of a moment, 0-23. */
export function iranHour(date: Date): number {
  return Number(HOUR_FORMAT.format(date)) % 24
}

/** The day before a YYYY-MM-DD key. */
export function previousDay(key: string): string {
  const date = new Date(`${key}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

/** The UTC bounds of a Tehran calendar day, for queries on stored timestamps. */
export function dayBoundsUtc(key: string): { start: string; end: string } {
  const start = new Date(`${key}T00:00:00${TEHRAN_OFFSET}`)
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  return { start: start.toISOString(), end: end.toISOString() }
}

/** How many games of one day are worth auditing: the percentage, floored and capped. */
export function auditTarget(gameCount: number): number {
  if (!Number.isFinite(gameCount) || gameCount <= 0) return 0
  const share = Math.round((gameCount * AUDIT_PERCENT) / 100)
  return Math.min(AUDIT_MAX_SERVER_GAMES, Math.max(AUDIT_MIN_GAMES, share))
}

/** A small deterministic PRNG, seeded by a string, so a day's sample is reproducible. */
export function seededRandom(seed: string): () => number {
  let hash = 2166136261
  for (const character of seed) {
    hash ^= character.charCodeAt(0)
    hash = Math.imul(hash, 16777619)
  }
  let state = hash >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Picks `count` items without replacement, each with probability proportional to
 * its weight. Zero-weight items are never picked while a positive one remains.
 */
export function weightedSample<T>(
  items: readonly T[],
  weightOf: (item: T) => number,
  count: number,
  random: () => number,
): T[] {
  const pool = items.map((item) => ({ item, weight: Math.max(0, weightOf(item)) }))
  const picked: T[] = []
  while (picked.length < count && pool.length > 0) {
    const total = pool.reduce((sum, entry) => sum + entry.weight, 0)
    if (total <= 0) break
    let ticket = random() * total
    let index = pool.length - 1
    for (let candidate = 0; candidate < pool.length; candidate += 1) {
      ticket -= pool[candidate].weight
      if (ticket <= 0) {
        index = candidate
        break
      }
    }
    picked.push(pool[index].item)
    pool.splice(index, 1)
  }
  return picked
}

export type AuditAction = 'too-early' | 'nothing' | 'laptop-covered' | 'run'

export interface AuditDecision {
  /** The day whose games are being audited (the day before the Tehran "today"). */
  auditDay: string
  action: AuditAction
  /** What a full audit of that day is worth. */
  target: number
  /** How many games the server should still enqueue now. */
  serverGames: number
}

/**
 * What the server should do at this moment.
 *
 * Before 02:00 Tehran it does nothing: the laptop has the rest of the night to
 * cover the day. At or after 02:00 it skips the whole pass when the laptop has
 * already covered the minimum, and otherwise fills the target up to what the
 * laptop and earlier server passes have not done.
 */
export function decideAudit(input: {
  now: Date
  gameCount: number
  laptopGames: number
  serverGames: number
}): AuditDecision {
  const auditDay = previousDay(iranDateKey(input.now))
  const target = auditTarget(input.gameCount)
  if (iranHour(input.now) < AUDIT_SERVER_START_HOUR) {
    return { auditDay, action: 'too-early', target, serverGames: 0 }
  }
  if (target === 0) {
    return { auditDay, action: 'nothing', target, serverGames: 0 }
  }
  if (input.laptopGames >= AUDIT_LAPTOP_COVER) {
    return { auditDay, action: 'laptop-covered', target, serverGames: 0 }
  }
  const remaining = Math.max(0, target - input.laptopGames - input.serverGames)
  return {
    auditDay,
    action: remaining > 0 ? 'run' : 'nothing',
    target,
    serverGames: remaining,
  }
}
