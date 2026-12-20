/**
 * The Persian calendar as the admin panel needs it.
 *
 * Arena scheduling is written and read in Tehran wall-clock time and in the
 * Persian calendar, never in the browser's `datetime-local` Gregorian picker.
 * The conversions use the same Jalali algorithm as `jalaali-js`, kept here as
 * pure helpers so the picker, the API payload and tests all agree without a
 * dependency.
 */

import { toPersianDigits } from '@/lib/news/format'

export const PERSIAN_MONTH_NAMES = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
] as const

/** Saturday is the first day of the week in Iran. */
export const PERSIAN_WEEKDAY_NAMES = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'] as const

/** Iran has had no daylight saving since 2022; arena schedules are future-facing. */
const TEHRAN_OFFSET_MS = 3.5 * 60 * 60 * 1000

const JALALI_BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097,
  2192, 2262, 2324, 2394, 2456, 3178,
]

function div(a: number, b: number): number {
  return ~~(a / b)
}

function mod(a: number, b: number): number {
  return a - ~~(a / b) * b
}

function jalCal(jy: number): { leap: number; gy: number; march: number } {
  const bl = JALALI_BREAKS.length
  const gy = jy + 621
  let leapJ = -14
  let jp = JALALI_BREAKS[0]
  let jm = 0
  let jump = 0
  let leap = 0

  if (jy < jp || jy >= JALALI_BREAKS[bl - 1]) {
    throw new Error(`Invalid Persian year: ${jy}`)
  }

  for (let i = 1; i < bl; i += 1) {
    jm = JALALI_BREAKS[i]
    jump = jm - jp
    if (jy < jm) break
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4)
    jp = jm
  }

  let n = jy - jp
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4)
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150
  const march = 20 + leapJ - leapG

  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33
  leap = mod(mod(n + 1, 33) - 1, 4)
  if (leap === -1) leap = 4

  return { leap, gy, march }
}

function g2d(gy: number, gm: number, gd: number): number {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752
  return d
}

function d2g(jdn: number): { gy: number; gm: number; gd: number } {
  let j = 4 * jdn + 139361631
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908
  const i = div(mod(j, 1461), 4) * 5 + 308
  const gd = div(mod(i, 153), 5) + 1
  const gm = mod(div(i, 153), 12) + 1
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6)
  return { gy, gm, gd }
}

function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy)
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1
}

function d2j(jdn: number): { jy: number; jm: number; jd: number } {
  const gy = d2g(jdn).gy
  let jy = gy - 621
  const r = jalCal(jy)
  const jdn1f = g2d(gy, 3, r.march)
  let k = jdn - jdn1f
  let jm: number
  let jd: number

  if (k >= 0) {
    if (k <= 185) {
      jm = 1 + div(k, 31)
      jd = mod(k, 31) + 1
      return { jy, jm, jd }
    }
    k -= 186
  } else {
    jy -= 1
    k += 179
    if (r.leap === 1) k += 1
  }

  jm = 7 + div(k, 30)
  jd = mod(k, 30) + 1
  return { jy, jm, jd }
}

export interface JalaliDate {
  jy: number
  jm: number
  jd: number
}

export interface TehranDateTime extends JalaliDate {
  hour: number
  minute: number
  /** 0 = Saturday … 6 = Friday. */
  weekday: number
}

export function gregorianToJalali(gy: number, gm: number, gd: number): JalaliDate {
  const { jy, jm, jd } = d2j(g2d(gy, gm, gd))
  return { jy, jm, jd }
}

export function jalaliToGregorian(jy: number, jm: number, jd: number): {
  gy: number
  gm: number
  gd: number
} {
  return d2g(j2d(jy, jm, jd))
}

export function isJalaliLeapYear(jy: number): boolean {
  return jalCal(jy).leap === 0
}

export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31
  if (jm <= 11) return 30
  return isJalaliLeapYear(jy) ? 30 : 29
}

function persianWeekday(gy: number, gm: number, gd: number): number {
  const jsWeekday = new Date(Date.UTC(gy, gm - 1, gd)).getUTCDay()
  return (jsWeekday + 1) % 7
}

export function tehranDateTimeFromIso(iso: string): TehranDateTime {
  const parsed = Date.parse(iso)
  const instant = Number.isFinite(parsed) ? parsed : Date.now()
  const wall = new Date(instant + TEHRAN_OFFSET_MS)
  const gy = wall.getUTCFullYear()
  const gm = wall.getUTCMonth() + 1
  const gd = wall.getUTCDate()
  const { jy, jm, jd } = gregorianToJalali(gy, gm, gd)
  return {
    jy,
    jm,
    jd,
    hour: wall.getUTCHours(),
    minute: wall.getUTCMinutes(),
    weekday: persianWeekday(gy, gm, gd),
  }
}

export function tehranDateTimeToIso(input: {
  jy: number
  jm: number
  jd: number
  hour: number
  minute: number
}): string {
  const { gy, gm, gd } = jalaliToGregorian(input.jy, input.jm, input.jd)
  const utcMs =
    Date.UTC(gy, gm - 1, gd, input.hour, input.minute, 0, 0) - TEHRAN_OFFSET_MS
  return new Date(utcMs).toISOString()
}

export function addJalaliMonths(
  jy: number,
  jm: number,
  delta: number,
): { jy: number; jm: number } {
  const total = jy * 12 + (jm - 1) + delta
  const nextYear = Math.floor(total / 12)
  const nextMonth = ((total % 12) + 12) % 12 + 1
  return { jy: nextYear, jm: nextMonth }
}

export function formatJalaliDate(jy: number, jm: number, jd: number): string {
  return toPersianDigits(
    `${jd} ${PERSIAN_MONTH_NAMES[jm - 1]} ${jy}`,
  )
}

export function formatTehranPersianDateTime(iso: string): string {
  const parts = tehranDateTimeFromIso(iso)
  const hour = String(parts.hour).padStart(2, '0')
  const minute = String(parts.minute).padStart(2, '0')
  return toPersianDigits(
    `${formatJalaliDate(parts.jy, parts.jm, parts.jd)}، ${hour}:${minute}`,
  )
}

export interface JalaliCalendarCell {
  jy: number
  jm: number
  jd: number
  weekday: number
}

export function jalaliMonthCells(jy: number, jm: number): Array<JalaliCalendarCell | null> {
  const firstGregorian = jalaliToGregorian(jy, jm, 1)
  const leading = persianWeekday(firstGregorian.gy, firstGregorian.gm, firstGregorian.gd)
  const length = jalaliMonthLength(jy, jm)
  const total = Math.ceil((leading + length) / 7) * 7
  return Array.from({ length: total }, (_, index) => {
    const jd = index - leading + 1
    if (jd < 1 || jd > length) return null
    return { jy, jm, jd, weekday: (leading + jd - 1) % 7 }
  })
}
