'use client'

import { useEffect } from 'react'
import { createPortal } from 'react-dom'

export function ClassroomConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  busy = false,
  danger = false,
  onCancel,
  onConfirm,
}: {
  open: boolean
  title: string
  message: string
  confirmLabel: string
  busy?: boolean
  danger?: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy, onCancel])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="classroom-confirm-title"
      dir="rtl"
      onClick={() => {
        if (!busy) onCancel()
      }}
    >
      <div
        className="w-full max-w-sm rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-5 text-right shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="classroom-confirm-title" className="text-base font-bold text-[#f0f0f0]">
          {title}
        </h2>
        <p className="mt-2 text-xs leading-6 text-[#b9b5ae]">{message}</p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-[4px] border border-[#3f3b38] bg-[#2F2C29] px-4 py-2.5 text-sm font-bold text-[#c8c4bd] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-50"
          >
            انصراف
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={[
              'rounded-[4px] px-4 py-2.5 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
              danger
                ? 'bg-[#7a3b3b] text-[#f6e7e7] hover:bg-[#8f4444]'
                : 'bg-[#2F6A66] text-[#E8E2D4] hover:bg-[#3A7D78]',
            ].join(' ')}
          >
            {busy ? 'در حال انجام…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
