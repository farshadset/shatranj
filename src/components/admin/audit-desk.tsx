'use client'

import { useCallback, useEffect, useState } from 'react'
import { ClipboardCopy, Loader2, Play } from 'lucide-react'

/**
 * The audit desk in the anti-cheat section.
 *
 * It shows the day being audited, what the sample is, and what has already been
 * recorded by the server or by the manager's machine. The heavy analysis runs
 * off the site (the script prints the exact command), so the panel's job is to
 * make the selection visible and to offer the deliberate server fallback.
 */

interface AuditDay {
  auditDay: string
  laptop: number
  server: number
}

interface AuditPlan {
  auditDay: string
  rooms: string[]
  reason: string
}

interface AuditResponse {
  days: AuditDay[]
  plan: AuditPlan
}

const cardClass = 'rounded-2xl border border-slate-800 bg-slate-900/60'
const buttonClass =
  'inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50'
const primaryButtonClass =
  'inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50'

export function AuditDesk({ canManage }: { canManage: boolean }) {
  const [data, setData] = useState<AuditResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/admin/audit', { cache: 'no-store' })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'خواندن وضعیت ممیزی ناموفق بود.')
        return
      }
      setData(payload as AuditResponse)
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function copyRooms() {
    if (!data || data.plan.rooms.length === 0) return
    try {
      await navigator.clipboard.writeText(data.plan.rooms.join('\n'))
      setNotice('شناسهٔ اتاق‌ها کپی شد.')
    } catch {
      setError('کپی ممکن نشد؛ از فهرست پایین دستی انتخاب کن.')
    }
  }

  async function queueOnServer() {
    if (!data || data.plan.rooms.length === 0) return
    if (!window.confirm('این بازی‌ها برای تحلیل روی سرور در صف قرار بگیرند؟')) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch('/api/admin/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'queue', rooms: data.plan.rooms }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'صف‌کردن ممیزی ناموفق بود.')
        return
      }
      setNotice(`${(payload as { queued: string[] }).queued.length} بازی در صف تحلیل قرار گرفت.`)
      await load()
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-4" data-testid="admin-audit-desk">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-100">میز ممیزی ضدتقلب</h2>
          <p className="mt-1 max-w-3xl text-xs leading-6 text-slate-500">
            نمونهٔ روزانه ۵٪ (حداقل ۵، حداکثر ۲۰) در عمق ۸. تا ساعت ۲ بامداد وقت ایران
            لپ‌تاپ/سرور مدیر اولویت دارد؛ اگر تا آن ساعت حداقل ۵ بازی ثبت شده باشد، سرور
            چیزی تحلیل نمی‌کند. متن هیچ پیامی در این سابقه نیست: فقط اتاق، روز، منبع،
            اجراکننده و مشخصات موتور.
          </p>
        </div>
        <button type="button" className={buttonClass} onClick={() => void load()}>
          بازخوانی
        </button>
      </div>

      {error ? (
        <p className="text-xs text-rose-300" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? <p className="text-xs text-emerald-300">{notice}</p> : null}

      <div className={`${cardClass} space-y-3 p-4`}>
        {loading && !data ? (
          <p className="text-xs text-slate-500">در حال خواندن…</p>
        ) : data ? (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
              <span>
                روز ممیزی: <strong className="text-slate-200">{data.plan.auditDay}</strong>
              </span>
              <span>{data.plan.reason}</span>
            </div>

            {data.plan.rooms.length > 0 ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={buttonClass} onClick={() => void copyRooms()}>
                    <ClipboardCopy className="h-3.5 w-3.5" />
                    کپی شناسه‌ها
                  </button>
                  {canManage ? (
                    <button
                      type="button"
                      className={primaryButtonClass}
                      disabled={busy}
                      onClick={() => void queueOnServer()}
                    >
                      {busy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      صف تحلیل روی سرور
                    </button>
                  ) : null}
                </div>
                <ul className="grid gap-1 font-mono text-[11px] text-cyan-300 sm:grid-cols-2" dir="ltr">
                  {data.plan.rooms.map((roomId) => (
                    <li key={roomId} className="rounded-lg border border-slate-800 px-2 py-1">
                      {roomId}
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] leading-5 text-slate-500" dir="rtl">
                  برای تحلیل روی ماشین خودت:{' '}
                  <code className="text-slate-300" dir="ltr">
                    npx tsx scripts/audit-games.mts --yes --env .env.local.hosted
                  </code>
                </p>
              </>
            ) : (
              <p className="text-xs text-slate-500">در این لحظه بازی‌ای برای ممیزی انتخاب نمی‌شود.</p>
            )}
          </>
        ) : null}
      </div>

      <div className={`overflow-x-auto ${cardClass}`}>
        <table className="w-full min-w-[520px] text-right text-xs" data-testid="admin-audit-days">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="px-3 py-3 font-medium">روز ممیزی</th>
              <th className="px-3 py-3 font-medium">با ماشین مدیر</th>
              <th className="px-3 py-3 font-medium">با سرور</th>
              <th className="px-3 py-3 font-medium">مجموع</th>
            </tr>
          </thead>
          <tbody>
            {data && data.days.length > 0 ? (
              data.days.map((day) => (
                <tr key={day.auditDay} className="border-b border-slate-800/60 last:border-0">
                  <td className="px-3 py-3 text-slate-300" dir="ltr">
                    {day.auditDay}
                  </td>
                  <td className="px-3 py-3 text-slate-400">{day.laptop.toLocaleString('fa-IR')}</td>
                  <td className="px-3 py-3 text-slate-400">{day.server.toLocaleString('fa-IR')}</td>
                  <td className="px-3 py-3 font-bold text-slate-200">
                    {(day.laptop + day.server).toLocaleString('fa-IR')}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={4} className="px-3 py-6 text-center text-slate-500">
                  {loading ? 'در حال خواندن…' : 'هنوز ممیزی‌ای ثبت نشده است.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}
