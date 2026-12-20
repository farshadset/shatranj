/**
 * The club war's rules, as arithmetic rather than as prose.
 *
 * These are the only pieces of the system that can be checked without a database:
 * who sits in which group, when a war runs, what a place is worth, and what a club
 * may call itself. The SQL functions in `20261201170000_clubs.sql` implement the same
 * decisions transactionally; `tests/e2e/clubs-pure.spec.ts` pins the shapes both sides
 * have to agree on.
 */

import { filterChatText, NAME_BLOCKED_MESSAGE } from '@/lib/moderation/chat-filter'

export const CLUB_NAME_MIN = 3
export const CLUB_NAME_MAX = 7
export const CLUB_DESCRIPTION_MAX = 30
export const CLUB_TAG_PATTERN = /^[A-Z0-9]{2,5}$/
export const CLUB_TAG_MAX = 5
export const WAR_DURATION_DAYS = 7

export const CLUB_EMBLEMS = [
  'bolt',
  'crown',
  'flame',
  'shield',
  'star',
  'dragon',
  'knight',
  'rocket',
] as const

export type ClubEmblem = (typeof CLUB_EMBLEMS)[number]

const EMBLEM_LABELS: Record<ClubEmblem, string> = {
  bolt: 'صاعقه',
  crown: 'تاج',
  flame: 'شعله',
  shield: 'سپر',
  star: 'ستاره',
  dragon: 'اژدها',
  knight: 'اسب',
  rocket: 'موشک',
}

const EMBLEM_TAGS: Record<ClubEmblem, string> = {
  bolt: 'BOLT',
  crown: 'CROWN',
  flame: 'FLAME',
  shield: 'SHLD',
  star: 'STAR',
  dragon: 'DRGN',
  knight: 'KNGT',
  rocket: 'RCKT',
}

/** Clubs created without a tag form still need one for the war tables and listings. */
export function clubTagForEmblem(emblem: ClubEmblem): string {
  return EMBLEM_TAGS[emblem]
}

export function isClubEmblem(value: unknown): value is ClubEmblem {
  return typeof value === 'string' && (CLUB_EMBLEMS as readonly string[]).includes(value)
}

export function emblemLabel(emblem: string): string {
  return isClubEmblem(emblem) ? EMBLEM_LABELS[emblem] : EMBLEM_LABELS.bolt
}

/**
 * How many clubs go in each group, in seat order.
 *
 * Chunks of four. A remainder of three is kept whole; a remainder of one is turned
 * into a group of three and a group of two by taking two clubs from the previous
 * chunk, so there is never a lone club and never an odd group of five. Rank-based
 * scoring makes a three-club group no worse than a four-club one.
 */
export function warGroupSizes(total: number): number[] {
  const safe = Math.floor(total)
  if (!Number.isFinite(safe) || safe < 2) return []

  const sizes: number[] = []
  let remaining = safe

  if (remaining % 4 === 1) {
    while (remaining > 5) {
      sizes.push(4)
      remaining -= 4
    }
    sizes.push(3, 2)
    return sizes
  }

  while (remaining >= 4) {
    sizes.push(4)
    remaining -= 4
  }
  if (remaining > 0) sizes.push(remaining)
  return sizes
}

/**
 * The war window for the month a date falls in.
 *
 * Every war is the first seven days of its calendar month in UTC. Unix month
 * arithmetic rather than a string month name keeps a year boundary honest, and UTC
 * keeps the server and the browser from disagreeing about which month it is.
 */
