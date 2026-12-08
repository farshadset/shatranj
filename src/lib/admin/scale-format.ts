import {
  SCALE_SERIES_MAX_DAYS,
  type CapacityLimit,
  type CapacityLimitMetric,
  type CapacityUsage,
  type ScaleData,
  type ScaleSeriesPoint,
  type ScaleSeriesRange,
} from '@/lib/admin/scale-types'
import {
  effectiveToman,
  isDiscountActive,
  type PaidPlanId,
  type PlanPrice,
} from '@/lib/plans/prices'
import {
  estimatedSecondsPerPly,
  type ReviewDepth,
} from '@/lib/chess/review-depth'

export type CapacityState = 'ok' | 'warning' | 'critical' | 'unset'

export type FinancialVerdict = 'loss' | 'thin' | 'healthy' | 'unknown'

const PAID_PLAN_ORDER: PaidPlanId[] = ['bronze', 'silver', 'gold']
const FA_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹']

function faNumber(value: number): string {
  return Math.round(value)
    .toLocaleString('en-US')
    .replace(/\d/g, (digit) => FA_DIGITS[Number(digit)])
}

function toman(value: number): string {
  return `${faNumber(value)} تومان`
}

export function monthlyPrice(price: PlanPrice): number {
  return isDiscountActive(price)
    ? effectiveToman(price.monthlyToman, price.discountPercent)
    : price.monthlyToman
}

/**
 * How bad the month looks: a negative margin is a loss, a margin under a fifth
 * of the cost is thin (one price cut or cost rise erases it), anything more is
 * healthy. Unknown until a cost snapshot is approved.
 */
export function financialVerdict(
  margin: number | null,
  cost: number | null,
): FinancialVerdict {
  if (margin === null || cost === null || !Number.isFinite(cost) || cost <= 0) {
    return 'unknown'
  }
  if (margin < 0) return 'loss'
  if (margin < cost * 0.2) return 'thin'
  return 'healthy'
}

/** How many subscribers of each plan alone would cover the monthly cost. */
export function breakEvenSubscribers(
  monthlyCostToman: number,
  prices: Record<PaidPlanId, PlanPrice>,
): Record<PaidPlanId, number> | null {
  if (!Number.isFinite(monthlyCostToman) || monthlyCostToman <= 0) return null
  const counts = {} as Record<PaidPlanId, number>
  for (const planId of PAID_PLAN_ORDER) {
    const monthly = monthlyPrice(prices[planId])
    if (!Number.isFinite(monthly) || monthly <= 0) return null
    counts[planId] = Math.ceil(monthlyCostToman / monthly)
  }
  return counts
}

/**
 * The deepest step each plan may run, mirroring `entitlements.ts`.
 *
 * Duplicated on purpose: that module is server-only (it reads profiles and the
 * session secret), while this estimate is drawn in the admin's browser. A drift
 * here only makes the estimate wrong, never a permission.
 */
const PLAN_ESTIMATE_DEPTHS: Record<string, ReviewDepth> = {
  free: 8,
  bronze: 12,
  silver: 16,
  gold: 19,
}

/** A typical finished game, in plies, for the estimate below. */
const ESTIMATE_GAME_PLIES = 60

/**
 * Roughly how many engine seconds a plan's analyses cost, from the measured
 * seconds-per-ply table. An estimate for planning, not a bill: the actual depth
 * can step down for a long game, and keys are not counted here.
 */
export function estimatePlanEngineSeconds(plan: string, analyses: number): number | null {
  const depth = PLAN_ESTIMATE_DEPTHS[plan]
  if (!depth || !Number.isFinite(analyses) || analyses <= 0) return null
  return Math.round(analyses * ESTIMATE_GAME_PLIES * estimatedSecondsPerPly(depth))
}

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
  data: Pick<
    ScaleData,
    'limits' | 'usage' | 'arvanCurrent' | 'revenuePotentialToman'
  > & {
    planPrices?: Record<PaidPlanId, PlanPrice>
    paidProfiles?: number
  },
): string[] {
  const advice: string[] = []
  const cost = data.arvanCurrent?.monthlyToman ?? 0

  if (!data.arvanCurrent) {
    advice.push('قیمت ماهانهٔ سرور آروان ثبت نشده است؛ برای محاسبهٔ حاشیهٔ سود آن را ثبت کنید.')
  } else if (cost > 0) {
    const margin = data.revenuePotentialToman - cost
    if (margin < 0) {
      advice.push(
        `وضعیت مالی: ماهانه ${toman(-margin)} ضرر؛ درآمد بالقوه ${toman(
          data.revenuePotentialToman,
        )} در برابر هزینهٔ ${toman(cost)}.`,
      )
    } else {
      advice.push(
        `وضعیت مالی: ماهانه ${toman(margin)} سود بالقوه (${faNumber(
          Math.round((margin / cost) * 100),
        )}٪ بیش از هزینهٔ سرور).`,
      )
    }
    const counts = data.planPrices
      ? breakEvenSubscribers(cost, data.planPrices)
      : null
    if (counts) {
      advice.push(
        `نقطهٔ سربه‌سر با قیمت‌های فعلی: ${faNumber(counts.bronze)} مشترک برنزی، ${faNumber(
          counts.silver,
        )} نقره‌ای یا ${faNumber(counts.gold)} طلایی.`,
      )
    }
  }

  if (data.paidProfiles === 0) {
    advice.push('هنوز هیچ مشترک پولی وجود ندارد؛ تا اولین اشتراک، کل هزینهٔ سرور ضرر است.')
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
