import type { Json } from '@/lib/profile/database.types'
import { AdminDataUnavailableError, requireClient } from '@/lib/admin/data'
import { engineCacheStats } from '@/lib/chess/analysis/engine-answer-store'
import {
  CAPACITY_LIMIT_METRICS,
  SCALE_SERIES_MAX_DAYS,
  type ArvanCostSnapshot,
  type CapacityLimit,
  type CapacityLimitMetric,
  type CapacityUsage,
  type PlanPriceChange,
  type ScaleData,
  type ScaleMetric,
  type ScaleSeriesPoint,
} from '@/lib/admin/scale-types'
import {
  effectiveToman,
  isDiscountActive,
  isPaidPlanId,
  mergePlanPrices,
  planPriceFromRow,
  type PaidPlanId,
  type PlanPrice,
} from '@/lib/plans/prices'

export class ScaleInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ScaleInputError'
  }
}

export class ScaleConfigurationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ScaleConfigurationError'
  }
}

export class ScaleUpstreamError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ScaleUpstreamError'
  }
}

type QueryError = { message: string } | null

const PLAN_PRICE_COLUMNS =
  'plan_id,monthly_toman,yearly_toman,discount_percent,discount_note,discount_ends_at,updated_at'
const PLAN_CHANGE_COLUMNS =
  'id,plan_id,monthly_toman,yearly_toman,discount_percent,discount_note,discount_ends_at,note,status,proposed_at,decided_at'
const ARVAN_COLUMNS =
  'id,captured_at,source,plan_name,monthly_toman,status,note,details,approved_at'
const LIMIT_COLUMNS =
  'metric,label,limit_value,warning_percent,critical_percent,updated_at'

function failQuery(label: string, error: QueryError): void {
  if (error) throw new AdminDataUnavailableError(`${label}: ${error.message}`)
}

function positiveInteger(value: unknown, field: string, max = 1_000_000_000): number {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(number) || number <= 0 || number > max) {
    throw new ScaleInputError(`${field} باید یک عدد صحیح مثبت باشد.`)
  }
  return number
}

function discountPercent(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value ?? 0)
  if (!Number.isInteger(number) || number < 0 || number > 90) {
    throw new ScaleInputError('درصد تخفیف باید بین ۰ تا ۹۰ باشد.')
  }
  return number
}

function optionalText(value: unknown, max = 500): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (text.length === 0) return null
  return text.slice(0, max)
}

function optionalIsoDate(value: unknown, field: string): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string') throw new ScaleInputError(`${field} نامعتبر است.`)
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new ScaleInputError(`${field} نامعتبر است.`)
  return date.toISOString()
}

function toPlanChange(row: Record<string, unknown>): PlanPriceChange | null {
  if (typeof row.id !== 'string' || !isPaidPlanId(row.plan_id)) return null
  if (row.status !== 'pending' && row.status !== 'approved' && row.status !== 'rejected') {
    return null
  }
  const monthly = Number(row.monthly_toman)
  const yearly = Number(row.yearly_toman)
  if (!Number.isFinite(monthly) || !Number.isFinite(yearly)) return null
  return {
    id: row.id,
    planId: row.plan_id,
    monthlyToman: monthly,
    yearlyToman: yearly,
    discountPercent: Number(row.discount_percent ?? 0),
    discountNote: typeof row.discount_note === 'string' ? row.discount_note : null,
    discountEndsAt: typeof row.discount_ends_at === 'string' ? row.discount_ends_at : null,
    note: typeof row.note === 'string' ? row.note : null,
    status: row.status,
    proposedAt: String(row.proposed_at ?? ''),
    decidedAt: typeof row.decided_at === 'string' ? row.decided_at : null,
  }
}

function toArvanSnapshot(row: Record<string, unknown>): ArvanCostSnapshot | null {
  if (typeof row.id !== 'string') return null
  if (row.source !== 'manual' && row.source !== 'api') return null
  if (row.status !== 'pending' && row.status !== 'approved' && row.status !== 'rejected') {
    return null
  }
  const monthly = Number(row.monthly_toman)
  if (!Number.isFinite(monthly) || monthly <= 0) return null
  return {
    id: row.id,
    capturedAt: String(row.captured_at ?? ''),
    source: row.source,
    planName: String(row.plan_name ?? ''),
    monthlyToman: monthly,
    status: row.status,
    note: typeof row.note === 'string' ? row.note : null,
    details: (row.details ?? {}) as Json,
    approvedAt: typeof row.approved_at === 'string' ? row.approved_at : null,
  }
}

