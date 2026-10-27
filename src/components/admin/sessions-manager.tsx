'use client'

import { useCallback, useEffect, useState } from 'react'
import type { AdminSessionRow } from '@/lib/admin/data'
import { faDateTime } from '@/components/admin/admin-format'

/**
 * The presence window: sessions seen in the last while, newest first.
 *
 * One visitor keeps one row per room they opened, so a name can repeat — that is the
 * site's own record and reading it as "one row = one person" would understate how many
 * tables someone lingered at. Refresh needs a click, not a timer: the panel is not a
 * live dashboard and polling the database from an idle tab invites exactly the load the
 * hosted project cannot spare.
 */

type SessionsResponse = {
  sessions: AdminSessionRow[]
  minutes: number
}

const WINDOW_OPTIONS = [5, 30, 60, 1440]

const selectClass =
  'rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400'
const buttonClass =
  'rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50'

const WINDOW_LABEL: Record<number, string> = {
  5: '۵ دقیقه اخیر',
  30: '۳۰ دقیقه اخیر',
  60: 'یک ساعت اخیر',
  1440: 'یک روز اخیر',
}

const COURSE_LABEL: Record<string, string> = {
  white: 'سفید',
  black: 'سیاه',
}

const VALID_WINDOWS = WINDOW_OPTIONS.map((option) => option)

export function SessionsManager({ initialMinutes }: { initialMinutes?: string }) {
  const [minutes, setMinutes] = useState(
    initialMinutes && VALID_WINDOWS.includes(Number(initialMinutes))
      ? Number(initialMinutes)
      : 60,
  )
  const [data, setData] = useState<SessionsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(`/api/admin/sessions?minutes=${minutes}&limit=300`, {
        cache: 'no-store',
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'خواندن نشست‌ها ناموفق بود.')
        return
      }
      setData(payload as SessionsResponse)
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setLoading(false)
    }
  }, [minutes])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={minutes}
          onChange={(event) => setMinutes(Number(event.target.value))}
          className={selectClass}
          data-testid="admin-sessions-window"
        >
          {WINDOW_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {WINDOW_LABEL[option] ?? option}
            </option>
          ))}
        </select>
        <button type="button" className={buttonClass} onClick={() => void load()}>
          بازخوانی
        </button>
        {data ? (
          <span className="text-xs text-slate-400">
            {data.sessions.length.toLocaleString('fa-IR')} نشست
          </span>
        ) : null}
      </div>

      {error ? <p className="text-xs text-rose-300" role="alert">{error}</p> : null}

      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60">
        <table className="w-full min-w-[680px] text-right text-xs" data-testid="admin-sessions-table">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="px-3 py-3 font-medium">بازیکن</th>
              <th className="px-3 py-3 font-medium">جهت</th>
              <th className="px-3 py-3 font-medium">اتاق</th>
              <th className="px-3 py-3 font-medium">client_id</th>
              <th className="px-3 py-3 font-medium">آخرین حضور</th>
              <th className="px-3 py-3 font-medium">نشسته از</th>
            </tr>
          </thead>
          <tbody>
            {loading && !data ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                  در حال خواندن…
                </td>
              </tr>
            ) : data && data.sessions.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                  در این بازه، کسی نشستی نگه نداشته.
                </td>
              </tr>
            ) : (
              data?.sessions.map((session, index) => (
                <tr
                  key={`${session.roomId}-${session.playerId}-${index}`}
                  className="border-b border-slate-800/60 last:border-0"
                >
                  <td className="px-3 py-3 font-bold text-slate-100" dir="ltr">
                    {session.playerName || '—'}
                  </td>
                  <td className="px-3 py-3 text-slate-400">
                    {session.color ? COURSE_LABEL[session.color] ?? session.color : '—'}
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] text-cyan-300" dir="ltr">
                    {session.roomId}
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] text-slate-500" dir="ltr">
                    {session.clientId || '—'}
                  </td>
                  <td className="px-3 py-3 text-slate-400">{faDateTime(session.lastSeenAt)}</td>
                  <td className="px-3 py-3 text-slate-400">{faDateTime(session.createdAt)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}
