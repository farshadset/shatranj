'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

type Kind = 'backup' | 'restore_test'

export function AdminBackupControls() {
  const router = useRouter()
  const [busy, setBusy] = useState<Kind | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function request(kind: Kind) {
    if (busy) return
    setBusy(kind)
    setError(null)
    setMessage(null)
    try {
      const response = await fetch('/api/admin/backups/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'درخواست ثبت نشد.')
        return
      }
      setMessage(
        kind === 'backup'
          ? 'بکاپ در صف قرار گرفت. اسکریپت میزبان در اجرای بعدی (حداکثر ۵ دقیقه) آن را می‌سازد.'
          : 'تست ریستور در صف قرار گرفت. نتیجه در همین جدول دیده می‌شود.',
      )
      router.refresh()
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold">اجرای دستی</h2>
          <p className="mt-1 max-w-xl text-xs leading-6 text-slate-400">
            بکاپ روزانه خودکار است. این دکمه‌ها فقط یک درخواست در دیتابیس ثبت می‌کنند؛
            دستور واقعی روی میزبان اجرا می‌شود، نه داخل کانتینر وب.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => request('backup')}
            disabled={busy !== null}
            data-testid="admin-backup-now"
            className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === 'backup' ? 'در حال ثبت…' : 'بکاپ فوری'}
          </button>
          <button
            type="button"
            onClick={() => request('restore_test')}
            disabled={busy !== null}
            data-testid="admin-restore-test-now"
            className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === 'restore_test' ? 'در حال ثبت…' : 'تست ریستور'}
          </button>
        </div>
      </div>
      {message ? (
        <p className="mt-3 text-xs text-emerald-300" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="mt-3 text-xs text-rose-300" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}
