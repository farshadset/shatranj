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
