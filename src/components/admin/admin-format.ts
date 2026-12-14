/**
 * Persian rendering of the panel's dates and durations.
 *
 * The site is Persian-first (`html lang="fa" dir="rtl"`), so the panel formats with the
 * Persian calendar and digits directly rather than translating an English rendering.
 */
export function faDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('fa-IR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * The day alone, in Tehran's calendar: a range button's window is described by
 * its first and last day, and the hour would only add noise to "از … تا …".
 */
export function faShortDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('fa-IR', {
    timeZone: 'Asia/Tehran',
    month: 'short',
    day: 'numeric',
  })
}

/**
 * A window's exact span in words, so a range button never leaves the reader
 * guessing which days its number covers. Null bounds are open ends.
 */
export function faRangeText(
  range: { since: string | null; until: string | null } | null | undefined,
): string {
  if (!range) return ''
  if (!range.since) return 'از ابتدا تا الان'
  const from = faShortDate(range.since)
  return range.until ? `از ${from} تا ${faShortDate(range.until)}` : `از ${from} تا الان`
}

export function timeControlLabel(timeControlMs: number): string {
  if (!Number.isFinite(timeControlMs) || timeControlMs <= 0) return '—'
  const minutes = Math.round(timeControlMs / 60000)
  return `${minutes.toLocaleString('fa-IR')} دقیقه`
}

const STATUS_LABELS: Record<string, string> = {
  waiting: 'در انتظار',
  active: 'در جریان',
  finished: 'تمام‌شده',
  checkmate: 'کیش‌ومات',
  draw: 'مساوی',
  timeout: 'وقت تمام',
  aborted: 'باطل‌شده',
}

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status
}

export function verdictLabel(verdict: string): string {
  if (verdict === 'clean') return 'سالم'
  if (verdict === 'watch') return 'قابل توجه'
  if (verdict === 'flagged') return 'مشکوک'
  return verdict
}

export function faNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return value.toLocaleString('fa-IR')
}
