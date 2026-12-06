'use client'

import { useCallback, useState, type FormEvent } from 'react'

import { faDateTime, faNumber } from '@/components/admin/admin-format'
import {
  BILLING_LABELS,
  DISCOUNT_GROUPS,
  PLAN_LABELS,
  discountOfferLabel,
  discountPlanScopeLabel,
  discountStatusLabel,
  type AdminDiscountsData,
  type DiscountBillingPeriod,
  type DiscountGroupId,
  type DiscountType,
  type DiscountValidationView,
} from '@/lib/discounts/types'
import { PAID_PLAN_IDS, type PaidPlanId } from '@/lib/plans/prices'

/**
 * The discount desk.
 *
 * Every rule the form offers is a column the database already enforces, so this
 * component never needs to decide whether a code is valid; it only describes the
 * intent and shows what the service returned. Codes for people are generated
 * one per account and never reused across accounts, which is what makes a leaked
 * screenshot of one code useless to the next person.
 */

type CreateMode = 'public' | 'users' | 'group'
type TargetMode = 'group' | 'usernames'

type FormState = {
  code: string
  label: string
  publicNote: string
  discountType: DiscountType
  value: string
  maxDiscount: string
  minSubtotal: string
  billingPeriod: DiscountBillingPeriod
  startsAt: string
  endsAt: string
  maxRedemptions: string
  perUser: string
  isFeatured: boolean
  notify: boolean
  notifyMessage: string
}

const inputClass =
  'w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-cyan-400'
const labelClass = 'block space-y-1 text-[11px] font-medium text-slate-400'
const primaryButton =
  'rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50'
const secondaryButton =
  'rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50'
const dangerButton =
  'rounded-xl border border-rose-700/60 px-3 py-2 text-xs font-bold text-rose-300 transition hover:border-rose-500 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-50'

const STATUS_CLASSES: Record<string, string> = {
  active: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  scheduled: 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200',
  expired: 'border-slate-600/60 bg-slate-600/10 text-slate-300',
  exhausted: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  paused: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
}

function initialForm(): FormState {
  return {
    code: '',
    label: '',
    publicNote: '',
    discountType: 'percent',
    value: '20',
    maxDiscount: '',
    minSubtotal: '0',
    billingPeriod: 'both',
    startsAt: '',
    endsAt: '',
    maxRedemptions: '',
    perUser: '1',
    isFeatured: true,
    notify: true,
    notifyMessage: '',
  }
}

function splitUsernames(value: string): string[] {
  return value
    .split(/[\s,،]+/)
    .map((name) => name.trim())
    .filter(Boolean)
}