function toCapacityLimit(row: Record<string, unknown>): CapacityLimit | null {
  const metric = row.metric
  if (typeof metric !== 'string') return null
  if (!(CAPACITY_LIMIT_METRICS as readonly string[]).includes(metric)) return null
  const limit = Number(row.limit_value)
  if (!Number.isFinite(limit) || limit <= 0) return null
  return {
    metric: metric as CapacityLimitMetric,
    label: String(row.label ?? metric),
    limitValue: limit,
    warningPercent: Number(row.warning_percent ?? 70),
    criticalPercent: Number(row.critical_percent ?? 90),
    updatedAt: String(row.updated_at ?? ''),
  }
}

function toUsage(rows: Array<Record<string, unknown>>): CapacityUsage {
  const usage: CapacityUsage = {}
  for (const row of rows) {
    if (typeof row.metric !== 'string') continue
    const used = Number(row.used)
    if (!Number.isFinite(used)) continue
    usage[row.metric as ScaleMetric] = used
  }
  return usage
}

function toSeries(rows: Array<Record<string, unknown>>): ScaleSeriesPoint[] {
  return rows
    .map((row) => ({
      day: String(row.day ?? ''),
      games: Number(row.games ?? 0),
      analyses: Number(row.analyses ?? 0),
      keys: Number(row.keys ?? 0),
      puzzles: Number(row.puzzles ?? 0),
      engineSeconds: Number(row.engine_seconds ?? 0),
    }))
    .filter((row) => row.day.length > 0)
}

function revenuePotential(
  prices: Record<PaidPlanId, PlanPrice>,
  usage: CapacityUsage,
): number {
  return (['bronze', 'silver', 'gold'] as PaidPlanId[]).reduce((total, planId) => {
    const price = prices[planId]
    const count = usage[`${planId}_profiles` as ScaleMetric] ?? 0
    const monthly = isDiscountActive(price)
      ? effectiveToman(price.monthlyToman, price.discountPercent)
      : price.monthlyToman
    return total + monthly * count
  }, 0)
}

