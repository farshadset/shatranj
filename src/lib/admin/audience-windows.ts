/**
 * The time windows the audience breakdown offers.
 *
 * Everything is computed in Tehran's calendar, because that is the calendar the
 * operator reading the panel lives in: a week starts on Saturday and "this month"
 * is the Persian month the site's own date formatting shows. The previous week
 * and month are slices (last week ends where this one starts), while the longer
 * rows are trailing look-backs ("the last 6 months" includes this month).
 *
 * Each window carries its own one-line description, so a row never leaves the
 * reader guessing which days a number covers.
 */

export type AudienceWindowId =
  | 'today'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'last_3_months'
  | 'last_6_months'
  | 'last_year'
  | 'all'

export interface AudienceWindow {
  id: AudienceWindowId
  label: string
  description: string
  /** Inclusive lower bound; null means the beginning of time. */
  since: string | null
  /** Exclusive upper bound; null means up to now. */
  until: string | null
}

const TEHRAN = 'Asia/Tehran'

const gregorianParts = new Intl.DateTimeFormat('en-US', {
  timeZone: TEHRAN,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

const persianParts = new Intl.DateTimeFormat('en-US-u-ca-persian', {
  timeZone: TEHRAN,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
})

const shortDay = new Intl.DateTimeFormat('fa-IR', {
  timeZone: TEHRAN,
  month: 'short',
  day: 'numeric',
})

interface DayParts {
  year: number
  month: number
  day: number
}

function readParts(format: Intl.DateTimeFormat, date: Date): DayParts {
  const parts = format.formatToParts(date)
  const read = (type: string): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0)
  return { year: read('year'), month: read('month'), day: read('day') }
}

/** Tehran's UTC offset at this instant (it has had no DST since 2022, but ask anyway). */
function tehranOffsetMs(date: Date): number {
  const parts = gregorianParts.formatToParts(date)
  const read = (type: string): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0)
  const asUtc = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour'),
    read('minute'),
    read('second'),
  )
  return asUtc - (date.getTime() - date.getMilliseconds())
}

/** Midnight in Tehran, `shiftDays` days away from the day `anchor` falls on. */
function startOfTehranDay(anchor: Date, shiftDays = 0): Date {
  const { year, month, day } = readParts(gregorianParts, anchor)
  const naive = Date.UTC(year, month - 1, day + shiftDays)
  let guess = new Date(naive - 3.5 * 60 * 60 * 1000)
  // The offset depends on the instant, so one correction round is enough to land
  // exactly on midnight even across a (historical) DST edge.
  for (let round = 0; round < 2; round += 1) {
    guess = new Date(naive - tehranOffsetMs(guess))
  }
  return guess
}

function startOfWeek(anchor: Date): Date {
  const { year, month, day } = readParts(gregorianParts, anchor)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay() // 0 = Sunday
  // Saturday is the first day of the week in Iran: Sunday is one day in, Friday six.
  return startOfTehranDay(anchor, -((weekday + 1) % 7))
}

function startOfPersianMonth(anchor: Date): Date {
  const { day } = readParts(persianParts, anchor)
  return startOfTehranDay(anchor, -(day - 1))
}

function previousMonthStart(monthStart: Date): Date {
  const lastDayOfPrevious = startOfTehranDay(monthStart, -1)
  const { day } = readParts(persianParts, lastDayOfPrevious)
  return startOfTehranDay(monthStart, -day)
}

function monthsBack(monthStart: Date, months: number): Date {
  let cursor = monthStart
  for (let index = 0; index < months; index += 1) {
    cursor = previousMonthStart(cursor)
  }
  return cursor
}

function dayLabel(date: Date): string {
  return shortDay.format(date)
}

