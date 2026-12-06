import {
  SCALE_SERIES_MAX_DAYS,
  type CapacityLimit,
  type CapacityLimitMetric,
  type CapacityUsage,
  type ScaleData,
  type ScaleSeriesPoint,
  type ScaleSeriesRange,
} from '@/lib/admin/scale-types'

export type CapacityState = 'ok' | 'warning' | 'critical' | 'unset'

const METRIC_ADVICE: Record<CapacityLimitMetric, string> = {
  profiles: 'پلن سرور یا سهمیهٔ پروفایل را افزایش دهید.',
  daily_analyses: 'سهمیهٔ تحلیل را کم کنید یا منابع موتور را افزایش دهید.',
  daily_keys: 'سهمیهٔ کلید را کم کنید یا منابع موتور را افزایش دهید.',
  daily_games: 'برای بازی هم‌زمان به پلن بالاتر یا سرور دوم بروید.',
  daily_puzzles: 'بار پازل را با کش و ذخیره‌سازی سبک‌تر کنید.',
  active_games: 'ظرفیت بازی هم‌زمان را افزایش دهید.',
  queue_depth: 'تعداد worker موتور یا CPU را افزایش دهید.',
  engine_seconds: 'مصرف موتور به سقف نزدیک است؛ سهمیه یا منابع را تنظیم کنید.',
  online_sessions: 'ظرفیت اتصال و ریل‌تایم را بررسی کنید.',
}

export function capacityPercent(used: number, limit: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return 0
  return Math.max(0, (used / limit) * 100)
}

export function capacityState(
  used: number,
  limit: number,
  warningPercent: number,
  criticalPercent: number,
): CapacityState {
  if (!Number.isFinite(limit) || limit <= 0) return 'unset'
  const percent = capacityPercent(used, limit)
  if (percent >= criticalPercent) return 'critical'
  if (percent >= warningPercent) return 'warning'
  return 'ok'
}

export function worstCapacityState(states: CapacityState[]): CapacityState {
  if (states.includes('critical')) return 'critical'
  if (states.includes('warning')) return 'warning'
  if (states.includes('unset')) return 'unset'
  return 'ok'
}

export function priceDeltaPercent(current: number, next: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(next) || current <= 0) return null
  return ((next - current) / current) * 100
}

const PERSIAN_MONTH = new Intl.DateTimeFormat('fa-IR', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})

type SeriesTotals = {
  games: number
  analyses: number
  keys: number
  puzzles: number
  engineSeconds: number
}

function emptyTotals(): SeriesTotals {
  return { games: 0, analyses: 0, keys: 0, puzzles: 0, engineSeconds: 0 }
}

function addPoint(totals: SeriesTotals, point: ScaleSeriesPoint): void {
  totals.games += point.games
  totals.analyses += point.analyses
  totals.keys += point.keys
  totals.puzzles += point.puzzles
  totals.engineSeconds += point.engineSeconds
}

function weeklySeries(points: ScaleSeriesPoint[]): ScaleSeriesPoint[] {
  const buckets: ScaleSeriesPoint[] = []
  for (let index = 0; index < points.length; index += 7) {
    const chunk = points.slice(index, index + 7)
    if (chunk.length === 0) continue
    const totals = emptyTotals()
    for (const point of chunk) addPoint(totals, point)
    buckets.push({ day: chunk[0].day, ...totals })
  }
  return buckets
}

function monthlySeries(points: ScaleSeriesPoint[]): ScaleSeriesPoint[] {
  const buckets: ScaleSeriesPoint[] = []
  let currentKey: string | null = null
  let current: ScaleSeriesPoint | null = null

  for (const point of points) {
    const date = new Date(`${point.day}T00:00:00Z`)
    const key = Number.isNaN(date.getTime())
      ? point.day.slice(0, 7)
      : PERSIAN_MONTH.format(date)
    if (key !== currentKey || !current) {
      if (current) buckets.push(current)
      currentKey = key
      current = { day: point.day, label: key, ...emptyTotals() }
    }
    addPoint(current, point)
  }

  if (current) buckets.push(current)
  return buckets
}

export function seriesForRange(
  points: ScaleSeriesPoint[],
  range: ScaleSeriesRange,
): ScaleSeriesPoint[] {
  const days = Math.min(Math.max(Math.round(range), 1), SCALE_SERIES_MAX_DAYS)
  const window = points.slice(-days)
  if (window.length === 0) return []
  if (days <= 30) return window
  if (days <= 90) return weeklySeries(window)
  return monthlySeries(window)
}

export function capacityStateForLimit(
  limit: CapacityLimit,
  usage: CapacityUsage,
): { used: number; percent: number; state: CapacityState } {
  const used = usage[limit.metric] ?? 0
  return {
    used,
    percent: capacityPercent(used, limit.limitValue),
    state: capacityState(
      used,
      limit.limitValue,
      limit.warningPercent,
      limit.criticalPercent,
    ),
  }
}

export function scaleAdvice(
  data: Pick<ScaleData, 'limits' | 'usage' | 'arvanCurrent' | 'revenuePotentialToman'>,
): string[] {
  const advice: string[] = []
  const cost = data.arvanCurrent?.monthlyToman ?? 0

  if (!data.arvanCurrent) {
    advice.push('قیمت ماهانهٔ سرور آروان ثبت نشده است؛ برای محاسبهٔ حاشیهٔ سود آن را ثبت کنید.')
  } else if (cost > 0 && data.revenuePotentialToman < cost) {
    advice.push('درآمد بالقوهٔ پلن‌ها از هزینهٔ سرور کمتر است؛ قیمت اشتراک یا پلن سرور را بازبینی کنید.')
  }

  const hot = data.limits
    .map((limit) => ({ limit, ...capacityStateForLimit(limit, data.usage) }))
    .filter((entry) => entry.state === 'warning' || entry.state === 'critical')
    .sort((a, b) => b.percent - a.percent)
    .slice(0, 4)

  for (const entry of hot) {
    const prefix = entry.state === 'critical' ? 'بحرانی' : 'هشدار'
    advice.push(
      `${prefix}: مصرف «${entry.limit.label}» به ${Math.round(entry.percent)}٪ حد رسیده است. ${
        METRIC_ADVICE[entry.limit.metric]
      }`,
    )
  }

  if (advice.length === 0) {
    advice.push('ظرفیت فعلی با مصرف امروز سازگار است؛ پیش از تغییر پلن، بکاپ و تست ریستور را بررسی کنید.')
  }

  return advice
}