export async function getScaleData(): Promise<ScaleData> {
  const admin = requireClient()
  const rpc = admin.rpc.bind(admin) as unknown as (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{
    data: Array<Record<string, unknown>> | null
    error: QueryError
  }>

  const [priceResult, changeResult, arvanResult, limitResult, usageResult, seriesResult, planUsageResult] =
    await Promise.all([
      admin.from('plan_prices' as never).select(PLAN_PRICE_COLUMNS),
      admin
        .from('plan_price_changes' as never)
        .select(PLAN_CHANGE_COLUMNS)
        .order('proposed_at', { ascending: false })
        .limit(30),
      admin
        .from('arvan_cost_snapshots' as never)
        .select(ARVAN_COLUMNS)
        .order('captured_at', { ascending: false })
        .limit(30),
      admin.from('scale_capacity_limits' as never).select(LIMIT_COLUMNS).order('metric'),
      rpc('scale_capacity_usage'),
      rpc('scale_daily_series', { p_days: SCALE_SERIES_MAX_DAYS }),
      rpc('scale_plan_usage', { p_days: 30 }),
    ])

  failQuery('plan_prices', priceResult.error)
  failQuery('plan_price_changes', changeResult.error)
  failQuery('arvan_cost_snapshots', arvanResult.error)
  failQuery('scale_capacity_limits', limitResult.error)
  failQuery('scale_capacity_usage', usageResult.error)
  failQuery('scale_daily_series', seriesResult.error)
  failQuery('scale_plan_usage', planUsageResult.error)

  const priceRows = ((priceResult.data ?? []) as unknown[]).map((row) =>
    planPriceFromRow(row as Record<string, unknown>),
  )
  const planPrices = mergePlanPrices(
    priceRows.filter((row): row is PlanPrice => row !== null),
  )
  const planChanges = (((changeResult.data ?? []) as unknown[]) as Array<
    Record<string, unknown>
  >)
    .map(toPlanChange)
    .filter((row): row is PlanPriceChange => row !== null)
  const arvanHistory = (((arvanResult.data ?? []) as unknown[]) as Array<
    Record<string, unknown>
  >)
    .map(toArvanSnapshot)
    .filter((row): row is ArvanCostSnapshot => row !== null)
  const limits = (((limitResult.data ?? []) as unknown[]) as Array<
    Record<string, unknown>
  >)
    .map(toCapacityLimit)
    .filter((row): row is CapacityLimit => row !== null)
  const usage = toUsage(((usageResult.data ?? []) as unknown[]) as Array<
    Record<string, unknown>
  >)
  const series = toSeries(((seriesResult.data ?? []) as unknown[]) as Array<
    Record<string, unknown>
  >)
  const planUsage = (((planUsageResult.data ?? []) as unknown[]) as Array<
    Record<string, unknown>
  >)
    .map((row) => ({
      plan: String(row.plan ?? 'free'),
      analyses: Number(row.analyses ?? 0),
      keys: Number(row.keys ?? 0),
    }))
    .filter((row) => Number.isFinite(row.analyses) && Number.isFinite(row.keys))

  const arvanCurrent = arvanHistory.find((snapshot) => snapshot.status === 'approved') ?? null
  const arvanPending = arvanHistory.filter((snapshot) => snapshot.status === 'pending')

  return {
    planPrices,
    planChanges,
    arvanCurrent,
    arvanPending,
    arvanHistory,
    limits,
    usage,
    series,
    planUsage,
    engineCache: engineCacheStats(),
    revenuePotentialToman: revenuePotential(planPrices, usage),
    paidProfiles: usage.paid_profiles ?? 0,
    arvanApiConfigured: Boolean(process.env.ARVAN_API_KEY?.trim()),
    arvanRegion: process.env.ARVAN_REGION?.trim() || 'ir-northwest1',
    arvanPlanName: process.env.ARVAN_PLAN_NAME?.trim() || 'eco-small4',
  }
}

export async function proposePlanPrice(input: {
  planId: unknown
  monthlyToman: unknown
  yearlyToman: unknown
  discountPercent: unknown
  discountNote?: unknown
  discountEndsAt?: unknown
  note?: unknown
}): Promise<void> {
  if (!isPaidPlanId(input.planId)) throw new ScaleInputError('پلن نامعتبر است.')
  const admin = requireClient()
  const payload = {
    plan_id: input.planId,
    monthly_toman: positiveInteger(input.monthlyToman, 'قیمت ماهانه'),
    yearly_toman: positiveInteger(input.yearlyToman, 'قیمت سالانه'),
    discount_percent: discountPercent(input.discountPercent),
    discount_note: optionalText(input.discountNote, 200),
    discount_ends_at: optionalIsoDate(input.discountEndsAt, 'پایان تخفیف'),
    note: optionalText(input.note, 500),
    status: 'pending' as const,
  }

  const { data: existing, error: findError } = await admin
    .from('plan_price_changes' as never)
    .select('id')
    .eq('plan_id', input.planId)
    .eq('status', 'pending')
    .maybeSingle()
  failQuery('plan_price_changes', findError)

  if (existing) {
    const { error } = await admin
      .from('plan_price_changes' as never)
      .update(payload as never)
      .eq('id', (existing as { id: string }).id)
    failQuery('plan_price_changes', error)
    return
  }

  const { error } = await admin.from('plan_price_changes' as never).insert(payload as never)
  if (error?.code === '23505') {
    const { error: updateError } = await admin
      .from('plan_price_changes' as never)
      .update(payload as never)
      .eq('plan_id', input.planId)
      .eq('status', 'pending')
    failQuery('plan_price_changes', updateError)
    return
  }
  failQuery('plan_price_changes', error)
}

export async function approvePlanPrice(changeId: string): Promise<void> {
  if (!changeId) throw new ScaleInputError('شناسهٔ تغییر نامعتبر است.')
  const admin = requireClient()
  const rpc = admin.rpc.bind(admin) as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ error: QueryError }>
  const { error } = await rpc('approve_plan_price_change', { p_id: changeId })
  if (error) {
    if (error.message.includes('not found')) {
      throw new ScaleInputError('تغییر در انتظار تأیید پیدا نشد.')
    }
    throw new AdminDataUnavailableError(error.message)
  }
}

