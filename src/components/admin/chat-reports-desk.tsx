'use client'

import { useCallback, useEffect, useState } from 'react'
import { faDateTime, faNumber } from '@/components/admin/admin-format'

/**
 * The moderation desk under the chat log: what players reported and what the
 * content filter refused.
 *
 * The refused text is never shown because it is never stored: a row says who,
 * which category, where and when. A report does show the excerpt the reporter
 * sent, and the live message when it still exists, because deciding about it is
 * the whole point of the page.
 *
 * A ban is a second, deliberate step with a written reason. The button resolves
 * the reported display name to an account; a seat that never signed in has no
 * account to ban, and the answer says so rather than banning somebody else.
 */

const cardClass = 'rounded-2xl border border-slate-800 bg-slate-900/60'
const inputClass =
  'rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none placeholder:text-slate-500 focus:border-cyan-400'
const buttonClass =
  'rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50'
const primaryButtonClass =
  'rounded-xl bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50'

const STATUS_LABELS: Record<string, string> = {
  open: 'باز',
  reviewed: 'بررسی‌شده',
  actioned: 'اقدام‌شده',
  dismissed: 'ردشده',
}

const REASON_LABELS: Record<string, string> = {
  abuse: 'توهین یا آزار',
  sexual: 'محتوای جنسی',
  spam: 'تبلیغ یا کلاهبرداری',
  illegal: 'محتوای غیرقانونی',
  other: 'دیگر',
}

const CATEGORY_LABELS: Record<string, string> = {
  sexual: 'جنسی',
  abuse: 'توهین',
  forbidden: 'ممنوعه',
}

const SCOPE_LABELS: Record<string, string> = {
  chat: 'چت',
  username: 'نام کاربری',
  'player-name': 'نام بازیکن',
  club: 'باشگاه',
  'club-hub': 'کلاب',
  classroom: 'کلاس',
  'classroom-name': 'نام کلاس',
}

interface ReportRow {
  id: string
  scope: string
  roomId: string
  messageId: string
  reporterUsername: string
  reportedUsername: string | null
  reason: string
  excerpt: string | null
  note: string | null
  status: string
  createdAt: string
  reviewedBy: string | null
  reviewedAt: string | null
  currentMessage: string | null
}

interface EventRow {
  id: number
  scope: string
  category: string
  actorKey: string | null
  actorName: string | null
  roomId: string | null
  createdAt: string
}

interface ActorRow {
  actorKey: string
  actorName: string
  total: number
  sexual: number
  abuse: number
  forbidden: number
  scopes: string[]
  lastAt: string
}

