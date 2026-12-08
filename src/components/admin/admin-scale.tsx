'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { faDateTime, faNumber } from '@/components/admin/admin-format'
import {
  breakEvenSubscribers,
  capacityStateForLimit,
  estimatePlanEngineSeconds,
  financialVerdict,
  monthlyPrice,
  priceDeltaPercent,
  scaleAdvice,
  seriesForRange,
  worstCapacityState,
  type CapacityState,
  type FinancialVerdict,
} from '@/lib/admin/scale-format'
import {
  SCALE_SERIES_RANGES,
  type ArvanCostSnapshot,
  type CapacityLimit,
  type PlanPriceChange,
  type ScaleData,
  type ScaleSeriesPoint,
  type ScaleSeriesRange,
} from '@/lib/admin/scale-types'
import {
  effectiveToman,
  isDiscountActive,
  type PaidPlanId,
} from '@/lib/plans/prices'

const PLAN_LABELS: Record<PaidPlanId, string> = {
  bronze: 'برنزی',
  silver: 'نقرهای',
  gold: 'طلایی',
}

const PLAN_USAGE_LABELS: Record<string, string> = {
  free: 'رایگان',
  ...PLAN_LABELS,
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'در انتظار تأیید',
  approved: 'تأییدشده',
  rejected: 'ردشده',
}

const STATUS_CLASSES: Record<string, string> = {
  pending: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  approved: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  rejected: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
}

const SOURCE_LABELS: Record<ArvanCostSnapshot['source'], string> = {
  manual: 'دستی',
  api: 'API آروان',
}

const CAPACITY_LABELS: Record<CapacityState, string> = {
  ok: 'سالم',
  warning: 'هشدار',
  critical: 'بحرانی',
  unset: 'تنظیم‌نشده',
}

const CAPACITY_CLASSES: Record<CapacityState, string> = {
  ok: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  warning: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  critical: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
  unset: 'border-slate-600/40 bg-slate-600/10 text-slate-300',
}

const VERDICT_LABELS: Record<FinancialVerdict, string> = {
  loss: 'ضرر',
  thin: 'حاشیهٔ کم',
  healthy: 'سودده',
  unknown: 'نامشخص',
}

const VERDICT_TONES: Record<FinancialVerdict, SummaryTone> = {
  loss: 'danger',
  thin: 'warning',
  healthy: 'success',
  unknown: 'default',
}

const VERDICT_BADGES: Record<FinancialVerdict, string> = {
  loss: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
  thin: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  healthy: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  unknown: 'border-slate-600/40 bg-slate-600/10 text-slate-300',
}

const SERIES_RANGE_LABELS: Record<ScaleSeriesRange, string> = {
  7: '۷ روز',
  14: '۱۴ روز',
  30: '۳۰ روز',
  90: '۹۰ روز',
  365: '۱ سال',
}

type PlanDraft = {
  planId: PaidPlanId
  monthlyToman: string
  yearlyToman: string
  discountPercent: string
  discountNote: string
  discountEndsAt: string
  note: string
}

function formatToman(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return `${faNumber(value)} تومان`
}

function deltaLabel(current: number | null | undefined, next: number): string {
  if (current === null || current === undefined) return '—'
  const delta = priceDeltaPercent(current, next)
  if (delta === null) return '—'
  return `${delta > 0 ? '+' : ''}${faNumber(Math.round(delta))}٪`
}

function faDay(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('fa-IR', { month: '2-digit', day: '2-digit' })
}

function seriesLabel(point: ScaleSeriesPoint): string {
  return point.label ?? faDay(point.day)
}

function toLocalDateTimeInput(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${
        STATUS_CLASSES[status] ?? STATUS_CLASSES.pending
      }`}
    >
      {STATUS_LABELS[status] ?? status}
    </span>
  )
}

function CapacityBadge({ state }: { state: CapacityState }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${CAPACITY_CLASSES[state]}`}
    >
      {CAPACITY_LABELS[state]}
    </span>
  )
}

type SummaryTone = 'default' | 'danger' | 'warning' | 'success'

const SUMMARY_TONE_STYLES: Record<SummaryTone, { card: string; value: string }> = {
  default: { card: 'border-slate-800', value: 'text-slate-100' },
  danger: { card: 'border-rose-700/60', value: 'text-rose-200' },
  warning: { card: 'border-amber-700/60', value: 'text-amber-200' },
  success: { card: 'border-emerald-700/60', value: 'text-emerald-200' },
}

