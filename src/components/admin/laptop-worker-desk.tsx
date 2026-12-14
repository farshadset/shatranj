'use client'

import { useCallback, useEffect, useState } from 'react'
import { Laptop, Loader2, Wifi, WifiOff } from 'lucide-react'
import { faDateTime } from '@/components/admin/admin-format'

/**
 * The switch that lets the manager's own machine do the audit work.
 *
 * It shows the switch and the last heartbeat, because "enabled" alone is not
 * enough to trust: a worker on a dead or slow connection should be visible as
 * such before somebody assumes the day's sample is being handled.
 */

interface LaptopJobs {
  queued: number
  claimed: number
  doneToday: number
  failedToday: number
}

interface LaptopState {
  enabled: boolean
  runner: string | null
  lastSeenAt: string | null
  latencyMs: number | null
  jitterMs: number | null
  quality: 'good' | 'poor' | 'offline' | null
  online: boolean
  updatedAt: string | null
}

const cardClass = 'rounded-2xl border border-slate-800 bg-slate-900/60 p-4'

const QUALITY_LABELS: Record<string, string> = {
  good: 'اتصال خوب',
  poor: 'اتصال ضعیف',
  offline: 'بدون اتصال',
}

export function LaptopWorkerDesk({ canManage }: { canManage: boolean }) {
  const [state, setState] = useState<LaptopState | null>(null)
  const [jobs, setJobs] = useState<LaptopJobs | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/admin/laptop-worker', { cache: 'no-store' })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'خواندن وضعیت ناموفق بود.')
        return
      }
      const body = payload as { state: LaptopState; jobs: LaptopJobs }
      setState(body.state)
      setJobs(body.jobs)
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function toggle(enabled: boolean) {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/admin/laptop-worker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'ثبت وضعیت ناموفق بود.')
        return
      }
      const body = payload as { state: LaptopState; jobs: LaptopJobs }
      setState(body.state)
      setJobs(body.jobs)
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setBusy(false)
    }
  }

  const qualityTone =
    state?.quality === 'good'
      ? 'text-emerald-300'
      : state?.quality === 'poor'
        ? 'text-amber-300'
        : 'text-slate-400'

  return (
    <section className="space-y-3" data-testid="admin-laptop-worker">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-100">ماشین مدیر (ممیزی ضدتقلب)</h2>
          <p className="mt-1 max-w-3xl text-xs leading-6 text-slate-500">
            وقتی روشن است، نمونهٔ روزانه با لپ‌تاپ/ماشین مدیر تحلیل می‌شود. اسکریپت قبل
            از گرفتن کار، سرعت و پایداری اینترنت را می‌سنجد و اگر اتصال ضعیف یا قطع باشد
            کاری برنمی‌دارد. سرور همیشه حداقل ۵ بازی را انجام می‌دهد.
          </p>
        </div>
        <button
          type="button"
          className="rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
          onClick={() => void load()}
        >
          بازخوانی
        </button>
      </div>

      {error ? (
        <p className="text-xs text-rose-300" role="alert">
          {error}
        </p>
      ) : null}

      <div className={cardClass}>
        {loading && !state ? (
          <p className="text-xs text-slate-500">در حال خواندن…</p>
        ) : state ? (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-200">
              <input
                type="checkbox"
                checked={state.enabled}
                disabled={!canManage || busy}
                onChange={(event) => void toggle(event.target.checked)}
                className="h-4 w-4 accent-cyan-400"
                data-testid="admin-laptop-worker-toggle"
              />
              {state.enabled ? 'روشن' : 'خاموش'}
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            </label>

            <span className="flex items-center gap-1.5 text-xs text-slate-400">
              <Laptop className="h-3.5 w-3.5" />
              {state.runner ?? 'ماشینی وصل نشده'}
            </span>

            <span className={`flex items-center gap-1.5 text-xs ${qualityTone}`}>
              {state.online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              {state.online
                ? `${QUALITY_LABELS[state.quality ?? ''] ?? 'بدون گزارش'} · ${state.latencyMs ?? '—'} میلی‌ثانیه · نوسان ${state.jitterMs ?? '—'}`
                : 'آخرین گزارش قدیمی است یا ماشین روشن نیست'}
            </span>

            <span className="text-[11px] text-slate-500">
              آخرین گزارش: {state.lastSeenAt ? faDateTime(state.lastSeenAt) : '—'}
            </span>
            {jobs ? (
              <span className="text-[11px] text-slate-500">
                صف ستاره (۲۴ ساعت): {jobs.queued} در انتظار · {jobs.claimed} در حال اجرا ·{' '}
                {jobs.doneToday} انجام‌شده · {jobs.failedToday} ناموفق
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}