export async function rejectPlanPrice(changeId: string): Promise<void> {
  if (!changeId) throw new ScaleInputError('شناسهٔ تغییر نامعتبر است.')
  const admin = requireClient()
  const { data, error } = await admin
    .from('plan_price_changes' as never)
    .update({ status: 'rejected', decided_at: new Date().toISOString() } as never)
    .eq('id', changeId)
    .eq('status', 'pending')
    .select('id')
  failQuery('plan_price_changes', error)
  if (!data || (data as unknown[]).length === 0) {
    throw new ScaleInputError('تغییر در انتظار تأیید پیدا نشد.')
  }
}

export async function recordArvanCost(input: {
  planName?: unknown
  monthlyToman: unknown
  note?: unknown
}): Promise<ArvanCostSnapshot> {
  const admin = requireClient()
  const payload = {
    source: 'manual' as const,
    plan_name: optionalText(input.planName, 80) ?? 'eco-small4',
    monthly_toman: positiveInteger(input.monthlyToman, 'هزینهٔ ماهانه'),
    status: 'pending' as const,
    note: optionalText(input.note, 500),
    details: {},
  }
  const { data, error } = await admin
    .from('arvan_cost_snapshots' as never)
    .insert(payload as never)
    .select(ARVAN_COLUMNS)
    .single()
  failQuery('arvan_cost_snapshots', error)
  const snapshot = toArvanSnapshot((data ?? {}) as Record<string, unknown>)
  if (!snapshot) throw new AdminDataUnavailableError('قیمت آروان ثبت نشد.')
  return snapshot
}

export async function approveArvanCost(snapshotId: string): Promise<void> {
  if (!snapshotId) throw new ScaleInputError('شناسهٔ قیمت نامعتبر است.')
  const admin = requireClient()
  const { data, error } = await admin
    .from('arvan_cost_snapshots' as never)
    .update({ status: 'approved', approved_at: new Date().toISOString() } as never)
    .eq('id', snapshotId)
    .eq('status', 'pending')
    .select('id')
  failQuery('arvan_cost_snapshots', error)
  if (!data || (data as unknown[]).length === 0) {
    throw new ScaleInputError('قیمت در انتظار تأیید پیدا نشد.')
  }
}

export async function rejectArvanCost(snapshotId: string): Promise<void> {
  if (!snapshotId) throw new ScaleInputError('شناسهٔ قیمت نامعتبر است.')
  const admin = requireClient()
  const { data, error } = await admin
    .from('arvan_cost_snapshots' as never)
    .update({ status: 'rejected' } as never)
    .eq('id', snapshotId)
    .eq('status', 'pending')
    .select('id')
  failQuery('arvan_cost_snapshots', error)
  if (!data || (data as unknown[]).length === 0) {
    throw new ScaleInputError('قیمت در انتظار تأیید پیدا نشد.')
  }
}