function SummaryCard({
  label,
  value,
  detail,
  badge,
  tone = 'default',
}: {
  label: string
  value: string
  detail: string
  badge?: React.ReactNode
  tone?: SummaryTone
}) {
  const styles = SUMMARY_TONE_STYLES[tone]
  return (
    <div className={`rounded-2xl border bg-slate-900/60 p-4 ${styles.card}`}>
      <p className="text-xs font-bold text-slate-400">{label}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <p className={`text-lg font-bold ${styles.value}`}>{value}</p>
        {badge}
      </div>
      <p className="mt-1 text-[11px] leading-5 text-slate-500">{detail}</p>
    </div>
  )
}

function ChartCard({
  title,
  points,
  value,
  unit,
}: {
  title: string
  points: ScaleSeriesPoint[]
  value: (point: ScaleSeriesPoint) => number
  unit?: string
}) {
  const max = Math.max(1, ...points.map(value))
  const total = points.reduce((sum, point) => sum + value(point), 0)

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-bold text-slate-300">{title}</h3>
        <span className="text-[11px] text-slate-500">
          {faNumber(total)}
          {unit ?? ''}
        </span>
      </div>
      {points.length === 0 ? (
        <p className="mt-4 text-xs text-slate-500">داده‌ای ثبت نشده است.</p>
      ) : (
        <>
          <div className="mt-3 flex h-24 items-end gap-1" role="img" aria-label={title}>
            {points.map((point) => {
              const amount = value(point)
              return (
                <div
                  key={point.day}
                  className="flex h-full flex-1 items-end"
                  title={`${seriesLabel(point)}: ${faNumber(amount)}${unit ?? ''}`}
                >
                  <div
                    className="w-full rounded-t bg-cyan-400/70"
                    style={{ height: `${Math.max(2, (amount / max) * 100)}%` }}
                  />
                </div>
              )
            })}
          </div>
          <div className="mt-2 flex justify-between text-[10px] text-slate-500">
            <span>{seriesLabel(points[0])}</span>
            <span>{seriesLabel(points[points.length - 1])}</span>
          </div>
        </>
      )}
    </div>
  )
}

function draftFrom(data: ScaleData, planId: PaidPlanId): PlanDraft {
  const price = data.planPrices[planId]
  return {
    planId,
    monthlyToman: String(price.monthlyToman),
    yearlyToman: String(price.yearlyToman),
    discountPercent: String(price.discountPercent),
    discountNote: price.discountNote ?? '',
    discountEndsAt: toLocalDateTimeInput(price.discountEndsAt),
    note: '',
  }
}