function StatusBadge({ code }: { code: AdminDiscountsData['codes'][number] }) {
  const status = discountStatusLabel(code)
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${
        STATUS_CLASSES[status.state] ?? STATUS_CLASSES.expired
      }`}
    >
      {status.label}
    </span>
  )
}

function SummaryCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <p className="text-xs font-bold text-slate-400">{label}</p>
      <p className="mt-2 text-lg font-bold text-slate-100">{value}</p>
      <p className="mt-1 text-[11px] leading-5 text-slate-500">{detail}</p>
    </div>
  )
}

export function DiscountsManager({ initialData }: { initialData: AdminDiscountsData }) {
  const [data, setData] = useState(initialData)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [mode, setMode] = useState<CreateMode>('public')
  const [createTarget, setCreateTarget] = useState<TargetMode>('group')
  const [form, setForm] = useState<FormState>(initialForm)
  const [planIds, setPlanIds] = useState<PaidPlanId[]>([])
  const [group, setGroup] = useState<DiscountGroupId>('all')
  const [usernames, setUsernames] = useState('')
  const [createdCodes, setCreatedCodes] = useState<string[]>([])

  const [sendCodeId, setSendCodeId] = useState('')
  const [sendTarget, setSendTarget] = useState<TargetMode>('group')
  const [sendGroup, setSendGroup] = useState<DiscountGroupId>('active_30d')
  const [sendUsernames, setSendUsernames] = useState('')
  const [sendMessage, setSendMessage] = useState('')

  const [filter, setFilter] = useState('')
  const [testCode, setTestCode] = useState('')
  const [testUsername, setTestUsername] = useState('')
  const [testPlan, setTestPlan] = useState<PaidPlanId>('silver')
  const [testBilling, setTestBilling] = useState<'monthly' | 'yearly'>('yearly')
  const [testSubtotal, setTestSubtotal] = useState('159000')
  const [testResult, setTestResult] = useState<DiscountValidationView | null>(null)

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/discounts', { cache: 'no-store' })
      const payload = (await response.json().catch(() => null)) as
        | AdminDiscountsData
        | { error?: { message?: string } }
        | null
      if (!response.ok) {
        setError(
          (payload as { error?: { message?: string } } | null)?.error?.message ??
            'خواندن فهرست کدها ناموفق بود.',
        )
        return
      }
      setData(payload as AdminDiscountsData)
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    }
  }, [])

  async function request(
    action: string,
    payload: Record<string, unknown>,
    success: string,
  ): Promise<{ ok: boolean; result: Record<string, unknown> | null }> {
    if (busy) return { ok: false, result: null }
    setBusy(action)
    setMessage(null)
    setError(null)
    try {
      const response = await fetch('/api/admin/discounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
      })
      const body = (await response.json().catch(() => null)) as
        | (Record<string, unknown> & { error?: { message?: string } })
        | null
      if (!response.ok) {
        setError(body?.error?.message ?? 'درخواست ثبت نشد.')
        return { ok: false, result: null }
      }
      setMessage(success)
      await load()
      return { ok: true, result: body }
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
      return { ok: false, result: null }
    } finally {
      setBusy(null)
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setMessage(`کد ${text} کپی شد.`)
    } catch {
      setError('مرورگر اجازهٔ کپی نداد؛ کد را دستی انتخاب کنید.')
    }
  }

  function patchForm(patch: Partial<FormState>) {
    setForm((current) => ({ ...current, ...patch }))
  }

  function togglePlan(planId: PaidPlanId) {
    setPlanIds((current) =>
      current.includes(planId)
        ? current.filter((entry) => entry !== planId)
        : [...current, planId],
    )
  }

  async function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = Number(form.value)
    if (!Number.isFinite(value) || value <= 0) {
      setError('مقدار تخفیف را وارد کنید.')
      return
    }

    const payload: Record<string, unknown> = {
      mode: mode === 'public' ? 'public' : createTarget === 'group' ? 'group' : 'users',
      label: form.label,
      publicNote: mode === 'public' ? form.publicNote : undefined,
      isFeatured: mode === 'public' ? form.isFeatured : false,
      discountType: form.discountType,
      percentOff: form.discountType === 'percent' ? value : undefined,
      amountOffToman: form.discountType === 'amount' ? value : undefined,
      maxDiscountToman:
        form.discountType === 'percent' && form.maxDiscount ? Number(form.maxDiscount) : undefined,
      minSubtotalToman: form.minSubtotal ? Number(form.minSubtotal) : 0,
      planIds,
      billingPeriod: form.billingPeriod,
      startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : undefined,
      endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null,
      maxRedemptions: form.maxRedemptions ? Number(form.maxRedemptions) : null,
      maxRedemptionsPerUser: form.perUser ? Number(form.perUser) : 1,
    }

    if (mode === 'public') {
      payload.code = form.code || undefined
    } else if (createTarget === 'group') {
      payload.group = group
      payload.notify = form.notify
      payload.notifyMessage = form.notifyMessage
    } else {
      payload.usernames = splitUsernames(usernames)
      payload.notify = form.notify
      payload.notifyMessage = form.notifyMessage
    }

    const result = await request(
      'create_codes',
      payload,
      mode === 'public' ? 'کد عمومی ساخته شد.' : 'کدهای اختصاصی ساخته و ارسال شد.',
    )
    if (result.ok) {
      const codes = Array.isArray(result.result?.codes)
        ? (result.result.codes.filter((code): code is string => typeof code === 'string'))
        : []
      setCreatedCodes(codes)
      const missing = Array.isArray(result.result?.missingUsernames)
        ? (result.result.missingUsernames as unknown[]).filter(
            (name): name is string => typeof name === 'string',
          )
        : []
      if (missing.length > 0) {
        setError(`این نام‌ها پیدا نشدند: ${missing.join('، ')}`)
      }
      if (mode === 'public') {
        setForm((current) => ({ ...current, code: '', label: '', publicNote: '' }))
      } else {
        setUsernames('')
      }
    }
  }

  async function submitSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!sendCodeId) {
      setError('کد موردنظر را انتخاب کنید.')
      return
    }
    const payload: Record<string, unknown> = {
      codeId: sendCodeId,
      message: sendMessage,
    }
    if (sendTarget === 'group') {
      payload.group = sendGroup
    } else {
      payload.usernames = splitUsernames(sendUsernames)
    }
    const result = await request('notify_code', payload, 'کد تخفیف به گیرندگان ارسال شد.')
    if (result.ok && typeof result.result?.notifications === 'number') {
      setMessage(
        `کد برای ${faNumber(Number(result.result.notifications))} حساب به نوتیف‌ها اضافه شد.`,
      )
    }
    const missing = Array.isArray(result.result?.missingUsernames)
      ? (result.result.missingUsernames as unknown[]).filter(
          (name): name is string => typeof name === 'string',
        )
      : []
    if (missing.length > 0) {
      setError(`این نام‌ها پیدا نشدند: ${missing.join('، ')}`)
    }
  }

  async function toggleActive(codeId: string, active: boolean) {
    await request(
      'set_active',
      { codeId, active },
      active ? 'کد فعال شد.' : 'کد متوقف شد.',
    )
  }

  async function removeCode(codeId: string, code: string) {
    if (!window.confirm(`کد ${code} حذف شود؟ این کار برگشت‌پذیر نیست.`)) return
    await request('delete_code', { codeId }, 'کد حذف شد.')
  }

  async function submitTest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const response = await request('test_validate', {
      code: testCode,
      username: testUsername || undefined,
      planId: testPlan,
      billingPeriod: testBilling,
      subtotalToman: Number(testSubtotal) || 0,
    }, 'آزمون انجام شد.')
    if (!response.ok) return
    const result = response.result?.result
    setTestResult(result ? (result as DiscountValidationView) : null)
  }

  const visibleCodes = data.codes.filter((code) => {
    const needle = filter.trim().toLowerCase()
    if (!needle) return true
    return (
      code.code.toLowerCase().includes(needle) ||
      (code.label ?? '').toLowerCase().includes(needle)
    )
  })
  const activeCodes = data.codes.filter((code) => code.active)
  const selectedGroupCount =
    data.groups.find((entry) => entry.id === group)?.count ?? 0
  const sendGroupCount =
    data.groups.find((entry) => entry.id === sendGroup)?.count ?? 0
  const selectedSendCode = data.codes.find((code) => code.id === sendCodeId) ?? null

  return (
    <div className="space-y-5" data-testid="admin-discounts">
      {message ? (
        <p
          className="rounded-xl border border-emerald-700/50 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
          role="status"
        >
          {message}
        </p>
      ) : null}
      {error ? (
        <p
          className="rounded-xl border border-rose-700/50 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <section
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
        data-testid="admin-discounts-summary"
      >
        <SummaryCard
          label="کدهای فعال"
          value={faNumber(data.totals.activeCodes)}
          detail="کدهایی که اکنون قابل استفاده‌اند."
        />
        <SummaryCard
          label="کدهای روی سایت"
          value={faNumber(data.totals.featuredCodes)}
          detail="در صفحهٔ قیمت نمایش داده می‌شوند."
        />
        <SummaryCard
          label="دفعات استفاده"
          value={faNumber(data.totals.redemptions)}
          detail="همهٔ استفاده‌های ثبت‌شده، شامل کدهای حذف‌شده هم نیست."
        />
        <SummaryCard
          label="جمع تخفیف اعطاشده"
          value={`${faNumber(data.totals.discountToman)} تومان`}
          detail="فقط استفاده‌های تکمیل‌شده."
        />
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold">ساخت کد تخفیف</h2>
            <p className="mt-1 text-xs leading-6 text-slate-500">
              کد عمومی را کاربر از صفحهٔ قیمت کپی می‌کند. کد اختصاصی برای هر حساب یکتا ساخته
              می‌شود و با نوتیف برای همان حساب فرستاده می‌شود.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'public' as CreateMode, label: 'کد عمومی' },
                { id: 'users' as CreateMode, label: 'یک یا چند کاربر' },
                { id: 'group' as CreateMode, label: 'گروهی از کاربران' },
              ]
            ).map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => setMode(entry.id)}
                className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
                  mode === entry.id
                    ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                    : 'border-slate-700 text-slate-300 hover:border-slate-500'
                }`}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </div>

        <form className="mt-5 space-y-4" onSubmit={submitCreate}>
          {mode === 'public' ? (
            <div className="grid gap-3 md:grid-cols-2">
              <label className={labelClass}>
                کد (خالی بگذارید تا خودکار ساخته شود)
                <div className="flex gap-2">
                  <input
                    value={form.code}
                    onChange={(event) => patchForm({ code: event.target.value.toUpperCase() })}
                    placeholder="CHILLI-20"
                    className={inputClass}
                    dir="ltr"
                  />
                  <button
                    type="button"
                    className={secondaryButton}
                    onClick={() =>
                      patchForm({
                        code: `CHILLI-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${Math.random()
                          .toString(36)
                          .slice(2, 6)
                          .toUpperCase()}`,
                      })
                    }
                  >
                    پیشنهاد
                  </button>
                </div>
              </label>
              <label className={labelClass}>
                برچسب داخلی
                <input
                  value={form.label}
                  onChange={(event) => patchForm({ label: event.target.value })}
                  placeholder="مثلاً کمپین زمستان"
                  className={inputClass}
                />
              </label>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              <label className={labelClass}>
                برچسب داخلی
                <input
                  value={form.label}
                  onChange={(event) => patchForm({ label: event.target.value })}
                  placeholder="مثلاً وفاداری بازیکنان قدیمی"
                  className={inputClass}
                />
              </label>
              <div className="flex flex-wrap items-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateTarget('group')}
                  className={`${secondaryButton} ${
                    createTarget === 'group' ? 'border-cyan-400 text-cyan-200' : ''
                  }`}
                >
                  ارسال به گروه
                </button>
                <button
                  type="button"
                  onClick={() => setCreateTarget('usernames')}
                  className={`${secondaryButton} ${
                    createTarget === 'usernames' ? 'border-cyan-400 text-cyan-200' : ''
                  }`}
                >
                  نام کاربری مشخص
                </button>
              </div>
            </div>
          )}

          {mode !== 'public' && createTarget === 'group' ? (
            <div className="grid gap-3 md:grid-cols-[1fr_auto]">
              <label className={labelClass}>
                گروه گیرندگان
                <select
                  value={group}
                  onChange={(event) => setGroup(event.target.value as DiscountGroupId)}
                  className={inputClass}
                >
                  {DISCOUNT_GROUPS.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="self-end pb-2 text-xs text-slate-500">
                {faNumber(selectedGroupCount)} حساب در این گروه
              </p>
            </div>
          ) : null}

          {mode !== 'public' && createTarget === 'usernames' ? (
            <label className={labelClass}>
              نام‌های کاربری (با فاصله یا ویرگول جدا کنید)
              <textarea
                value={usernames}
                onChange={(event) => setUsernames(event.target.value)}
                rows={3}
                placeholder="alice, bob"
                className={inputClass}
                dir="ltr"
              />
            </label>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label className={labelClass}>
              نوع تخفیف
              <select
                value={form.discountType}
                onChange={(event) =>
                  patchForm({ discountType: event.target.value as DiscountType })
                }
                className={inputClass}
              >
                <option value="percent">درصدی</option>
                <option value="amount">مبلغ ثابت (تومان)</option>
              </select>
            </label>
            <label className={labelClass}>
              {form.discountType === 'percent' ? 'درصد تخفیف' : 'مبلغ تخفیف'}
              <input
                type="number"
                min={1}
                max={form.discountType === 'percent' ? 100 : undefined}
                value={form.value}
                onChange={(event) => patchForm({ value: event.target.value })}
                className={inputClass}
              />
            </label>
            <label className={labelClass}>
              سقف تخفیف درصدی (اختیاری)
              <input
                type="number"
                min={1}
                value={form.maxDiscount}
                disabled={form.discountType !== 'percent'}
                onChange={(event) => patchForm({ maxDiscount: event.target.value })}
                className={inputClass}
              />
            </label>
            <label className={labelClass}>
              حداقل مبلغ خرید (تومان)
              <input
                type="number"
                min={0}
                value={form.minSubtotal}
                onChange={(event) => patchForm({ minSubtotal: event.target.value })}
                className={inputClass}
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label className={labelClass}>
              دورهٔ پرداخت
              <select
                value={form.billingPeriod}
                onChange={(event) =>
                  patchForm({ billingPeriod: event.target.value as DiscountBillingPeriod })
                }
                className={inputClass}
              >
                <option value="both">{BILLING_LABELS.both}</option>
                <option value="monthly">{BILLING_LABELS.monthly}</option>
                <option value="yearly">{BILLING_LABELS.yearly}</option>
              </select>
            </label>
            <label className={labelClass}>
              شروع (خالی = همین حالا)
              <input
                type="datetime-local"
                value={form.startsAt}
                onChange={(event) => patchForm({ startsAt: event.target.value })}
                className={inputClass}
              />
            </label>
            <label className={labelClass}>
              پایان (خالی = بدون انقضا)
              <input
                type="datetime-local"
                value={form.endsAt}
                onChange={(event) => patchForm({ endsAt: event.target.value })}
                className={inputClass}
              />
            </label>
            <label className={labelClass}>
              سقف کل استفاده (خالی = نامحدود)
              <input
                type="number"
                min={1}
                value={form.maxRedemptions}
                onChange={(event) => patchForm({ maxRedemptions: event.target.value })}
                className={inputClass}
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label className={labelClass}>
              سقف استفادهٔ هر حساب
              <input
                type="number"
                min={1}
                max={1000}
                value={form.perUser}
                onChange={(event) => patchForm({ perUser: event.target.value })}
                className={inputClass}
              />
            </label>
            {mode === 'public' ? (
              <>
                <label className={labelClass}>
                  یادداشت روی صفحهٔ قیمت (اختیاری)
                  <input
                    value={form.publicNote}
                    onChange={(event) => patchForm({ publicNote: event.target.value })}
                    placeholder="مثلاً فقط تا پایان هفته"
                    className={inputClass}
                  />
                </label>
                <label className="flex items-end gap-2 pb-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={form.isFeatured}
                    onChange={(event) => patchForm({ isFeatured: event.target.checked })}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-900"
                  />
                  روی صفحهٔ قیمت نمایش داده شود
                </label>
              </>
            ) : (
              <>
                <label className="flex items-end gap-2 pb-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={form.notify}
                    onChange={(event) => patchForm({ notify: event.target.checked })}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-900"
                  />
                  ارسال کد به نوتیف گیرندگان
                </label>
                <label className={labelClass}>
                  متن نوتیف (اختیاری، {`{code}`} جای کد)
                  <input
                    value={form.notifyMessage}
                    onChange={(event) => patchForm({ notifyMessage: event.target.value })}
                    placeholder="کد تخفیف ویژهٔ شما: {code}"
                    className={inputClass}
                  />
                </label>
              </>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-medium text-slate-400">
              پلن‌های مجاز {planIds.length === 0 ? '(خالی = همهٔ پلن‌ها)' : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              {PAID_PLAN_IDS.map((planId) => (
                <button
                  key={planId}
                  type="button"
                  onClick={() => togglePlan(planId)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                    planIds.includes(planId)
                      ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                      : 'border-slate-700 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {PLAN_LABELS[planId]}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className={primaryButton} disabled={busy !== null}>
              {mode === 'public' ? 'ساخت کد عمومی' : 'ساخت و ارسال کدهای اختصاصی'}
            </button>
            {mode !== 'public' ? (
              <span className="text-[11px] text-slate-500">
                برای هر گیرنده یک کد یکتا ساخته می‌شود؛ برای {faNumber(
                  createTarget === 'group' ? selectedGroupCount : splitUsernames(usernames).length,
                )} نفر.
              </span>
            ) : null}
          </div>
        </form>

        {createdCodes.length > 0 ? (
          <div
            className="mt-4 rounded-xl border border-emerald-700/50 bg-emerald-500/10 p-4"
            data-testid="admin-discounts-created-codes"
          >
            <p className="text-xs font-bold text-emerald-200">
              کدهای ساخته‌شده ({faNumber(createdCodes.length)})
            </p>
            <div className="mt-2 flex flex-wrap gap-2" dir="ltr">
              {createdCodes.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => void copy(code)}
                  className="rounded-lg border border-emerald-600/50 bg-slate-950 px-2 py-1 font-mono text-xs text-emerald-200 hover:border-emerald-400"
                >
                  {code}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="text-sm font-bold">ارسال کد موجود به گروه</h2>
          <p className="mt-1 text-xs leading-6 text-slate-500">
            کد فعلی را بدون ساختن کد جدید برای گروهی از کاربران می‌فرستد. برای کد اختصاصی،
            گیرندگان به‌صورت خودکار به فهرست مجاز اضافه می‌شوند.
          </p>
          <form className="mt-4 space-y-3" onSubmit={submitSend}>
            <label className={labelClass}>
              کد
              <select
                value={sendCodeId}
                onChange={(event) => setSendCodeId(event.target.value)}
                className={inputClass}
              >
                <option value="">یک کد را انتخاب کنید</option>
                {activeCodes.map((code) => (
                  <option key={code.id} value={code.id}>
                    {code.code} — {discountOfferLabel(code)}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSendTarget('group')}
                className={`${secondaryButton} ${
                  sendTarget === 'group' ? 'border-cyan-400 text-cyan-200' : ''
                }`}
              >
                گروه
              </button>
              <button
                type="button"
                onClick={() => setSendTarget('usernames')}
                className={`${secondaryButton} ${
                  sendTarget === 'usernames' ? 'border-cyan-400 text-cyan-200' : ''
                }`}
              >
                نام کاربری
              </button>
            </div>
            {sendTarget === 'group' ? (
              <label className={labelClass}>
                گروه گیرندگان
                <select
                  value={sendGroup}
                  onChange={(event) => setSendGroup(event.target.value as DiscountGroupId)}
                  className={inputClass}
                >
                  {DISCOUNT_GROUPS.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
                <span className="block pt-1 text-[10px] text-slate-500">
                  {faNumber(sendGroupCount)} حساب در این گروه
                </span>
              </label>
            ) : (
              <label className={labelClass}>
                نام‌های کاربری
                <textarea
                  value={sendUsernames}
                  onChange={(event) => setSendUsernames(event.target.value)}
                  rows={3}
                  className={inputClass}
                  dir="ltr"
                />
              </label>
            )}
            <label className={labelClass}>
              متن نوتیف (اختیاری، {`{code}`} جای کد)
              <textarea
                value={sendMessage}
                onChange={(event) => setSendMessage(event.target.value)}
                rows={2}
                className={inputClass}
              />
            </label>
            {selectedSendCode ? (
              <p className="text-[11px] leading-6 text-slate-500">
                {selectedSendCode.audience === 'targeted'
                  ? 'کد اختصاصی است؛ گیرندگان جدید به فهرست مجاز اضافه می‌شوند.'
                  : 'کد عمومی است؛ همهٔ گیرندگان می‌توانند آن را استفاده کنند.'}
              </p>
            ) : null}
            <button type="submit" className={primaryButton} disabled={busy !== null}>
              ارسال به نوتیف‌ها
            </button>
          </form>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="text-sm font-bold">آزمون کد</h2>
          <p className="mt-1 text-xs leading-6 text-slate-500">
            همان محاسبهٔ checkout را روی یک خرید فرضی اجرا می‌کند. اگر نام کاربری بدهید،
            محدودیت هر حساب هم بررسی می‌شود.
          </p>
          <form className="mt-4 space-y-3" onSubmit={submitTest}>
            <label className={labelClass}>
              کد
              <input
                value={testCode}
                onChange={(event) => setTestCode(event.target.value.toUpperCase())}
                className={inputClass}
                dir="ltr"
              />
            </label>
            <label className={labelClass}>
              نام کاربری (اختیاری)
              <input
                value={testUsername}
                onChange={(event) => setTestUsername(event.target.value)}
                className={inputClass}
                dir="ltr"
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className={labelClass}>
                پلن
                <select
                  value={testPlan}
                  onChange={(event) => setTestPlan(event.target.value as PaidPlanId)}
                  className={inputClass}
                >
                  {PAID_PLAN_IDS.map((planId) => (
                    <option key={planId} value={planId}>
                      {PLAN_LABELS[planId]}
                    </option>
                  ))}
                </select>
              </label>
              <label className={labelClass}>
                دوره
                <select
                  value={testBilling}
                  onChange={(event) =>
                    setTestBilling(event.target.value as 'monthly' | 'yearly')
                  }
                  className={inputClass}
                >
                  <option value="monthly">ماهانه</option>
                  <option value="yearly">سالانه</option>
                </select>
              </label>
              <label className={labelClass}>
                مبلغ (تومان)
                <input
                  type="number"
                  min={0}
                  value={testSubtotal}
                  onChange={(event) => setTestSubtotal(event.target.value)}
                  className={inputClass}
                />
              </label>
            </div>
            <button type="submit" className={secondaryButton} disabled={busy !== null}>
              محاسبه
            </button>
          </form>
          {testResult ? (
            <div
              className={`mt-4 rounded-xl border p-3 text-xs leading-6 ${
                testResult.valid
                  ? 'border-emerald-700/50 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-700/50 bg-rose-500/10 text-rose-200'
              }`}
              data-testid="admin-discounts-test-result"
            >
              <p className="font-bold">{testResult.message}</p>
              <p className="mt-1 text-slate-300">
                مبلغ خرید: {faNumber(testResult.subtotalToman)} تومان · تخفیف:{' '}
                {faNumber(testResult.discountToman)} تومان · قابل پرداخت:{' '}
                {faNumber(testResult.finalToman)} تومان
              </p>
            </div>
          ) : null}
        </div>
      </section>

      <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold">کدها</h2>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="جست‌وجوی کد یا برچسب…"
              className={`${inputClass} w-56`}
            />
            <button type="button" className={secondaryButton} onClick={() => void load()}>
              بازخوانی
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table
            className="w-full min-w-[980px] text-right text-xs"
            data-testid="admin-discounts-table"
          >
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="px-3 py-3 font-medium">کد</th>
                <th className="px-3 py-3 font-medium">تخفیف</th>
                <th className="px-3 py-3 font-medium">دامنه</th>
                <th className="px-3 py-3 font-medium">اعتبار</th>
                <th className="px-3 py-3 font-medium">استفاده</th>
                <th className="px-3 py-3 font-medium">وضعیت</th>
                <th className="px-3 py-3 font-medium">عملیات</th>
              </tr>
            </thead>
            <tbody>
              {visibleCodes.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                    هنوز کدی ساخته نشده است.
                  </td>
                </tr>
              ) : (
                visibleCodes.map((code) => (
                  <tr key={code.id} className="border-b border-slate-800/60 last:border-0">
                    <td className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => void copy(code.code)}
                        className="font-mono text-cyan-300 hover:text-cyan-200"
                        dir="ltr"
                        title="کپی"
                      >
                        {code.code}
                      </button>
                      <p className="mt-1 text-[10px] text-slate-500">
                        {code.label ?? '—'}
                        {code.audience === 'targeted'
                          ? ` · ${faNumber(code.assignedCount)} گیرنده`
                          : code.isFeatured
                            ? ' · نمایش روی سایت'
                            : ''}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-slate-200">
                      {discountOfferLabel(code)}
                      {code.maxDiscountToman
                        ? ` (سقف ${faNumber(code.maxDiscountToman)})`
                        : ''}
                      {code.minSubtotalToman > 0 ? (
                        <p className="mt-1 text-[10px] text-slate-500">
                          حداقل خرید {faNumber(code.minSubtotalToman)} تومان
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-3 text-slate-300">
                      {discountPlanScopeLabel(code.planIds)}
                      <p className="mt-1 text-[10px] text-slate-500">
                        {BILLING_LABELS[code.billingPeriod]}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-slate-400">
                      <p>از {faDateTime(code.startsAt)}</p>
                      <p className="mt-1 text-[10px]">
                        {code.endsAt ? `تا ${faDateTime(code.endsAt)}` : 'بدون انقضا'}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-slate-300">
                      {faNumber(code.redeemedCount)}
                      {code.maxRedemptions ? ` / ${faNumber(code.maxRedemptions)}` : ''}
                      <p className="mt-1 text-[10px] text-slate-500">
                        هر حساب {faNumber(code.maxRedemptionsPerUser)} بار
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <StatusBadge code={code} />
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => void toggleActive(code.id, !code.active)}
                          className={secondaryButton}
                          disabled={busy !== null}
                        >
                          {code.active ? 'توقف' : 'فعال‌سازی'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void removeCode(code.id, code.code)}
                          className={dangerButton}
                          disabled={busy !== null || code.redeemedCount > 0}
                          title={
                            code.redeemedCount > 0
                              ? 'کد استفاده‌شده برای حفظ سابقه حذف نمی‌شود'
                              : 'حذف'
                          }
                        >
                          حذف
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <h2 className="text-sm font-bold">آخرین استفاده‌ها</h2>
        <div className="overflow-x-auto">
          <table
            className="w-full min-w-[760px] text-right text-xs"
            data-testid="admin-discounts-redemptions-table"
          >
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="px-3 py-3 font-medium">کد</th>
                <th className="px-3 py-3 font-medium">کاربر</th>
                <th className="px-3 py-3 font-medium">پلن</th>
                <th className="px-3 py-3 font-medium">خرید</th>
                <th className="px-3 py-3 font-medium">تخفیف</th>
                <th className="px-3 py-3 font-medium">زمان</th>
              </tr>
            </thead>
            <tbody>
              {data.redemptions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                    هنوز کدی استفاده نشده است.
                  </td>
                </tr>
              ) : (
                data.redemptions.map((redemption) => (
                  <tr
                    key={redemption.id}
                    className="border-b border-slate-800/60 last:border-0"
                  >
                    <td className="px-3 py-3 font-mono text-cyan-300" dir="ltr">
                      {redemption.code}
                    </td>
                    <td className="px-3 py-3 text-slate-200">
                      {redemption.username ?? redemption.profileId.slice(0, 8)}
                    </td>
                    <td className="px-3 py-3 text-slate-300">
                      {PLAN_LABELS[redemption.planId]} ·{' '}
                      {redemption.billingPeriod === 'yearly' ? 'سالانه' : 'ماهانه'}
                    </td>
                    <td className="px-3 py-3 text-slate-300">
                      {faNumber(redemption.subtotalToman)} تومان
                    </td>
                    <td className="px-3 py-3 text-emerald-300">
                      {faNumber(redemption.discountToman)} تومان
                    </td>
                    <td className="px-3 py-3 text-slate-400">
                      {faDateTime(redemption.createdAt)}
                      {redemption.status === 'cancelled' ? ' · لغوشده' : ''}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
