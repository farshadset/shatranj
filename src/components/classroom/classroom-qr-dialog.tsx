'use client'

import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import QRCode from 'react-qr-code'
import { X } from 'lucide-react'

export function ClassroomQrDialog({
  open,
  onClose,
  url,
  title,
}: {
  open: boolean
  onClose: () => void
  url: string
  title: string
}) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="classroom-qr-title"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-5 text-right shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="classroom-qr-title" className="text-base font-bold text-[#f0f0f0]">
              ورود به کلاس آفلاین
            </h2>
            <p className="mt-0.5 truncate text-xs text-[#9f9a92]">{title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            title="بستن"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-[4px] text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex justify-center">
          <div className="rounded-[4px] bg-white p-3">
            <QRCode value={url} size={220} bgColor="#ffffff" fgColor="#1e1e1e" />
          </div>
        </div>

        <p className="mt-3 text-center text-[11px] leading-6 text-[#b9b5ae]">
          دانش‌آموزان با دوربین، این QR را اسکن می‌کنند. اگر به همان وای‌فای مربی وصل
          هستند، می‌توانند در تب «آفلاین» روی «پیوستن به کلاس» بزنند.
        </p>

        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded-[4px] bg-[#2F6A66] px-4 py-2.5 text-sm font-bold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78]"
        >
          فهمیدم
        </button>
      </div>
    </div>,
    document.body,
  )
}
