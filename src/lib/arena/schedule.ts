const TIME_ZONE = 'Asia/Tehran'

const fullDateTimeFormatter = new Intl.DateTimeFormat('fa-IR', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

const timeFormatter = new Intl.DateTimeFormat('fa-IR', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
})

const matchTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function tehranDayKey(iso: string): string | null {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  return dayFormatter.format(new Date(ms))
}

export function isSameTehranDay(firstIso: string, secondIso: string): boolean {
  const first = tehranDayKey(firstIso)
  const second = tehranDayKey(secondIso)
  return first !== null && first === second
}

export function formatArenaTime(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  return timeFormatter.format(new Date(ms))
}

export function formatArenaMatchTime(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  return matchTimeFormatter.format(new Date(ms))
}

export function formatArenaSchedule(startsAt: string, endsAt: string): string {
  const startMs = Date.parse(startsAt)
  const endMs = Date.parse(endsAt)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return '—'
  const start = fullDateTimeFormatter.format(new Date(startMs))
  const end = isSameTehranDay(startsAt, endsAt)
    ? timeFormatter.format(new Date(endMs))
    : fullDateTimeFormatter.format(new Date(endMs))
  return `${start} تا ${end}`
}
