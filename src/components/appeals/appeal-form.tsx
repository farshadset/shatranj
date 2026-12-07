'use client'

import { useCallback, useEffect, useState } from 'react'

interface AppealRow {
  id: number
  status: 'open' | 'approved' | 'rejected'
  message: string
  createdAt: string
  decisionReason: string | null
}

interface AppealState {
  username: string
  ban: { id: number; until: string; reason: string } | null
  appeals: AppealRow[]
}

const STATUS_LABELS: Record<string, string> = {
  open: 'در انتظار بررسی',
  approved: 'پذیرفته شد',
  rejected: 'رد شد',
}

function faDate(value: string): string {
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' })
    : value
}

export function AppealForm() {
  const [state, setState] = useState<AppealState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [contact, setContact] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/appeals', { cache: 'no-store' })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'خواندن وضعیت اعتراض ممکن نشد.')
        return
      }
      setState(payload as AppealState)
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const submit = useCallback(async () => {
    setSubmitting(true)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch('/api/appeals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, contact }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'ثبت اعتراض ممکن نشد.')
        return
      }
      setMessage('')
      setContact('')
      setNotice('اعتراض شما ثبت شد و در صف بررسی قرار گرفت.')
      await load()
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setSubmitting(false)
    }
  }, [contact, load, message])

  const openAppeal = state?.appeals.find((appeal) => appeal.status === 'open')

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <section className="rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-5">
        <h1 className="text-lg font-black text-[#f0f0f0]">اعتراض به منع بازی</h1>
        <p className="mt-2 text-xs leading-6 text-[#a39d94]">
          اگر حساب شما از بازی آنلاین منع شده است، اینجا توضیح بدهید. یک انسان آن را
          می‌خواند؛ این فرم خودکار منع را برنمی‌دارد.
        </p>
      </section>

      {loading ? <p className="text-xs text-[#a39d94]">در حال خواندن…</p> : null}

      {state?.ban ? (
        <section className="rounded-[4px] border border-[#7a623b] bg-[#3a3020] p-4 text-xs leading-6 text-[#f0dca8]">
          <p className="font-bold">منع فعال تا {faDate(state.ban.until)}</p>
          {state.ban.reason ? <p className="mt-1">دلیل ثبت‌شده: {state.ban.reason}</p> : null}
        </section>
      ) : null}

      {state && !state.ban ? (
        <section className="rounded-[4px] border border-[#3f3b38] bg-[#262626] p-4 text-xs text-[#b9b5ae]">
          برای حساب {state.username} منع فعالی وجود ندارد.
        </section>
      ) : null}

      {state?.ban ? (
        <section className="rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-5">
          <label className="block text-xs font-bold text-[#f0f0f0]" htmlFor="appeal-message">
            توضیح شما
          </label>
          <textarea
            id="appeal-message"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            rows={5}
            maxLength={2000}
            placeholder="چه اتفاقی افتاد؟ اگر بازی یا زمان خاصی را به یاد دارید بنویسید."
            className="mt-2 w-full resize-y rounded-[4px] border border-[#3f3b38] bg-[#262626] px-3 py-2 text-xs leading-6 text-[#f0f0f0] outline-none placeholder:text-[#7f7a73] focus:border-[#2F6A66]"
          />
          <label className="mt-3 block text-xs font-bold text-[#f0f0f0]" htmlFor="appeal-contact">
            راه ارتباطی (اختیاری)
          </label>
          <input
            id="appeal-contact"
            value={contact}
            onChange={(event) => setContact(event.target.value)}
            maxLength={200}
            placeholder="ایمیل یا شماره تماس"
            className="mt-2 w-full rounded-[4px] border border-[#3f3b38] bg-[#262626] px-3 py-2 text-xs text-[#f0f0f0] outline-none placeholder:text-[#7f7a73] focus:border-[#2F6A66]"
          />
          <button
            type="button"
            disabled={submitting || message.trim().length < 20 || Boolean(openAppeal)}
            onClick={() => void submit()}
            className="mt-4 rounded-[4px] bg-[#2F6A66] px-4 py-2 text-xs font-bold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? 'در حال ثبت…' : openAppeal ? 'اعتراض باز دارید' : 'ثبت اعتراض'}
          </button>
        </section>
      ) : null}

      {error ? (
        <p className="rounded-[4px] border border-[#7a3b3b] bg-[#3a2020] px-4 py-3 text-xs text-[#f0b4b4]">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="rounded-[4px] border border-[#2F6A66] bg-[#1d302e] px-4 py-3 text-xs text-[#b8ddd8]">
          {notice}
        </p>
      ) : null}

      {state && state.appeals.length > 0 ? (
        <section className="rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e]">
          <h2 className="border-b border-[#3f3b38] px-4 py-3 text-xs font-bold text-[#f0f0f0]">
            اعتراض‌های قبلی
          </h2>
          <ul className="divide-y divide-[#3f3b38]">
            {state.appeals.map((appeal) => (
              <li key={appeal.id} className="px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#d8d4cd]">
                    {STATUS_LABELS[appeal.status] ?? appeal.status}
                  </span>
                  <span className="text-[11px] text-[#8f8a83]">{faDate(appeal.createdAt)}</span>
                </div>
                <p className="mt-1 line-clamp-3 leading-6 text-[#a39d94]">{appeal.message}</p>
                {appeal.decisionReason ? (
                  <p className="mt-1 leading-6 text-[#c8c4bd]">
                    پاسخ بررسی: {appeal.decisionReason}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