export function AdminScale({ data }: { data: ScaleData }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [planDraft, setPlanDraft] = useState<PlanDraft>(() => draftFrom(data, 'bronze'))
  const [arvanDraft, setArvanDraft] = useState({
    planName: data.arvanPlanName,
    monthlyToman: '',
    note: '',
  })
  const [limits, setLimits] = useState<CapacityLimit[]>(() =>
    data.limits.map((limit) => ({ ...limit })),
  )
  const [seriesRange, setSeriesRange] = useState<ScaleSeriesRange>(14)

  const chartPoints = seriesForRange(data.series, seriesRange)
  const rangeLabel =
    seriesRange === 365
      ? 'نمای یک سال؛ برای خوانایی، ماهانه تجمیع شده است.'
      : seriesRange === 90
        ? 'نمای ۹۰ روز؛ برای خوانایی، هفتگی تجمیع شده است.'
        : `${faNumber(seriesRange)} روز اخیر.`
  const rangeDescription =
    data.series.length < seriesRange
      ? `${rangeLabel} فقط ${faNumber(data.series.length)} روز داده در دسترس است.`
      : rangeLabel

  const capacityRows = limits.map((limit) => ({
    limit,
    ...capacityStateForLimit(limit, data.usage),
  }))
  const worst = worstCapacityState(capacityRows.map((row) => row.state))
  const advice = scaleAdvice({ ...data, limits })
  const currentCost = data.arvanCurrent?.monthlyToman ?? null
  const margin = currentCost === null ? null : data.revenuePotentialToman - currentCost
  const marginPercent =
    currentCost && currentCost > 0 && margin !== null
      ? Math.round((margin / currentCost) * 100)
      : null
  const verdict = financialVerdict(margin, currentCost)
  const breakEven =
    currentCost !== null && currentCost > 0
      ? breakEvenSubscribers(currentCost, data.planPrices)
      : null
  const pendingPlans = data.planChanges.filter((change) => change.status === 'pending')
  const recentPlans = data.planChanges.slice(0, 8)
  const recentArvan = data.arvanHistory.slice(0, 8)

  async function request(
    action: string,
    payload: Record<string, unknown>,
    success: string,
  ): Promise<boolean> {
    if (busy) return false
    setBusy(action)
    setMessage(null)
    setError(null)
    try {
      const response = await fetch('/api/admin/scale', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
      })
      const body = (await response.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null
      if (!response.ok) {
        setError(body?.error?.message ?? 'درخواست ثبت نشد.')
        return false
      }
      setMessage(success)
      router.refresh()
      return true
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
      return false
    } finally {
      setBusy(null)
    }
  }

  function selectPlan(planId: PaidPlanId) {
    setPlanDraft(draftFrom(data, planId))
  }

  async function submitPlan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await request(
      'propose_plan_price',
      {
        planId: planDraft.planId,
        monthlyToman: planDraft.monthlyToman,
        yearlyToman: planDraft.yearlyToman,
        discountPercent: planDraft.discountPercent,
        discountNote: planDraft.discountNote,
        discountEndsAt: planDraft.discountEndsAt,
        note: planDraft.note,
      },
      'پیشنهاد قیمت ثبت شد و تا تأیید اعمال نمی‌شود.',
    )
  }

  async function submitArvan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await request(
      'record_arvan_cost',
      {
        planName: arvanDraft.planName,
        monthlyToman: arvanDraft.monthlyToman,
        note: arvanDraft.note,
      },
      'هزینهٔ آروان ثبت شد و در انتظار تأیید است.',
    )
  }

  async function submitLimits(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await request(
      'update_limits',
      {
        limits: limits.map((limit) => ({
          metric: limit.metric,
          limitValue: limit.limitValue,
          warningPercent: limit.warningPercent,
          criticalPercent: limit.criticalPercent,
        })),
      },
      'آستانه‌های ظرفیت ذخیره شد.',
    )
  }

  function updateLimit(index: number, patch: Partial<CapacityLimit>) {
    setLimits((current) =>
      current.map((limit, position) =>
        position === index ? { ...limit, ...patch } : limit,
      ),
    )
  }

  return (
    <div className="space-y-5" data-testid="admin-scale">
      {message ? (
        <p className="rounded-xl border border-emerald-700/50 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="rounded-xl border border-rose-700/50 bg-rose-500/10 px-4 py-3 text-xs text-rose-200" role="alert">
          {error}
        </p>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="admin-scale-summary">
        <SummaryCard
          label="هزینهٔ ماهانهٔ سرور"
          value={formatToman(currentCost)}
          detail={
            data.arvanCurrent
              ? `${SOURCE_LABELS[data.arvanCurrent.source]} · ${faDateTime(
                  data.arvanCurrent.approvedAt ?? data.arvanCurrent.capturedAt,
                )}`
              : 'هنوز قیمت تأییدشده‌ای ثبت نشده است.'
          }
        />
        <SummaryCard
          label="درآمد بالقوهٔ ماهانه"
          value={formatToman(data.revenuePotentialToman)}
          detail={`${faNumber(data.paidProfiles)} پروفایل با پلن پرداختی؛ تخمینی و بدون در نظر گرفتن مالیات.`}
        />
        <SummaryCard
          label="حاشیهٔ بالقوه"
          value={formatToman(margin)}
          tone={VERDICT_TONES[verdict]}
          badge={
            <span
              className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${VERDICT_BADGES[verdict]}`}
            >
              {VERDICT_LABELS[verdict]}
            </span>
          }
          detail={
            marginPercent === null
              ? 'برای محاسبه، هزینهٔ سرور را ثبت و تأیید کنید.'
              : `${faNumber(marginPercent)}٪ نسبت به هزینهٔ سرور`
          }
        />
        <SummaryCard
          label="بدترین وضعیت ظرفیت"
          value={CAPACITY_LABELS[worst]}
          detail="بر اساس آستانه‌های همین صفحه و مصرف امروز."
          badge={<CapacityBadge state={worst} />}
        />
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <h2 className="text-sm font-bold">راهنمای مقیاس</h2>
        <ul className="mt-3 space-y-2 text-xs leading-6 text-slate-300">
          {advice.map((item) => (
            <li key={item} className="flex gap-2">
              <span className="text-cyan-300">•</span>
              <span>{item}</span>
            </li>
          ))}
        </ul>

        {breakEven ? (
          <div className="mt-4 grid gap-2 sm:grid-cols-3" data-testid="admin-scale-break-even">
            {(['bronze', 'silver', 'gold'] as PaidPlanId[]).map((planId) => (
              <div
                key={planId}
                className="rounded-xl border border-slate-800 bg-slate-950/40 p-3"
              >
                <p className="text-[11px] text-slate-500">
                  سربه‌سر فقط با {PLAN_LABELS[planId]}
                </p>
                <p className="mt-1 text-sm font-bold text-slate-200">
                  {faNumber(breakEven[planId])} مشترک
                </p>
                <p className="mt-1 text-[10px] text-slate-500">
                  هر مشترک: {formatToman(monthlyPrice(data.planPrices[planId]))}
                </p>
              </div>
            ))}
          </div>
        ) : null}

        {data.planUsage.length > 0 ? (
          <div className="mt-4" data-testid="admin-scale-plan-usage">
            <h3 className="text-xs font-bold text-slate-300">
              مصرف ۳۰ روز اخیر به تفکیک پلن
            </h3>
            <table className="mt-2 w-full text-xs">
              <thead>
                <tr className="text-slate-500">
                  <th className="py-1 text-right font-normal">پلن</th>
                  <th className="py-1 text-right font-normal">تحلیل</th>
                  <th className="py-1 text-right font-normal">کلید</th>
                  <th className="py-1 text-right font-normal">تخمین ثانیهٔ موتور</th>
                </tr>
              </thead>
              <tbody>
                {data.planUsage.map((row) => {
                  const estimate = estimatePlanEngineSeconds(row.plan, row.analyses)
                  return (
                    <tr
                      key={row.plan}
                      className="border-t border-slate-800/80 text-slate-300"
                    >
                      <td className="py-1.5">{PLAN_USAGE_LABELS[row.plan] ?? row.plan}</td>
                      <td className="py-1.5">{faNumber(row.analyses)}</td>
                      <td className="py-1.5">{faNumber(row.keys)}</td>
                      <td className="py-1.5">
                        {estimate === null ? '—' : `${faNumber(estimate)} ثانیه`}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <p className="mt-2 text-[10px] leading-5 text-slate-500">
              تخمین: ۶۰ حرکت در هر بازی × هزینهٔ اندازه‌گیری‌شده در عمق مجاز هر پلن؛ برای
              برنامه‌ریزی ظرفیت است، نه صورتحساب.
            </p>
            <p className="mt-2 text-[11px] leading-5 text-slate-400" data-testid="admin-scale-engine-cache">
              کش موتور (از آخرین ری‌استارت): نرخ برخورد{' '}
              <span className="font-bold text-slate-200">
                {faNumber(data.engineCache.hitRate)}٪
              </span>{' '}
              · {faNumber(data.engineCache.hits)} برخورد از{' '}
              {faNumber(data.engineCache.hits + data.engineCache.misses)} جست‌وجو · از
              حافظه {faNumber(data.engineCache.memoryHits)} · از عمق بیشتر{' '}
              {faNumber(data.engineCache.deeperHits)}
            </p>
          </div>
        ) : null}
      </section>

      <section className="grid gap-4 xl:grid-cols-[1.15fr_0.85fr]">
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold">هزینهٔ سرور آروان</h2>
              <p className="mt-1 text-xs leading-6 text-slate-500">
                قیمت تأییدشده مبنای حاشیهٔ سود است. مقدار دریافت‌شده یا دستی تا تأیید اعمال نمی‌شود.
              </p>
            </div>
            <span
              className={`rounded-full border px-3 py-1 text-[10px] font-bold ${
                data.arvanApiConfigured
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
              }`}
            >
              {data.arvanApiConfigured ? 'API تنظیم شده' : 'API تنظیم نشده'}
            </span>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
            <p className="text-xs text-slate-500">قیمت تأییدشده</p>
            <p className="mt-1 text-lg font-bold text-slate-100">
              {formatToman(data.arvanCurrent?.monthlyToman)}
            </p>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">
              {data.arvanCurrent
                ? `${data.arvanCurrent.planName} · ${SOURCE_LABELS[data.arvanCurrent.source]} · ${faDateTime(
                    data.arvanCurrent.approvedAt ?? data.arvanCurrent.capturedAt,
                  )}`
                : 'برای محاسبهٔ حاشیه، یک قیمت ثبت و تأیید کنید.'}
            </p>
            {data.arvanCurrent?.note ? (
              <p className="mt-2 text-[11px] leading-5 text-slate-400">{data.arvanCurrent.note}</p>
            ) : null}
          </div>

          <form onSubmit={submitArvan} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs text-slate-400">
                نام پلن
                <input
                  value={arvanDraft.planName}
                  onChange={(event) =>
                    setArvanDraft((current) => ({ ...current, planName: event.target.value }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
                  placeholder="eco-small4"
                />
              </label>
              <label className="block text-xs text-slate-400">
                هزینهٔ ماهانه (تومان)
                <input
                  value={arvanDraft.monthlyToman}
                  onChange={(event) =>
                    setArvanDraft((current) => ({
                      ...current,
                      monthlyToman: event.target.value,
                    }))
                  }
                  inputMode="numeric"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
                  placeholder="1401480"
                />
              </label>
            </div>
            <label className="block text-xs text-slate-400">
              یادداشت
              <input
                value={arvanDraft.note}
                onChange={(event) =>
                  setArvanDraft((current) => ({ ...current, note: event.target.value }))
                }
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
                placeholder="مثلاً قیمت پنل آروان در تاریخ …"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={busy !== null}
                className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === 'record_arvan_cost' ? 'در حال ثبت…' : 'ثبت دستی هزینه'}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  request(
                    'fetch_arvan_cost',
                    {},
                    'قیمت آروان از API دریافت و برای تأیید ثبت شد.',
                  )
                }
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === 'fetch_arvan_cost' ? 'در حال دریافت…' : 'دریافت از API'}
              </button>
            </div>
          </form>

          <p className="rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-[11px] leading-6 text-slate-500">
            دریافت خودکار به یک ماشین‌یوزر فقط‌خواندنی آروان با دسترسی IaaS نیاز دارد
            (<code className="text-slate-300">ARVAN_API_KEY</code>). یوزر بکاپ موقت
            <code className="mx-1 text-slate-300">chillichess-backup-v2</code>
            فقط S3 است و برای قیمت سرور کار نمی‌کند.
          </p>

          <div>
            <h3 className="text-xs font-bold text-slate-300">در انتظار تأیید</h3>
            {data.arvanPending.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">قیمت جدیدی در انتظار تأیید نیست.</p>
            ) : (
              <div className="mt-2 space-y-2">
                {data.arvanPending.map((snapshot) => (
                  <div
                    key={snapshot.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/40 p-3"
                  >
                    <div>
                      <p className="text-xs font-bold text-slate-200">
                        {formatToman(snapshot.monthlyToman)} · {snapshot.planName}
                      </p>
                      <p className="mt-1 text-[10px] text-slate-500">
                        {SOURCE_LABELS[snapshot.source]} · {faDateTime(snapshot.capturedAt)} · تغییر:{' '}
                        {deltaLabel(currentCost, snapshot.monthlyToman)}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() =>
                          request(
                            'approve_arvan_cost',
                            { snapshotId: snapshot.id },
                            'هزینهٔ آروان تأیید و به‌عنوان قیمت جاری ثبت شد.',
                          )
                        }
                        className="rounded-lg bg-emerald-400/90 px-3 py-1.5 text-[10px] font-bold text-slate-950 disabled:opacity-50"
                      >
                        تأیید
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() =>
                          request(
                            'reject_arvan_cost',
                            { snapshotId: snapshot.id },
                            'قیمت آروان رد شد.',
                          )
                        }
                        className="rounded-lg border border-slate-700 px-3 py-1.5 text-[10px] font-bold text-slate-300 disabled:opacity-50"
                      >
                        رد
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="text-sm font-bold">تاریخچهٔ هزینهٔ سرور</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[420px] text-right text-xs">
              <thead className="text-slate-500">
                <tr>
                  <th className="py-2 font-bold">تاریخ</th>
                  <th className="py-2 font-bold">مبلغ</th>
                  <th className="py-2 font-bold">منبع</th>
                  <th className="py-2 font-bold">وضعیت</th>
                </tr>
              </thead>
              <tbody>
                {recentArvan.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500">
                      ردیفی ثبت نشده است.
                    </td>
                  </tr>
                ) : (
                  recentArvan.map((snapshot) => (
                    <tr key={snapshot.id} className="border-t border-slate-800/80">
                      <td className="py-2 text-slate-400">{faDateTime(snapshot.capturedAt)}</td>
                      <td className="py-2 text-slate-200">{formatToman(snapshot.monthlyToman)}</td>
                      <td className="py-2 text-slate-400">{SOURCE_LABELS[snapshot.source]}</td>
                      <td className="py-2">
                        <StatusBadge status={snapshot.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <div>
          <h2 className="text-sm font-bold">قیمت پلن‌ها</h2>
          <p className="mt-1 text-xs leading-6 text-slate-500">
            قیمت‌های فعلی از دیتابیس خوانده می‌شوند. هر تغییر ابتدا پیشنهاد می‌شود و بعد از تأیید
            در صفحهٔ عمومی قیمت‌ها دیده می‌شود.
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          {(['bronze', 'silver', 'gold'] as PaidPlanId[]).map((planId) => {
            const price = data.planPrices[planId]
            const active = isDiscountActive(price)
            const monthly = active
              ? effectiveToman(price.monthlyToman, price.discountPercent)
              : price.monthlyToman
            const yearly = active
              ? effectiveToman(price.yearlyToman, price.discountPercent)
              : price.yearlyToman
            return (
              <div key={planId} className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-100">{PLAN_LABELS[planId]}</h3>
                  <button
                    type="button"
                    onClick={() => selectPlan(planId)}
                    className="rounded-lg border border-slate-700 px-2.5 py-1 text-[10px] font-bold text-slate-300 hover:border-slate-500"
                  >
                    ویرایش
                  </button>
                </div>
                <p className="mt-2 text-xs text-slate-400">
                  ماهانه: <span className="font-bold text-slate-200">{formatToman(monthly)}</span>
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  سالانه: <span className="font-bold text-slate-200">{formatToman(yearly)}</span>
                </p>
                {active ? (
                  <p className="mt-2 text-[11px] text-amber-200">
                    {faNumber(price.discountPercent)}٪ تخفیف
                    {price.discountNote ? ` · ${price.discountNote}` : ''}
                  </p>
                ) : null}
                <p className="mt-2 text-[10px] text-slate-500">
                  آخرین به‌روزرسانی: {faDateTime(price.updatedAt)}
                </p>
              </div>
            )
          })}
        </div>

        <form onSubmit={submitPlan} className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/40 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-300">
              پیشنهاد قیمت برای {PLAN_LABELS[planDraft.planId]}
            </h3>
            <select
              value={planDraft.planId}
              onChange={(event) => selectPlan(event.target.value as PaidPlanId)}
              className="rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
            >
              {(['bronze', 'silver', 'gold'] as PaidPlanId[]).map((planId) => (
                <option key={planId} value={planId}>
                  {PLAN_LABELS[planId]}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <label className="block text-xs text-slate-400">
              قیمت ماهانه (تومان)
              <input
                value={planDraft.monthlyToman}
                onChange={(event) =>
                  setPlanDraft((current) => ({ ...current, monthlyToman: event.target.value }))
                }
                inputMode="numeric"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
              />
            </label>
            <label className="block text-xs text-slate-400">
              قیمت سالانه (تومان)
              <input
                value={planDraft.yearlyToman}
                onChange={(event) =>
                  setPlanDraft((current) => ({ ...current, yearlyToman: event.target.value }))
                }
                inputMode="numeric"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
              />
            </label>
            <label className="block text-xs text-slate-400">
              تخفیف (٪)
              <input
                value={planDraft.discountPercent}
                onChange={(event) =>
                  setPlanDraft((current) => ({
                    ...current,
                    discountPercent: event.target.value,
                  }))
                }
                inputMode="numeric"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
              />
            </label>
            <label className="block text-xs text-slate-400">
              پایان تخفیف
              <input
                type="datetime-local"
                value={planDraft.discountEndsAt}
                onChange={(event) =>
                  setPlanDraft((current) => ({
                    ...current,
                    discountEndsAt: event.target.value,
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
              />
            </label>
            <label className="block text-xs text-slate-400">
              یادداشت تخفیف
              <input
                value={planDraft.discountNote}
                onChange={(event) =>
                  setPlanDraft((current) => ({
                    ...current,
                    discountNote: event.target.value,
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
                placeholder="مثلاً جشنوارهٔ زمستانه"
              />
            </label>
            <label className="block text-xs text-slate-400">
              یادداشت تغییر
              <input
                value={planDraft.note}
                onChange={(event) =>
                  setPlanDraft((current) => ({ ...current, note: event.target.value }))
                }
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400"
                placeholder="دلیل تغییر قیمت"
              />
            </label>
          </div>
          <p className="text-[11px] text-slate-500">
            تغییر نسبت به قیمت فعلی: ماهانه{' '}
            {deltaLabel(
              data.planPrices[planDraft.planId].monthlyToman,
              Number(planDraft.monthlyToman) || 0,
            )}{' '}
            · سالانه{' '}
            {deltaLabel(
              data.planPrices[planDraft.planId].yearlyToman,
              Number(planDraft.yearlyToman) || 0,
            )}
          </p>
          <button
            type="submit"
            disabled={busy !== null}
            className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === 'propose_plan_price' ? 'در حال ثبت…' : 'ثبت پیشنهاد قیمت'}
          </button>
        </form>

        <div>
          <h3 className="text-xs font-bold text-slate-300">پیشنهادهای در انتظار تأیید</h3>
          {pendingPlans.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">پیشنهاد قیمتی در انتظار تأیید نیست.</p>
          ) : (
            <div className="mt-2 space-y-2">
              {pendingPlans.map((change) => (
                <PlanChangeRow
                  key={change.id}
                  change={change}
                  currentMonthly={data.planPrices[change.planId].monthlyToman}
                  currentYearly={data.planPrices[change.planId].yearlyToman}
                  busy={busy !== null}
                  onApprove={() =>
                    request(
                      'approve_plan_price',
                      { changeId: change.id },
                      'قیمت پلن تأیید و اعمال شد.',
                    )
                  }
                  onReject={() =>
                    request(
                      'reject_plan_price',
                      { changeId: change.id },
                      'پیشنهاد قیمت رد شد.',
                    )
                  }
                />
              ))}
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-right text-xs">
            <thead className="text-slate-500">
              <tr>
                <th className="py-2 font-bold">پلن</th>
                <th className="py-2 font-bold">ماهانه</th>
                <th className="py-2 font-bold">سالانه</th>
                <th className="py-2 font-bold">تخفیف</th>
                <th className="py-2 font-bold">وضعیت</th>
                <th className="py-2 font-bold">زمان</th>
              </tr>
            </thead>
            <tbody>
              {recentPlans.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500">
                    تغییری ثبت نشده است.
                  </td>
                </tr>
              ) : (
                recentPlans.map((change) => (
                  <tr key={change.id} className="border-t border-slate-800/80">
                    <td className="py-2 text-slate-200">{PLAN_LABELS[change.planId]}</td>
                    <td className="py-2 text-slate-300">{formatToman(change.monthlyToman)}</td>
                    <td className="py-2 text-slate-300">{formatToman(change.yearlyToman)}</td>
                    <td className="py-2 text-slate-400">{faNumber(change.discountPercent)}٪</td>
                    <td className="py-2">
                      <StatusBadge status={change.status} />
                    </td>
                    <td className="py-2 text-slate-500">{faDateTime(change.proposedAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold">ظرفیت و مصرف</h2>
            <p className="mt-1 text-xs leading-6 text-slate-500">
              {rangeDescription} آستانه‌ها فقط هشدار می‌دهند؛ تغییر خودکار پلن یا خاموش‌کردن
              سرویس انجام نمی‌شود.
            </p>
          </div>
          <div
            className="hidden items-center gap-1 rounded-full border border-slate-700 bg-slate-950/60 p-1 lg:flex"
            role="group"
            aria-label="بازهٔ نمودار"
          >
            {SCALE_SERIES_RANGES.map((range) => (
              <button
                key={range}
                type="button"
                onClick={() => setSeriesRange(range)}
                aria-pressed={seriesRange === range}
                data-testid={`scale-range-${range}`}
                className={[
                  'rounded-full px-3 py-1.5 text-[11px] font-bold transition',
                  seriesRange === range
                    ? 'bg-cyan-400 text-slate-950'
                    : 'text-slate-400 hover:text-slate-100',
                ].join(' ')}
              >
                {SERIES_RANGE_LABELS[range]}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <ChartCard title="بازی‌ها" points={chartPoints} value={(point) => point.games} />
          <ChartCard title="تحلیل‌ها" points={chartPoints} value={(point) => point.analyses} />
          <ChartCard title="کلیدها" points={chartPoints} value={(point) => point.keys} />
          <ChartCard title="پازل‌ها" points={chartPoints} value={(point) => point.puzzles} />
        </div>
        <ChartCard
          title="مصرف موتور (دقیقه)"
          points={chartPoints}
          value={(point) => Math.round(point.engineSeconds / 60)}
          unit=" دقیقه"
        />

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-right text-xs">
            <thead className="text-slate-500">
              <tr>
                <th className="py-2 font-bold">معیار</th>
                <th className="py-2 font-bold">مصرف</th>
                <th className="py-2 font-bold">حد</th>
                <th className="py-2 font-bold">هشدار (٪)</th>
                <th className="py-2 font-bold">بحرانی (٪)</th>
                <th className="py-2 font-bold">وضعیت</th>
              </tr>
            </thead>
            <tbody>
              {limits.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500">
                    آستانه‌ای ثبت نشده است.
                  </td>
                </tr>
              ) : (
                limits.map((limit, index) => {
                  const row = capacityRows[index]
                  return (
                    <tr key={limit.metric} className="border-t border-slate-800/80">
                      <td className="py-2 text-slate-200">{limit.label}</td>
                      <td className="py-2 text-slate-300">
                        {faNumber(row.used)} ({faNumber(Math.round(row.percent))}٪)
                      </td>
                      <td className="py-2">
                        <input
                          value={limit.limitValue}
                          onChange={(event) =>
                            updateLimit(index, {
                              limitValue: Number(event.target.value),
                            })
                          }
                          inputMode="numeric"
                          className="w-24 rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-1 text-xs text-slate-100 outline-none focus:border-cyan-400"
                        />
                      </td>
                      <td className="py-2">
                        <input
                          value={limit.warningPercent}
                          onChange={(event) =>
                            updateLimit(index, {
                              warningPercent: Number(event.target.value),
                            })
                          }
                          inputMode="numeric"
                          className="w-20 rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-1 text-xs text-slate-100 outline-none focus:border-cyan-400"
                        />
                      </td>
                      <td className="py-2">
                        <input
                          value={limit.criticalPercent}
                          onChange={(event) =>
                            updateLimit(index, {
                              criticalPercent: Number(event.target.value),
                            })
                          }
                          inputMode="numeric"
                          className="w-20 rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-1 text-xs text-slate-100 outline-none focus:border-cyan-400"
                        />
                      </td>
                      <td className="py-2">
                        <CapacityBadge state={row.state} />
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
        <form onSubmit={submitLimits}>
          <button
            type="submit"
            disabled={busy !== null || limits.length === 0}
            className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === 'update_limits' ? 'در حال ذخیره…' : 'ذخیرهٔ آستانه‌ها'}
          </button>
        </form>
      </section>

      <section className="rounded-2xl border border-amber-700/50 bg-amber-500/5 p-5 text-xs leading-6 text-amber-100/90">
        <p className="font-bold">یادآوری پیش از تغییر پلن</p>
        <p className="mt-2">
          قبل از ارتقای سرور یا تغییر قیمت، از دیتابیس بکاپ بگیرید و تست ریستور را بررسی کنید.
          قیمت آروان را از پنل یا API فقط‌خواندنی بگیرید؛ کلید را در کلاینت قرار ندهید.
        </p>
        <p className="mt-2 text-amber-200/70">
          اگر <code>ARVAN_API_KEY</code> تنظیم نشده باشد، ثبت دستی قیمت کافی است. یوزر بکاپ
          موقت، دسترسی IaaS ندارد.
        </p>
      </section>
    </div>
  )
}

function PlanChangeRow({
  change,
  currentMonthly,
  currentYearly,
  busy,
  onApprove,
  onReject,
}: {
  change: PlanPriceChange
  currentMonthly: number
  currentYearly: number
  busy: boolean
  onApprove: () => void
  onReject: () => void
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
      <div>
        <p className="text-xs font-bold text-slate-200">
          {PLAN_LABELS[change.planId]} · ماهانه {formatToman(change.monthlyToman)} · سالانه{' '}
          {formatToman(change.yearlyToman)}
        </p>
        <p className="mt-1 text-[10px] text-slate-500">
          تخفیف {faNumber(change.discountPercent)}٪
          {change.discountNote ? ` · ${change.discountNote}` : ''} ·{' '}
          {faDateTime(change.proposedAt)}
        </p>
        <p className="mt-1 text-[10px] text-slate-500">
          تغییر ماهانه: {deltaLabel(currentMonthly, change.monthlyToman)} · سالانه:{' '}
          {deltaLabel(currentYearly, change.yearlyToman)}
        </p>
        {change.note ? (
          <p className="mt-1 text-[10px] text-slate-400">{change.note}</p>
        ) : null}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onApprove}
          className="rounded-lg bg-emerald-400/90 px-3 py-1.5 text-[10px] font-bold text-slate-950 disabled:opacity-50"
        >
          تأیید
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onReject}
          className="rounded-lg border border-slate-700 px-3 py-1.5 text-[10px] font-bold text-slate-300 disabled:opacity-50"
        >
          رد
        </button>
      </div>
    </div>
  )
}
