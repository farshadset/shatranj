'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, DoorClosed, LogOut, X } from 'lucide-react'

export function ClassroomLeaveDialog({
  open,
  isHost,
  busy,
  error,
  onClose,
  onLeave,
  onCloseClass,
}: {
  open: boolean
  isHost: boolean
  busy: boolean
  error: string | null
  onClose: () => void
  onLeave: () => void
  onCloseClass: () => void
}) {
  const [confirmingClose, setConfirmingClose] = useState(false)
  const [confirmingLeave, setConfirmingLeave] = useState(false)

  useEffect(() => {
    if (open) {
      setConfirmingClose(false)
      setConfirmingLeave(false)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy, onClose])

  if (!open || typeof document === 'undefined') return null

  const closeDialog = () => {
    if (!busy) onClose()
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="classroom-leave-title"
      dir="rtl"
      onClick={closeDialog}
    >
      <div
        className="w-full max-w-md rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-5 text-right shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="classroom-leave-title" className="text-base font-bold text-[#f0f0f0]">
              {confirmingClose ? 'بستن کلاس' : 'خروج از کلاس'}
            </h2>
            <p className="mt-1 text-xs leading-6 text-[#9f9a92]">
              {confirmingClose
                ? isHost
                  ? 'آیا از بستن کلاس مطمئنی؟'
                  : 'آیا از خروج از کلاس مطمئنی؟'
                : confirmingLeave && isHost
                  ? 'آیا از ترک کلاس مطمئنی؟'
                  : isHost
                    ? 'می‌خواهید فقط از کلاس خارج شوید یا کلاس را برای همه ببندید؟'
                    : 'آیا از خروج از کلاس مطمئنی؟'}
            </p>
          </div>
          <button
            type="button"
            onClick={closeDialog}
            disabled={busy}
            aria-label="بستن"
            title="بستن"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-[4px] text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {confirmingClose && isHost ? (
          <p className="mt-3 rounded-[4px] border border-[#7a3b3b] bg-[#3a2020] px-3 py-2 text-xs leading-6 text-[#f0b4b4]">
            با بستن کلاس، ارتباط همهٔ دانش‌آموزان قطع می‌شود و تخته و گفتگوهای کلاس از بین
            می‌روند. این کار قابل بازگشت نیست.
          </p>
        ) : null}

        {confirmingLeave && isHost ? (
          <p className="mt-3 rounded-[4px] border border-[#7a623b] bg-[#3a3020] px-3 py-2 text-xs leading-6 text-[#f0dca8]">
            اگر خارج شوید، کلاس حدود ۳۰ دقیقه بدون مربی باز می‌ماند و بعد از آن
            برای همه بسته و حذف می‌شود. تا پیش از بسته‌شدن، با همان لینک می‌توانید برگردید.
          </p>
        ) : null}

        {!confirmingClose && !isHost ? (
          <p className="mt-3 rounded-[4px] border border-[#3f3b38] bg-[#2F2C29] px-3 py-2 text-xs leading-6 text-[#b9b5ae]">
            با خروج، جایگاه شما در فهرست اعضا آزاد می‌شود و برای بازگشت باید دوباره وارد کلاس
            شوید.
          </p>
        ) : null}

        {error ? (
          <p className="mt-3 rounded-[4px] border border-[#7a3b3b] bg-[#3a2020] px-3 py-2 text-xs leading-6 text-[#f0b4b4]">
            {error}
          </p>
        ) : null}

        {isHost && !confirmingClose && !confirmingLeave ? (
          <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setConfirmingLeave(true)}
              disabled={busy}
              className="flex flex-col items-start gap-1 rounded-[4px] border border-[#3f3b38] bg-[#2F2C29] px-3 py-3 text-right transition-colors hover:border-[#5a554f] hover:bg-[#403d39] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="flex items-center gap-1.5 text-sm font-bold text-[#f0f0f0]">
                <LogOut className="h-4 w-4 text-[#b9b5ae]" />
                خروج از کلاس
              </span>
              <span className="text-[11px] leading-5 text-[#9f9a92]">
                کلاس حدود ۳۰ دقیقه بدون مربی باز می‌ماند و بعد از آن بسته می‌شود.
              </span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmingClose(true)}
              disabled={busy}
              className="flex flex-col items-start gap-1 rounded-[4px] border border-[#6d3535] bg-[#3a2020] px-3 py-3 text-right transition-colors hover:border-[#8f4444] hover:bg-[#472626] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="flex items-center gap-1.5 text-sm font-bold text-[#f0b4b4]">
                <DoorClosed className="h-4 w-4" />
                بستن کلاس
              </span>
              <span className="text-[11px] leading-5 text-[#c98f8f]">
                کلاس فوراً برای همه بسته و حذف می‌شود.
              </span>
            </button>
          </div>
        ) : null}

        {confirmingClose && isHost ? (
          <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setConfirmingClose(false)}
              disabled={busy}
              className="rounded-[4px] border border-[#3f3b38] bg-[#2F2C29] px-4 py-2.5 text-sm font-bold text-[#c8c4bd] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-50"
            >
              بازگشت
            </button>
            <button
              type="button"
              onClick={onCloseClass}
              disabled={busy}
              className="rounded-[4px] bg-[#7a3b3b] px-4 py-2.5 text-sm font-bold text-[#f6e7e7] transition-colors hover:bg-[#8f4444] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'در حال بستن کلاس…' : 'بله، کلاس بسته شود'}
            </button>
          </div>
        ) : null}

        {confirmingLeave && isHost ? (
          <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setConfirmingLeave(false)}
              disabled={busy}
              className="rounded-[4px] border border-[#3f3b38] bg-[#2F2C29] px-4 py-2.5 text-sm font-bold text-[#c8c4bd] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-50"
            >
              بازگشت
            </button>
            <button
              type="button"
              onClick={onLeave}
              disabled={busy}
              className="rounded-[4px] bg-[#2F6A66] px-4 py-2.5 text-sm font-bold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'در حال خروج…' : 'بله، خارج می‌شوم'}
            </button>
          </div>
        ) : null}

        {!isHost ? (
          <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="rounded-[4px] border border-[#3f3b38] bg-[#2F2C29] px-4 py-2.5 text-sm font-bold text-[#c8c4bd] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-50"
            >
              خیر، می‌مانم
            </button>
            <button
              type="button"
              onClick={onLeave}
              disabled={busy}
              className="rounded-[4px] bg-[#7a3b3b] px-4 py-2.5 text-sm font-bold text-[#f6e7e7] transition-colors hover:bg-[#8f4444] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'در حال خروج…' : 'بله، خارج می‌شوم'}
            </button>
          </div>
        ) : null}

        {!confirmingClose && isHost && busy ? (
          <p className="mt-3 text-center text-[11px] text-[#9f9a92]">در حال خروج از کلاس…</p>
        ) : null}

        {!confirmingClose && !confirmingLeave && isHost ? (
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-[4px] px-3 py-2 text-[11px] font-semibold text-[#9f9a92] transition-colors hover:bg-[#2F2C29] hover:text-[#c8c4bd] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            انصراف و ماندن در کلاس
          </button>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}
