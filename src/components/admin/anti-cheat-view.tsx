'use client'

import { useCallback, useEffect, useState } from 'react'
import type {
  AdminAnalysisRow,
  AdminCheatReportRow,
  AdminFlaggedPlayerRow,
} from '@/lib/admin/data'
import { faDateTime, faNumber, verdictLabel } from '@/components/admin/admin-format'

/**
 * The anti-cheat readings, laid out so a pattern is findable rather than a single game.
 *
 * Three views answer three different questions: the latest analysed games ("what just
 * came through the analyser"), the players with the most flagged plays ("who keeps
 * showing up"), and the player reports ("what the community says"). None of them act on
 * a player — warnings and the baseline belong to the analyser's own rules.
 */

type AntiCheatResponse = {
  analyses: AdminAnalysisRow[]
  reports: AdminCheatReportRow[]
  topFlagged: AdminFlaggedPlayerRow[]
}

const FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'suspicious', label: 'موارد مشکوک (نشان‌شده + قابل توجه)' },
  { value: 'flagged', label: 'فقط نشان‌شده' },
  { value: 'watch', label: 'فقط قابل توجه' },
  { value: 'all', label: 'همه تحلیل‌ها' },
]

const selectClass =
  'rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400'
const buttonClass =
  'rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50'

export function AntiCheatView() {
  const [filter, setFilter] = useState('suspicious')
  const [data, setData] = useState<AntiCheatResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(`/api/admin/anti-cheat?filter=${filter}&limit=100`, {
        cache: 'no-store',
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'خواندن داده‌های ضدتقلب ناموفق بود.')
        return
      }
      setData(payload as AntiCheatResponse)
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setLoading(false)
    }
  }, [filter])

  useEffect(() => {
    void load()
  }, [load])

  const empty =
    !loading &&
    data !== null &&
    data.analyses.length === 0 &&
    data.reports.length === 0 &&
    data.topFlagged.length === 0

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className={selectClass}
          data-testid="admin-anti-cheat-filter"
        >
          {FILTER_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <button type="button" className={buttonClass} onClick={() => void load()}>
          بازخوانی
        </button>
        {error ? <p className="text-xs text-rose-300" role="alert">{error}</p> : null}
      </div>

      {empty ? (
        <p className="rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-6 text-center text-xs text-slate-500">
          چیزی برای نگرانی نیست — نه گزارشی، نه تحلیل مشکوکی.
        </p>
      ) : null}

      {data && data.analyses.length > 0 ? (
        <div className="space-y-2">
          <h2 className="text-sm font-bold">آخرین تحلیل قدرت بازی</h2>
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60">
            <table className="w-full min-w-[760px] text-right text-xs" data-testid="admin-anti-cheat-analyses">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-3 py-3 font-medium">اتاق</th>
                  <th className="px-3 py-3 font-medium">حکم</th>
                  <th className="px-3 py-3 font-medium">حریفان</th>
                  <th className="px-3 py-3 font-medium">الوی بیشینهٔ سفید/سیاه</th>
                  <th className="px-3 py-3 font-medium">میانگین افت</th>
                  <th className="px-3 py-3 font-medium">زمان</th>
                </tr>
              </thead>
              <tbody>
                {data.analyses.map((row) => (
                  <tr key={row.roomId} className="border-b border-slate-800/60 last:border-0">
                    <td className="px-3 py-3 font-mono text-[11px] text-cyan-300" dir="ltr">
                      {row.roomId}
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`rounded-lg px-2 py-1 text-[11px] font-bold ${
                          row.verdict === 'flagged'
                            ? 'bg-rose-500/15 text-rose-300'
                            : row.verdict === 'watch'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {verdictLabel(row.verdict)}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-slate-300" dir="ltr">
                      {row.whiteKey ?? '—'} / {row.blackKey ?? '—'}
                    </td>
                    <td className="px-3 py-3 text-slate-400">
                      {faNumber(row.whiteP50)} / {faNumber(row.blackP50)}
                    </td>
                    <td className="px-3 py-3 text-slate-400">
                      {faNumber(row.whiteMeanCpLoss)} / {faNumber(row.blackMeanCpLoss)}
                    </td>
                    <td className="px-3 py-3 text-slate-400">{faDateTime(row.analyzedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {data && data.topFlagged.length > 0 ? (
        <div className="space-y-2">
          <h2 className="text-sm font-bold">بازیکنانی با بیشترین بازی نشان‌شده</h2>
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60">
            <table className="w-full min-w-[640px] text-right text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-3 py-3 font-medium">بازیکن</th>
                  <th className="px-3 py-3 font-medium">الوی پایه</th>
                  <th className="px-3 py-3 font-medium">پاک / نشان‌شده</th>
                  <th className="px-3 py-3 font-medium">گزارش</th>
                  <th className="px-3 py-3 font-medium">هشدارها</th>
                  <th className="px-3 py-3 font-medium">آخرین هشدار</th>
                </tr>
              </thead>
              <tbody>
                {data.topFlagged.map((row) => (
                  <tr key={row.playerKey} className="border-b border-slate-800/60 last:border-0">
                    <td className="px-3 py-3 font-mono text-[11px]" dir="ltr">
                      {row.playerKey}
                    </td>
                    <td className="px-3 py-3">{faNumber(row.baselineElo)}</td>
                    <td className="px-3 py-3">
                      {faNumber(row.cleanPlays)} /{' '}
                      <span className="font-bold text-rose-300">{faNumber(row.flaggedPlays)}</span>
                    </td>
                    <td className="px-3 py-3">{faNumber(row.reportsReceived)}</td>
                    <td className="px-3 py-3">{faNumber(row.warningsIssued)}</td>
                    <td className="px-3 py-3 text-slate-400">{faDateTime(row.lastWarnedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {data && data.reports.length > 0 ? (
        <div className="space-y-2">
          <h2 className="text-sm font-bold">گزارش‌های بازیکنان</h2>
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60">
            <table className="w-full min-w-[640px] text-right text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="px-3 py-3 font-medium">اتاق</th>
                  <th className="px-3 py-3 font-medium">گزارش‌دهنده</th>
                  <th className="px-3 py-3 font-medium">گزارش‌شده</th>
                  <th className="px-3 py-3 font-medium">دلیل</th>
                  <th className="px-3 py-3 font-medium">زمان</th>
                </tr>
              </thead>
              <tbody>
                {data.reports.map((report) => (
                  <tr key={report.id} className="border-b border-slate-800/60 last:border-0">
                    <td className="px-3 py-3 font-mono text-[11px] text-cyan-300" dir="ltr">
                      {report.roomId}
                    </td>
                    <td className="px-3 py-3 text-slate-400" dir="ltr">
                      {report.reporterKey}
                    </td>
                    <td className="px-3 py-3 text-slate-300" dir="ltr">
                      {report.reportedKey}
                    </td>
                    <td className="px-3 py-3 text-slate-400">{report.reason ?? '—'}</td>
                    <td className="px-3 py-3 text-slate-400">{faDateTime(report.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
  )
}
