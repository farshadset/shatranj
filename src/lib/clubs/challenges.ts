import { arenaCategoryForTimeControl } from '@/lib/arena/category'
import type { ArenaCategory } from '@/lib/arena/types'
import { filterChatText, NAME_BLOCKED_MESSAGE } from '@/lib/moderation/chat-filter'

export const CLUB_CHALLENGE_DESCRIPTION_MAX = 280
export const CLUB_CHALLENGE_TIME_CONTROL_MIN_MS = 15_000
export const CLUB_CHALLENGE_TIME_CONTROL_MAX_MS = 7_200_000
export const CLUB_CHALLENGE_INCREMENT_MAX_MS = 60_000

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'

const CATEGORY_WORDS: Record<string, ArenaCategory> = {
  bullet: 'bullet',
  بولت: 'bullet',
  blitz: 'blitz',
  بلیتز: 'blitz',
  rapid: 'rapid',
  راپید: 'rapid',
  رپید: 'rapid',
}

export interface ClubChallengeTimeControl {
  timeControlMs: number
  incrementMs: number
  category: ArenaCategory
}

export interface ClubChallengeFields extends ClubChallengeTimeControl {
  startsAt: string
  endsAt: string
  description: string
}

export type ClubChallengeInputField =
  | 'startsAt'
  | 'endsAt'
  | 'timeControl'
  | 'description'

export interface ClubChallengeFieldError {
  field: ClubChallengeInputField
  message: string
  moderationCategory?: 'sexual' | 'abuse' | 'forbidden'
}

function normalizeDigits(value: string): string {
  return value.replace(/[۰-۹٠-٩]/g, (digit) => {
    const persianIndex = PERSIAN_DIGITS.indexOf(digit)
    if (persianIndex >= 0) return String(persianIndex)
    return String(ARABIC_DIGITS.indexOf(digit))
  })
}

/**
 * Parses the free-form time control a leader types, e.g. "1|2 bullet".
 *
 * The separator may be `|` or `+`, Persian digits are accepted, and the category
 * word is optional. A category that contradicts the clocks is refused rather than
 * silently replaced, because the leader picked it on purpose.
 */
export function parseClubChallengeTimeControl(
  raw: unknown,
): { ok: true; value: ClubChallengeTimeControl } | { ok: false; message: string } {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      message: 'کنترل زمان را به شکل «دقیقه|ثانیه دسته» وارد کن؛ مثلاً 1|2 bullet.',
    }
  }

  const normalized = normalizeDigits(raw)
    .toLowerCase()
    .replace(/[\u200c\u200e\u200f]/g, ' ')
    .replace(/٫/g, '.')
    .replace(/\s+/g, ' ')
    .trim()

  if (!normalized) {
    return {
      ok: false,
      message: 'کنترل زمان را به شکل «دقیقه|ثانیه دسته» وارد کن؛ مثلاً 1|2 bullet.',
    }
  }

  let label: ArenaCategory | null = null
  const rest: string[] = []
  for (const token of normalized.split(' ')) {
    const cleaned = token.replace(/^[()[\]{},،;؛]+|[()[\]{},،;؛]+$/g, '')
    const category = CATEGORY_WORDS[cleaned]
    if (category) {
      if (label && label !== category) {
        return { ok: false, message: 'فقط یک دستهٔ زمانی می‌توانی انتخاب کنی.' }
      }
      label = category
    } else {
      rest.push(token)
    }
  }

  const match = rest.join(' ').match(/^(\d+(?:\.\d+)?)\s*[|+]\s*(\d+(?:\.\d+)?)$/)
  if (!match) {
    return {
      ok: false,
      message: 'کنترل زمان را به شکل «دقیقه|ثانیه دسته» وارد کن؛ مثلاً 1|2 bullet.',
    }
  }

  const minutes = Number(match[1])
  const incrementSeconds = Number(match[2])
  if (!Number.isFinite(minutes) || !Number.isFinite(incrementSeconds)) {
    return { ok: false, message: 'کنترل زمان معتبر نیست.' }
  }

  const timeControlMs = Math.round(minutes * 60_000)
  const incrementMs = Math.round(incrementSeconds * 1_000)
  if (
    timeControlMs < CLUB_CHALLENGE_TIME_CONTROL_MIN_MS ||
    timeControlMs > CLUB_CHALLENGE_TIME_CONTROL_MAX_MS ||
    incrementMs < 0 ||
    incrementMs > CLUB_CHALLENGE_INCREMENT_MAX_MS
  ) {
    return {
      ok: false,
      message: 'زمان بازی باید بین ۱۵ ثانیه و ۱۲۰ دقیقه و افزایش آن حداکثر ۶۰ ثانیه باشد.',
    }
  }

  const category = arenaCategoryForTimeControl(timeControlMs, incrementMs)
  if (label && label !== category) {
    return {
      ok: false,
      message: 'دستهٔ زمانی با کنترل زمان هم‌خوانی ندارد.',
    }
  }

  return { ok: true, value: { timeControlMs, incrementMs, category } }
}

export function validateClubChallengeInput(
  input: {
    startsAt?: unknown
    endsAt?: unknown
    timeControl?: unknown
    description?: unknown
  },
  now: number = Date.now(),
): { ok: true; value: ClubChallengeFields } | { ok: false; error: ClubChallengeFieldError } {
  if (typeof input.startsAt !== 'string' || !Number.isFinite(Date.parse(input.startsAt))) {
    return { ok: false, error: { field: 'startsAt', message: 'زمان شروع چالش معتبر نیست.' } }
  }
  const startsAtMs = Date.parse(input.startsAt)
  if (startsAtMs <= now) {
    return {
      ok: false,
      error: { field: 'startsAt', message: 'زمان شروع چالش باید بعد از زمان فعلی باشد.' },
    }
  }
  if (typeof input.endsAt !== 'string' || !Number.isFinite(Date.parse(input.endsAt))) {
    return { ok: false, error: { field: 'endsAt', message: 'زمان پایان چالش معتبر نیست.' } }
  }
  const endsAtMs = Date.parse(input.endsAt)
  if (endsAtMs <= startsAtMs) {
    return {
      ok: false,
      error: { field: 'endsAt', message: 'زمان پایان چالش باید بعد از زمان شروع باشد.' },
    }
  }

  const clock = parseClubChallengeTimeControl(input.timeControl)
  if (!clock.ok) {
    return {
      ok: false,
      error: { field: 'timeControl', message: clock.message },
    }
  }

  if (input.description !== undefined && input.description !== null && typeof input.description !== 'string') {
    return {
      ok: false,
      error: { field: 'description', message: 'توضیحات چالش معتبر نیست.' },
    }
  }
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  if (description.length > CLUB_CHALLENGE_DESCRIPTION_MAX) {
    return {
      ok: false,
      error: {
        field: 'description',
        message: 'توضیحات چالش حداکثر ۲۸۰ نویسه است.',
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

  return {
    ok: true,
    value: {
      startsAt: new Date(startsAtMs).toISOString(),
      endsAt: new Date(endsAtMs).toISOString(),
      ...clock.value,
      description,
    },
  }
}