export async function updateCapacityLimits(input: {
  limits: unknown
}): Promise<void> {
  if (!Array.isArray(input.limits) || input.limits.length === 0) {
    throw new ScaleInputError('حداقل یک آستانه لازم است.')
  }
  const admin = requireClient()
  const { data: existingLimits, error: labelError } = await admin
    .from('scale_capacity_limits' as never)
    .select('metric,label')
  failQuery('scale_capacity_limits', labelError)
  const labels = new Map(
    (((existingLimits ?? []) as unknown[]) as Array<Record<string, unknown>>).map((row) => [
      String(row.metric ?? ''),
      String(row.label ?? ''),
    ]),
  )

  const rows = input.limits.map((entry) => {
    if (!entry || typeof entry !== 'object') {
      throw new ScaleInputError('آستانهٔ نامعتبر است.')
    }
    const row = entry as Record<string, unknown>
    const metric = row.metric
    if (
      typeof metric !== 'string' ||
      !(CAPACITY_LIMIT_METRICS as readonly string[]).includes(metric)
    ) {
      throw new ScaleInputError('معیار آستانه نامعتبر است.')
    }
    const warning = Number(row.warningPercent)
    const critical = Number(row.criticalPercent)
    if (!Number.isInteger(warning) || warning < 1 || warning > 99) {
      throw new ScaleInputError('درصد هشدار باید بین ۱ تا ۹۹ باشد.')
    }
    if (!Number.isInteger(critical) || critical < 2 || critical > 100 || critical <= warning) {
      throw new ScaleInputError('درصد بحرانی باید بزرگ‌تر از هشدار و حداکثر ۱۰۰ باشد.')
    }
    return {
      metric,
      label: labels.get(metric) || metric,
      limit_value: positiveInteger(row.limitValue, 'حد ظرفیت'),
      warning_percent: warning,
      critical_percent: critical,
      updated_at: new Date().toISOString(),
    }
  })

  const { error } = await admin
    .from('scale_capacity_limits' as never)
    .upsert(rows as never, { onConflict: 'metric' })
  failQuery('scale_capacity_limits', error)
}

export async function fetchArvanCostFromApi(): Promise<ArvanCostSnapshot> {
  const apiKey = process.env.ARVAN_API_KEY?.trim()
  if (!apiKey) {
    throw new ScaleConfigurationError(
      'کلید ماشین‌یوزر آروان تنظیم نشده است؛ قیمت را دستی ثبت کنید.',
    )
  }
  const region = process.env.ARVAN_REGION?.trim() || 'ir-northwest1'
  const planName = process.env.ARVAN_PLAN_NAME?.trim() || 'eco-small4'
  const endpoint = `https://ecc.${encodeURIComponent(region)}.arvanapis.ir/v3/flavors?perPage=200`

  let response: Response
  try {
    response = await fetch(endpoint, {
      headers: { Authorization: `Apikey ${apiKey}`, Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    })
  } catch (error) {
    console.warn('[admin/scale] Arvan flavor request failed', error)
    throw new ScaleUpstreamError('ارتباط با API آروان برقرار نشد.')
  }

  if (!response.ok) {
    throw new ScaleUpstreamError(`API آروان پاسخ ${response.status} داد.`)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new ScaleUpstreamError('پاسخ API آروان قابل خواندن نبود.')
  }

  const rows =
    payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)
      ? ((payload as { data: unknown[] }).data as Array<Record<string, unknown>>)
      : []
  const flavor = rows.find((row) => String(row.name ?? '') === planName)
  if (!flavor) {
    throw new ScaleUpstreamError(`پلن «${planName}» در پاسخ آروان پیدا نشد.`)
  }

  const monthly = Number(flavor.pricePerMonth)
  if (!Number.isFinite(monthly) || monthly <= 0) {
    throw new ScaleUpstreamError('قیمت ماهانه در پاسخ آروان نامعتبر است.')
  }

  const admin = requireClient()
  const { data, error } = await admin
    .from('arvan_cost_snapshots' as never)
    .insert({
      source: 'api',
      plan_name: planName,
      monthly_toman: Math.round(monthly),
      status: 'pending',
      note: 'دریافت خودکار از API آروان',
      details: {
        region,
        flavorId: flavor.id ?? null,
        cpuCores: flavor.cpuCores ?? null,
        memoryMegaBytes: flavor.memoryMegaBytes ?? null,
        diskGigaBytes: flavor.diskGigaBytes ?? null,
        pricePerHour: flavor.pricePerHour ?? null,
        pricePerDay: flavor.pricePerDay ?? null,
        offPercent: flavor.offPercent ?? null,
      },
    } as never)
    .select(ARVAN_COLUMNS)
    .single()
  failQuery('arvan_cost_snapshots', error)
  const snapshot = toArvanSnapshot((data ?? {}) as Record<string, unknown>)
  if (!snapshot) throw new AdminDataUnavailableError('قیمت آروان ثبت نشد.')
  return snapshot
}
