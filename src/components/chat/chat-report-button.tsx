'use client'

import { useState } from 'react'

/**
 * The report control under somebody else's chat message.
 *
 * It expands in place rather than opening a modal: a chat list is narrow and
 * scrollable, and a dialog over the board would hide the message being reported.
 * The reasons are the server's fixed set; the server re-validates all of it.
 */

const REASONS = [
  { id: 'abuse', label: 'توهین یا آزار' },
  { id: 'sexual', label: 'محتوای جنسی' },
  { id: 'spam', label: 'تبلیغ یا کلاهبرداری' },
  { id: 'illegal', label: 'محتوای غیرقانونی' },
  { id: 'other', label: 'دیگر' },
] as const

type ReasonId = (typeof REASONS)[number]['id']
type State = 'idle' | 'sending' | 'done' | 'error'

export function ChatReportButton({
  scope,
  roomId,
  messageId,
  reportedUsername,
  excerpt,
}: {
  scope: 'game' | 'classroom'
  roomId: string
  messageId: string
  reportedUsername?: string
  excerpt: string
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState<ReasonId>('abuse')
  const [state, setState] = useState<State>('idle')
  const [error, setError] = useState('')

  if (state === 'done') {
    return <p className="mt-1 text-[10px] text-[#9fd6a8]">گزارش ثبت شد؛ بررسی می‌شود.</p>
  }

  const submit = async () => {
    setState('sending')
    setError('')
    try {
      const response = await fetch('/api/chat/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          roomId,
          messageId,
          reportedUsername,
          reason,
          excerpt,
        }),
      })
      if (response.ok) {
        setState('done')
        setOpen(false)
        return
      }
      setState('error')
      setError(
        response.status === 401
          ? 'برای گزارش باید وارد حساب شوی.'
          : response.status === 429
            ? 'تعداد گزارش‌ها زیاد است؛ بعداً تلاش کن.'
            : 'ثبت گزارش انجام نشد.'
      )
    } catch {
      setState('error')
      setError('ارتباط با سرور برقرار نشد.')
    }
  }

  return (
    <div className="mt-1">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="text-[10px] text-[#7e766f] underline underline-offset-2 transition hover:text-[#b9b5ae]"
        aria-expanded={open}
      >
        گزارش
      </button>

      {open ? (
        <div className="mt-1.5 rounded-[4px] border border-[#4a4744] bg-[#262320] p-2">
          <p className="mb-1 text-[10px] leading-4 text-[#9f9a92]">
            پیام توهین‌آمیز، جنسی، تبلیغاتی یا غیرقانونی را گزارش کن؛ گزارش‌ها
            بررسی می‌شوند.
          </p>
          <label className="block text-[10px] text-[#b9b5ae]">
            دلیل گزارش
            <select
              value={reason}
              onChange={(event) => setReason(event.target.value as ReasonId)}
              className="mt-1 w-full rounded-[3px] border border-[#4a4744] bg-[#1e1e1e] px-1.5 py-1 text-[10px] text-[#f0f0f0] outline-none"
            >
              {REASONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <div className="mt-1.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void submit()}
              disabled={state === 'sending'}
              className="rounded-[3px] bg-[#2F6A66] px-2 py-1 text-[10px] font-semibold text-[#E8E2D4] transition hover:bg-[#3A7D78] disabled:opacity-50"
            >
              {state === 'sending' ? 'در حال ارسال…' : 'ارسال گزارش'}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-[3px] px-2 py-1 text-[10px] text-[#9f9a92] transition hover:text-[#f0f0f0]"
            >
              انصراف
            </button>
          </div>
          {state === 'error' && error ? (
            <p className="mt-1 text-[10px] text-[#f0b4b4]">{error}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