const hourLabel = new Intl.DateTimeFormat('fa-IR', {
  timeZone: TEHRAN,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

const monthLabel = new Intl.DateTimeFormat('fa-IR', {
  timeZone: TEHRAN,
  month: 'long',
  year: 'numeric',
})

/** One slot of the chart's time axis: a bucket the counts are grouped into. */
export interface AudienceBucket {
  id: string
  label: string
  since: string
  /** Null on the bucket still in progress: it runs up to now. */
  until: string | null
}

/**
 * The chart's raw material, one list per zoom level.
 *
 * The ranges the panel offers all read from these: today needs hours, up to
 * three months fit in a day per point, half a year and a year are readable as
 * weeks, and "everything" is only sane as months. Every list runs oldest first
 * and ends at the current bucket.
 */
export interface AudienceBucketGroups {
  hourly: AudienceBucket[]
  daily: AudienceBucket[]
  weekly: AudienceBucket[]
  monthly: AudienceBucket[]
}

const HOUR_MS = 60 * 60 * 1000
// Sized by the longest range that reads each list, not by a round number. The
// ranges are Persian-calendar months: "۳ ماه گذشته" reaches back three months
// plus the elapsed part of this one (at most 31+31+31+30 = 123 days), and
// "سال گذشته" reaches twelve months plus it (at most 366+30 = 396 days, or 57
// weeks). A shorter list does not fail loudly — the chart's filter simply drops
// everything before its first bucket, so the oldest days of the range silently
// went missing.
const DAYS = 130
const WEEKS = 60
const MONTHS = 60

export function audienceBuckets(now = new Date()): AudienceBucketGroups {
  const todayStart = startOfTehranDay(now)
  const iso = (date: Date): string => date.toISOString()

  // Hours of today that have actually happened, so the "today" chart does not
  // trail off into a flat line of future hours.
  const hoursSoFar = Math.min(
    24,
    Math.max(1, Math.floor((now.getTime() - todayStart.getTime()) / HOUR_MS) + 1),
  )
  const hourly: AudienceBucket[] = Array.from({ length: hoursSoFar }, (_, index) => {
    const start = new Date(todayStart.getTime() + index * HOUR_MS)
    return {
      id: `h${index}`,
      label: hourLabel.format(start),
      since: iso(start),
      until: iso(new Date(start.getTime() + HOUR_MS)),
    }
  })

  const daily: AudienceBucket[] = Array.from({ length: DAYS }, (_, index) => {
    const offset = index - (DAYS - 1)
    const start = startOfTehranDay(now, offset)
    return {
      id: `d${index}`,
      label: dayLabel(start),
      since: iso(start),
      until: iso(startOfTehranDay(now, offset + 1)),
    }
  })

  const thisWeek = startOfWeek(now)
  const weekly: AudienceBucket[] = Array.from({ length: WEEKS }, (_, index) => {
    const offset = (index - (WEEKS - 1)) * 7
    const start = startOfTehranDay(thisWeek, offset)
    return {
      id: `w${index}`,
      label: `هفتهٔ ${dayLabel(start)}`,
      since: iso(start),
      until: iso(startOfTehranDay(thisWeek, offset + 7)),
    }
  })

  // Walked back month by month from the current Persian month, then reversed:
  // the length of a Persian month is not a constant to do arithmetic with.
  const monthStarts: Date[] = []
  let cursor = startOfPersianMonth(now)
  for (let index = 0; index < MONTHS; index += 1) {
    monthStarts.unshift(cursor)
    cursor = previousMonthStart(cursor)
  }
  const monthly: AudienceBucket[] = monthStarts.map((start, index) => ({
    id: `m${index}`,
    label: monthLabel.format(start),
    since: iso(start),
    // The current month is still running, so it has no end yet.
    until: index === monthStarts.length - 1 ? null : iso(monthStarts[index + 1]),
  }))

  return { hourly, daily, weekly, monthly }
}


export function audienceWindows(now = new Date()): AudienceWindow[] {
  const todayStart = startOfTehranDay(now)
  const thisWeek = startOfWeek(now)
  const lastWeek = startOfTehranDay(thisWeek, -7)
  const thisMonth = startOfPersianMonth(now)
  const lastMonth = previousMonthStart(thisMonth)
  const threeMonths = monthsBack(thisMonth, 3)
  const sixMonths = monthsBack(thisMonth, 6)
  const twelveMonths = monthsBack(thisMonth, 12)

  const iso = (date: Date): string => date.toISOString()

  return [
    {
      id: 'today',
      label: 'امروز',
      description: `از ${dayLabel(todayStart)}`,
      since: iso(todayStart),
      until: null,
    },
    {
      id: 'this_week',
      label: 'این هفته',
      description: `از ${dayLabel(thisWeek)}`,
      since: iso(thisWeek),
      until: null,
    },
    {
      id: 'last_week',
      label: 'هفته گذشته',
      description: `${dayLabel(lastWeek)} تا ${dayLabel(thisWeek)}`,
      since: iso(lastWeek),
      until: iso(thisWeek),
    },
    {
      id: 'this_month',
      label: 'این ماه',
      description: `از ${dayLabel(thisMonth)}`,
      since: iso(thisMonth),
      until: null,
    },
    {
      id: 'last_month',
      label: 'ماه گذشته',
      description: `${dayLabel(lastMonth)} تا ${dayLabel(thisMonth)}`,
      since: iso(lastMonth),
      until: iso(thisMonth),
    },
    {
      id: 'last_3_months',
      label: '۳ ماه گذشته',
      description: `از ${dayLabel(threeMonths)}`,
      since: iso(threeMonths),
      until: null,
    },
    {
      id: 'last_6_months',
      label: '۶ ماه گذشته',
      description: `از ${dayLabel(sixMonths)}`,
      since: iso(sixMonths),
      until: null,
    },
    {
      id: 'last_year',
      label: 'سال گذشته',
      description: `از ${dayLabel(twelveMonths)}`,
      since: iso(twelveMonths),
      until: null,
    },
    {
      id: 'all',
      label: 'همه',
      description: 'از ابتدا تا الان',
      since: null,
      until: null,
    },
  ]
}
