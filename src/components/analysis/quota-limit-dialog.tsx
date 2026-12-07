'use client'

import Link from 'next/link'


import { toPersianDigits } from '@/lib/news/format'

export interface QuotaNotice {
  feature: 'analysis' | 'key'
  plan?: string
  limit?: number
  used?: number
  resetAt?: string | null
  message: string
  /**
   * Why the engine is closed. `google` is not a spent quota: the identity has
   * no engine access until it is linked to Google, so the dialog offers that
   * instead of an upgrade.
   */
  kind?: 'quota' | 'google'
}

const PLAN_LABELS: Record<string, string> = {
  free: 'رایگان',
  bronze: 'برنزی',
  silver: 'نقره‌ای',
  gold: 'طلایی',
}

function resetLabel(resetAt: string | null | undefined): string | null {
  if (!resetAt) return null
  const date = new Date(resetAt)
  if (!Number.isFinite(date.getTime())) return null
  return new Intl.DateTimeFormat('fa-IR', {
    timeZone: 'Asia/Tehran',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

export function QuotaLimitDialog({
  notice,
  onClose,
}: {
  notice: QuotaNotice
  onClose: () => void
}) {
  const feature = notice.feature === 'key' ? 'کلید' : 'تحلیل'
  const plan = notice.plan ? PLAN_LABELS[notice.plan] ?? notice.plan : null
  const reset = resetLabel(notice.resetAt)
  const needsGoogle = notice.kind === 'google'

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quota-limit-title"
      data-testid="quota-limit-dialog"
    >
      <div className="w-full max-w-sm rounded-lg border border-[#4a4744] bg-[#262421] p-5 text-right text-[#f0f0f0] shadow-2xl">
        <h2 id="quota-limit-title" className="text-lg font-bold">
          {needsGoogle ? 'سهمیهٔ شما به اتمام رسید' : `سهمیه ${feature} امروز تمام شد`}
        </h2>
        <p className="mt-2 text-sm leading-6 text-[#b9b5ae]">{notice.message}</p>
        {needsGoogle ? (
          <p className="mt-2 text-xs leading-6 text-[#7e766f]">
            برای استفاده از این قابلیت، یا حساب خود را ارتقا دهید یا تا پایان محدودیت
            سهمیه صبر کنید.
          </p>
        ) : null}

        <dl className="mt-4 space-y-1 text-xs text-[#b9b5ae]">
          {plan ? (
            <div className="flex items-center justify-between gap-3">
              <dt>طرح فعلی</dt>
              <dd className="font-semibold text-[#f0f0f0]">{plan}</dd>
            </div>
          ) : null}
          {typeof notice.limit === 'number' ? (
            <div className="flex items-center justify-between gap-3">
              <dt>سقف روزانه</dt>
              <dd className="font-semibold text-[#f0f0f0]">
                {toPersianDigits(String(notice.limit))}
              </dd>
            </div>
          ) : null}
          {reset ? (
            <div className="flex items-center justify-between gap-3">
              <dt>بازنشانی</dt>
              <dd className="font-semibold text-[#f0f0f0]">{reset}</dd>
            </div>
          ) : null}
        </dl>

        <div className="mt-5 flex flex-col gap-2">
          <Link
            href="/pricing"
            className="flex-1 rounded-[4px] bg-[#81b64c] px-4 py-2 text-center text-sm font-bold text-[#1f1d1a] transition-colors hover:bg-[#95ca5a]"
          >
            ارتقای اشتراک
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-[4px] bg-[#403d39] px-4 py-2 text-sm font-semibold text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
          >
            بستن
          </button>
        </div>
      </div>
    </div>
  )
}