export function warWindow(reference: Date): {
  monthKey: string
  name: string
  startsAt: Date
  endsAt: Date
} {
  const year = reference.getUTCFullYear()
  const month = reference.getUTCMonth()
  const startsAt = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0))
  const endsAt = new Date(startsAt.getTime() + WAR_DURATION_DAYS * 24 * 60 * 60 * 1000)
  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`
  return {
    monthKey,
    name: `جنگ باشگاه‌ها ${monthKey}`,
    startsAt,
    endsAt,
  }
}

export interface WarChallengeTemplate {
  name: string
  category: 'bullet' | 'blitz' | 'rapid'
  timeControlMs: number
  incrementMs: number
  winPoints: number
  drawPoints: number
  lossPoints: number
}

/**
 * The three clocks every war offers.
 *
 * One bullet and two blitz, so a player who cannot give ten minutes still has a
 * meaningful way to put a point on the board. Points are uniform: the war is a test of
 * turnout and skill, not of who could sit still longest.
 */
export const WAR_CHALLENGE_TEMPLATES: WarChallengeTemplate[] = [
  {
    name: 'بولت ۱|۰',
    category: 'bullet',
    timeControlMs: 60_000,
    incrementMs: 0,
    winPoints: 3,
    drawPoints: 1,
    lossPoints: 0,
  },
  {
    name: 'بلیتز ۳|۲',
    category: 'blitz',
    timeControlMs: 180_000,
    incrementMs: 2_000,
    winPoints: 3,
    drawPoints: 1,
    lossPoints: 0,
  },
  {
    name: 'بلیتز ۵|۳',
    category: 'blitz',
    timeControlMs: 300_000,
    incrementMs: 3_000,
    winPoints: 3,
    drawPoints: 1,
    lossPoints: 0,
  },
]

/**
 * What a place is worth to the club's rating.
 *
 * Linear from +40 for first to -40 for last, whatever the group size. A group of
 * three and a group of four hand out exactly the same first prize, which is what
 * "rank, not the number of teams" means in practice.
 */
export function ratingDeltaForPlace(place: number, groupSize: number): number {
  if (!Number.isFinite(place) || !Number.isFinite(groupSize)) return 0
  if (groupSize <= 1) return 0
  const clampedPlace = Math.min(Math.max(Math.trunc(place), 1), Math.trunc(groupSize))
  return Math.round((40 * (groupSize - 2 * clampedPlace + 1)) / (groupSize - 1))
}

export function normalizeClubName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ')
}

export function normalizeClubTag(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '')
}

/**
 * Name variants offered when a club name is taken: the base plus a Persian number,
 * trimmed so each candidate still fits the 40-character limit.
 */
export function clubNameCandidates(base: string, limit = 30): string[] {
  const stem = normalizeClubName(base)
  const candidates: string[] = []
  for (let index = 2; candidates.length < limit && index < 100; index += 1) {
    const suffix = ` ${index.toLocaleString('fa-IR')}`
    const head = stem.slice(0, CLUB_NAME_MAX - suffix.length).trimEnd()
    if (head.length < CLUB_NAME_MIN) continue
    candidates.push(`${head}${suffix}`)
  }
  return candidates
}

export type ClubFields = {
  name: string
  tag: string
  description: string
  emblem: ClubEmblem
}

export type ClubFieldError = {
  field: 'name' | 'tag' | 'description' | 'emblem'
  message: string
  /** Set when the refusal came from the content filter, so the caller can record it. */
  moderationCategory?: 'sexual' | 'abuse' | 'forbidden'
}

/** The same checks `create_club` makes, so the form can explain before the round trip. */
export function validateClubInput(input: {
  name: unknown
  tag: unknown
  description?: unknown
  emblem?: unknown
}): { ok: true; value: ClubFields } | { ok: false; error: ClubFieldError } {
  const name = typeof input.name === 'string' ? normalizeClubName(input.name) : ''
  const tag = typeof input.tag === 'string' ? normalizeClubTag(input.tag) : ''
  const description =
    typeof input.description === 'string' ? input.description.trim() : ''
  const emblem = isClubEmblem(input.emblem) ? input.emblem : 'bolt'

  if (name.length < CLUB_NAME_MIN) {
    return { ok: false, error: { field: 'name', message: 'نام باشگاه باید حداقل ۳ نویسه باشد.' } }
  }
  if (name.length > CLUB_NAME_MAX) {
    return { ok: false, error: { field: 'name', message: 'نام باشگاه حداکثر ۷ نویسه است.' } }
  }
  // A club's name and description are read by every visitor, so they follow the
  // same content rule as chat and usernames.
  const nameVerdict = filterChatText(name)
  if (!nameVerdict.allowed) {
    return {
      ok: false,
      error: {
        field: 'name',
        message: NAME_BLOCKED_MESSAGE,
        moderationCategory: nameVerdict.category,
      },
    }
  }
  if (!CLUB_TAG_PATTERN.test(tag)) {
    return {
      ok: false,
      error: {
        field: 'tag',
        message: 'تگ ۲ تا ۵ نویسهٔ انگلیسی یا رقم است؛ مثلاً BOLT.',
      },
    }
  }
  if (description.length > CLUB_DESCRIPTION_MAX) {
    return {
      ok: false,
      error: {
        field: 'description',
        // The numeral is spelled out because the admin message catalogue is
        // extracted statically and cannot resolve the constant.
        message: 'توضیح باشگاه حداکثر ۳۰ نویسه است.',
      },
    }
  }
  const descriptionVerdict = filterChatText(description)
  if (!descriptionVerdict.allowed) {
    return {
      ok: false,
      error: {
        field: 'description',
        message: NAME_BLOCKED_MESSAGE,
        moderationCategory: descriptionVerdict.category,
      },
    }
  }

  return { ok: true, value: { name, tag, description, emblem } }
}
