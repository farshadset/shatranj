'use client'

import { useCallback, useEffect, useState } from 'react'
import type { AdminUnmatchedRow } from '@/lib/admin/data'
import { faDateTime } from '@/components/admin/admin-format'

/**
 * The unanswered quick matches, newest first.
 *
 * Two shapes sit in one table and read as one: a request maintenance has folded (status
 * and close time both known) and one whose expiry has passed but nothing has closed it
 * yet — those say "در انتظار بسته شدن". Refresh needs a click, like the rest of the
 * panel; the data is a record, not a live presence.
 */

type UnmatchedResponse = {
  requests: AdminUnmatchedRow[]
}

const buttonClass =
  'rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50'

export function UnmatchedManager() {
  const [data, setData] = useState<UnmatchedResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/admin/unmatched', { cache: 'no-store' })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'خواندن درخواست‌ها ناموفق بود.')
        return
      }
      setData(payload as UnmatchedResponse)
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={buttonClass} onClick={() => void load()} disabled={loading}>
          بازخوانی
        </button>
        {data ? (
          <span className="text-xs text-slate-400">
            {data.requests.length.toLocaleString('fa-IR')} درخواست
          </span>
        ) : null}
      </div>

      {error ? (
        <p className="text-xs text-rose-300" role="alert">
          {error}
        </p>
      ) : null}

      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60">
        <table className="w-full min-w-[680px] text-right text-xs" data-testid="admin-unmatched-table">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="px-3 py-3 font-medium">بازیکن</th>
              <th className="px-3 py-3 font-medium">زمان‌بندی</th>
              <th className="px-3 py-3 font-medium">وضعیت</th>
              <th className="px-3 py-3 font-medium">درخواست از</th>
              <th className="px-3 py-3 font-medium">بسته‌شده در</th>
              <th className="px-3 py-3 font-medium">اتاق</th>
            </tr>
          </thead>
          <tbody>
            {loading && !data ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                  در حال خواندن…
                </td>
              </tr>
            ) : data && data.requests.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                  هیچ درخواست بازی سریعی بی‌پاسخ نمانده است.
                </td>
              </tr>
            ) : (
              data?.requests.map((request, index) => (
                <tr
                  key={`${request.roomId}-${index}`}
                  className="border-b border-slate-800/60 last:border-0"
                  data-testid="admin-unmatched-row"
                >
                  <td className="px-3 py-3 font-bold text-slate-100" dir="ltr">
                    {request.playerName || '—'}
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] text-slate-300" dir="ltr">
                    {request.timeControl}
                  </td>
                  <td className="px-3 py-3">
                    {request.stillWaiting ? (
                      <span className="text-amber-300">در انتظار بسته شدن</span>
                    ) : (
                      <span className="text-slate-400">بی‌پاسخ بسته شد</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-slate-400">{faDateTime(request.requestedAt)}</td>
                  <td className="px-3 py-3 text-slate-400">
                    {request.closedAt ? faDateTime(request.closedAt) : '—'}
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] text-cyan-300" dir="ltr">
                    {request.roomId}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}
