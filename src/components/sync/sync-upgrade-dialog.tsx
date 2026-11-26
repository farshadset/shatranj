'use client'

import { useEffect } from 'react'
import Link from 'next/link'

export type SyncUpgradeReason = 'sync' | 'auto-sync' | 'accounts'

const COPY: Record<SyncUpgradeReason, { title: string; body: string }> = {
  sync: {
    title: '۲۰٪ تخفیف روی همگام‌سازی حساب بگیر',
    body: 'فرصت محدود!',
  },
  'auto-sync': {
    title: '۲۰٪ تخفیف روی همگام‌سازی حساب بگیر',
    body: 'فرصت محدود!',
  },
  accounts: {
    title: '۲۰٪ تخفیف روی همگام‌سازی حساب بگیر',
    body: 'فرصت محدود!',
  },
}

export function SyncUpgradeDialog({
  reason,
  onClose,
}: {
  reason: SyncUpgradeReason
  onClose: () => void
}) {
  const copy = COPY[reason]

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-upgrade-title"
      data-testid="sync-upgrade-dialog"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-md overflow-hidden rounded-3xl border border-white/[0.14] bg-[linear-gradient(145deg,rgba(39,40,45,0.88),rgba(17,18,21,0.94)_58%,rgba(23,24,28,0.9))] p-[29px] pb-[25px] text-right text-slate-100 shadow-[0_20px_55px_rgba(0,0,0,0.28),inset_0_1px_rgba(255,255,255,0.07)] backdrop-blur-[16px]"
        onClick={(event) => event.stopPropagation()}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-[120px] left-[20%] h-[160px] w-[240px] bg-white opacity-[0.06] blur-[55px]"
        />

        <button
          type="button"
          onClick={onClose}
          aria-label="بستن"
          className="absolute left-4 top-4 z-10 grid h-8 w-8 place-items-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
            <path
              fill="currentColor"
              d="M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3 6.3-6.3z"
            />
          </svg>
        </button>

        <h2
          id="sync-upgrade-title"
          className="mb-[17px] pe-8 text-[21px] font-[550] leading-[1.2] text-[#e3e3e6]"
        >
          {copy.title}
        </h2>
        <p className="mb-[19px] text-[15px] leading-[1.55] text-[#b9b9bf]">{copy.body}</p>

        <Link
          href="/pricing"
          className="flex min-h-[48px] w-full items-center justify-center rounded-[13px] border border-[#67e8f9]/40 bg-[linear-gradient(145deg,#22d3ee,#0e7490)] px-4 text-[14px] font-semibold text-white shadow-[inset_0_1px_rgba(255,255,255,0.22),0_5px_18px_rgba(8,145,178,0.35)] transition hover:-translate-y-0.5 hover:brightness-[1.12]"
        >
          تهیهٔ اشتراک
        </Link>
      </div>
    </div>
  )
}