export function ChatReportsDesk() {
  const [status, setStatus] = useState('open')
  const [reports, setReports] = useState<ReportRow[]>([])
  const [events, setEvents] = useState<EventRow[]>([])
  const [actors, setActors] = useState<ActorRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [banFor, setBanFor] = useState<string | null>(null)
  const [banMonths, setBanMonths] = useState('6')
  const [banReason, setBanReason] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      if (status) params.set('status', status)
      const response = await fetch(`/api/admin/chat-reports?${params}`, { cache: 'no-store' })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'خواندن گزارش‌ها ناموفق بود.')
        return
      }
      setReports((payload as { reports: ReportRow[] }).reports)
      setEvents((payload as { events: EventRow[] }).events)
      setActors((payload as { actors: ActorRow[] }).actors)
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setLoading(false)
    }
  }, [status])

  useEffect(() => {
    void load()
  }, [load])

  async function post(body: Record<string, unknown>): Promise<boolean> {
    const response = await fetch('/api/admin/chat-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      setError(payload?.error?.message ?? 'ثبت تغییر ناموفق بود.')
      return false
    }
    return true
  }

  async function setReportStatus(id: string, next: string) {
    setBusyId(id)
    setError(null)
    setNotice(null)
    try {
      if (await post({ action: 'report-status', id, status: next })) {
        setNotice('وضعیت گزارش ثبت شد.')
        await load()
      }
    } finally {
      setBusyId(null)
    }
  }

  async function banReported(report: ReportRow) {
    if (!report.reportedUsername) {
      setError('گزارش نام بازیکن گزارش‌شده را ندارد.')
      return
    }
    const months = Number(banMonths)
    if (!banReason.trim()) {
      setError('دلیل منع را بنویسید.')
      return
    }
    setBusyId(report.id)
    setError(null)
    setNotice(null)
    try {
      const ok = await post({
        action: 'ban',
        username: report.reportedUsername,
        months: Number.isFinite(months) && months > 0 ? months : 6,
        reason: banReason.trim(),
      })
      if (ok) {
        setNotice('کاربر مسدود شد.')
        setBanFor(null)
        setBanReason('')
        await post({ action: 'report-status', id: report.id, status: 'actioned' })
        await load()
      }
    } finally {
      setBusyId(null)
    }
  }

  async function deleteMessage(report: ReportRow) {
    if (!window.confirm('این پیام برای همیشه حذف شود؟')) return
    setBusyId(report.id)
    setError(null)
    try {
      const response = await fetch(`/api/admin/chat?id=${encodeURIComponent(report.messageId)}`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => null)
        setError(payload?.error?.message ?? 'حذف پیام ناموفق بود.')
        return
      }
      setNotice('پیام حذف شد.')
      await load()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="space-y-6" data-testid="admin-chat-reports">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-100">گزارش‌های کاربران</h2>
          <p className="mt-1 text-xs text-slate-500">
            گزارش‌ها متن گزارش‌شده را نگه می‌دارند تا پیام حتی بعد از حذف قابل بررسی باشد. متن
            تلاش‌های مسدودشده ذخیره نمی‌شود؛ فقط فرستنده، دسته، اتاق و زمان.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className={inputClass}
            data-testid="admin-reports-status-filter"
          >
            <option value="">همه وضعیت‌ها</option>
            <option value="open">باز</option>
            <option value="reviewed">بررسی‌شده</option>
            <option value="actioned">اقدام‌شده</option>
            <option value="dismissed">ردشده</option>
          </select>
          <button type="button" className={buttonClass} onClick={() => void load()}>
            بازخوانی
          </button>
        </div>
      </div>

      {error ? (
        <p className="text-xs text-rose-300" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? <p className="text-xs text-emerald-300">{notice}</p> : null}

      <div className={`overflow-x-auto ${cardClass}`}>
        <table className="w-full min-w-[900px] text-right text-xs" data-testid="admin-reports-table">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="px-3 py-3 font-medium">زمان</th>
              <th className="px-3 py-3 font-medium">اتاق</th>
              <th className="px-3 py-3 font-medium">گزارش‌دهنده → گزارش‌شده</th>
              <th className="px-3 py-3 font-medium">دلیل</th>
              <th className="px-3 py-3 font-medium">متن</th>
              <th className="px-3 py-3 font-medium">وضعیت</th>
              <th className="px-3 py-3 font-medium">اقدام</th>
            </tr>
          </thead>
          <tbody>
            {loading && reports.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                  در حال خواندن…
                </td>
              </tr>
            ) : reports.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                  گزارشی یافت نشد.
                </td>
              </tr>
            ) : (
              reports.map((report) => (
                <tr key={report.id} className="border-b border-slate-800/60 align-top last:border-0">
                  <td className="whitespace-nowrap px-3 py-3 text-slate-400">
                    {faDateTime(report.createdAt)}
                  </td>
                  <td className="px-3 py-3">
                    <span className="font-mono text-[11px] text-cyan-300" dir="ltr">
                      {report.roomId}
                    </span>
                    <p className="mt-1 text-[10px] text-slate-500">
                      {report.scope === 'classroom' ? 'کلاس' : 'بازی'}
                    </p>
                  </td>
                  <td className="px-3 py-3">
                    <span className="font-bold" dir="ltr">
                      {report.reporterUsername || '—'}
                    </span>
                    <span className="mx-1 text-slate-500">→</span>
                    <span className="font-bold text-rose-200" dir="ltr">
                      {report.reportedUsername || '—'}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-slate-300">
                    {REASON_LABELS[report.reason] ?? report.reason}
                  </td>
                  <td className="max-w-[280px] px-3 py-3">
                    <p className="text-slate-200">{report.currentMessage ?? report.excerpt ?? '—'}</p>
                    {report.currentMessage && report.excerpt && report.currentMessage !== report.excerpt ? (
                      <p className="mt-1 text-[11px] text-slate-500">گزارش: {report.excerpt}</p>
                    ) : null}
                    {report.note ? (
                      <p className="mt-1 text-[11px] text-slate-500">یادداشت: {report.note}</p>
                    ) : null}
                  </td>
                  <td className="px-3 py-3">
                    <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                      {STATUS_LABELS[report.status] ?? report.status}
                    </span>
                    {report.reviewedBy ? (
                      <p className="mt-1 text-[10px] text-slate-500">
                        {report.reviewedBy}
                        {report.reviewedAt ? ` · ${faDateTime(report.reviewedAt)}` : ''}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busyId !== null || report.status === 'reviewed'}
                        onClick={() => void setReportStatus(report.id, 'reviewed')}
                      >
                        بررسی شد
                      </button>
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busyId !== null || report.status === 'dismissed'}
                        onClick={() => void setReportStatus(report.id, 'dismissed')}
                      >
                        رد
                      </button>
                      <button
                        type="button"
                        className="rounded-xl border border-rose-700/70 px-3 py-2 text-xs font-bold text-rose-300 transition hover:border-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={busyId !== null}
                        onClick={() => {
                          setBanFor(banFor === report.id ? null : report.id)
                          setBanReason('')
                          setBanMonths('6')
                        }}
                      >
                        مسدودسازی
                      </button>
                      {report.currentMessage ? (
                        <button
                          type="button"
                          className={buttonClass}
                          disabled={busyId !== null}
                          onClick={() => void deleteMessage(report)}
                        >
                          حذف پیام
                        </button>
                      ) : null}
                    </div>
                    {banFor === report.id ? (
                      <div className="mt-2 space-y-1.5 rounded-xl border border-rose-900/50 p-2">
                        <div className="flex gap-1.5">
                          <input
                            value={banMonths}
                            onChange={(event) => setBanMonths(event.target.value)}
                            inputMode="numeric"
                            placeholder="ماه"
                            className={`${inputClass} w-20`}
                            dir="ltr"
                          />
                          <input
                            value={banReason}
                            onChange={(event) => setBanReason(event.target.value)}
                            placeholder="دلیل منع (الزامی)"
                            className={`${inputClass} flex-1`}
                          />
                        </div>
                        <button
                          type="button"
                          className="rounded-xl bg-rose-500 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
                          disabled={busyId !== null}
                          onClick={() => void banReported(report)}
                        >
                          ثبت منع
                        </button>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div>
        <h2 className="text-sm font-bold text-slate-100">تلاش‌های مسدودشده (۳۰ روز)</h2>
        <p className="mt-1 text-xs text-slate-500">
          متن ردشده ذخیره نمی‌شود. این جدول فقط می‌گوید کدام حساب یا نشیمنگاه چند بار و در چه دسته‌ای
          رد شده تا تکرار دیده شود.
        </p>
      </div>
      <div className={`overflow-x-auto ${cardClass}`}>
        <table className="w-full min-w-[720px] text-right text-xs" data-testid="admin-moderation-table">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="px-3 py-3 font-medium">کاربر</th>
              <th className="px-3 py-3 font-medium">شناسه</th>
              <th className="px-3 py-3 font-medium">تعداد</th>
              <th className="px-3 py-3 font-medium">جنسی</th>
              <th className="px-3 py-3 font-medium">توهین</th>
              <th className="px-3 py-3 font-medium">ممنوعه</th>
              <th className="px-3 py-3 font-medium">حوزه‌ها</th>
              <th className="px-3 py-3 font-medium">آخرین</th>
            </tr>
          </thead>
          <tbody>
            {actors.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                  {loading ? 'در حال خواندن…' : 'موردی ثبت نشده است.'}
                </td>
              </tr>
            ) : (
              actors.map((actor) => (
                <tr key={actor.actorKey} className="border-b border-slate-800/60 last:border-0">
                  <td className="px-3 py-3 font-bold text-slate-200">{actor.actorName}</td>
                  <td className="px-3 py-3 font-mono text-[11px] text-cyan-300" dir="ltr">
                    {actor.actorKey}
                  </td>
                  <td className="px-3 py-3 font-bold text-slate-100">{faNumber(actor.total)}</td>
                  <td className="px-3 py-3 text-slate-400">{faNumber(actor.sexual)}</td>
                  <td className="px-3 py-3 text-slate-400">{faNumber(actor.abuse)}</td>
                  <td className="px-3 py-3 text-slate-400">{faNumber(actor.forbidden)}</td>
                  <td className="px-3 py-3 text-slate-400">
                    {actor.scopes.map((scope) => SCOPE_LABELS[scope] ?? scope).join('، ')}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-slate-400">
                    {faDateTime(actor.lastAt)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {events.length > 0 ? (
        <details className="text-xs text-slate-400">
          <summary className="cursor-pointer font-bold text-slate-300">
            آخرین رخدادها ({faNumber(events.length)})
          </summary>
          <ul className="mt-2 space-y-1">
            {events.map((event) => (
              <li key={event.id} className="flex flex-wrap gap-2 border-b border-slate-800/60 py-1">
                <span className="text-slate-500">{faDateTime(event.createdAt)}</span>
                <span className="font-bold text-slate-200">
                  {event.actorName ?? event.actorKey ?? 'ناشناس'}
                </span>
                <span className="text-rose-300">
                  {CATEGORY_LABELS[event.category] ?? event.category}
                </span>
                <span>{SCOPE_LABELS[event.scope] ?? event.scope}</span>
                {event.roomId ? (
                  <span className="font-mono text-[11px] text-cyan-300" dir="ltr">
                    {event.roomId}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}
