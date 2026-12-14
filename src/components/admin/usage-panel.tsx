'use client'

import { useState } from 'react'
import { faNumber, faRangeText } from '@/components/admin/admin-format'

/**
 * The analysis tools, over the range the reader picks.
 *
 * The counts come from the usage timeline (`usage_events`), not from the running
 * counters beside it, so switching the range changes the numbers instead of
 * leaving one cumulative total under a selector that pretends to filter it. The
 * two analysis tiles are the split that matters for capacity: a review answered
 * by the reader's own browser costs the server nothing, one answered by the
 * server's engine spends the day's budget.
 */

export interface UsageRangeView {
  id: string
  label: string
  since: string | null
  until: string | null
}

export interface UsageWindowView {
  id: string
  analysisBrowser: number | null
  analysisServer: number | null
  analysisOpen: number | null
  bestMoveKey: number | null
}

const BROWSER_COLOR = '#4f918b'
const SERVER_COLOR = '#749bbf'

function percentPart(value: number, total: number): number {
  return total > 0 ? Math.round((value / total) * 100) : 0
}

export function UsagePanel({
  ranges,
  windows,
  allTime,
}: {
  ranges: UsageRangeView[]
  windows: UsageWindowView[] | null
  /** The running counters, kept as a footnote: they are "ever", not this range. */
  allTime: { analysisOpen: number | null; bestMoveKey: number | null }
}) {
  const [activeId, setActiveId] = useState('this_week')
  const activeRange = ranges.find((range) => range.id === activeId) ?? ranges[0]
  const current = windows?.find((window) => window.id === activeRange?.id) ?? null

  const value = (metric: keyof Omit<UsageWindowView, 'id'>): string => {
    const number = current?.[metric]
    return number === null || number === undefined ? '—' : faNumber(number)
  }

  const browser = current?.analysisBrowser ?? 0
  const server = current?.analysisServer ?? 0
  const answered = browser + server
  const browserPercent = percentPart(browser, answered)
  // Complementary rather than rounded on its own: two independent roundings of
  // a split can add up to ۹۹٪ or ۱۰۱٪, which reads like a missing slice.
  const serverPercent = answered > 0 ? 100 - browserPercent : 0

  return (
    <div data-testid="admin-usage-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="بازه زمانی">
          {ranges.map((range) => {
            const active = range.id === activeRange?.id
            return (
              <button
                key={range.id}
                type="button"
                aria-pressed={active}
                onClick={() => setActiveId(range.id)}
                className={`rounded-[4px] border px-2 py-1 text-[10px] font-bold transition-colors ${
                  active
                    ? 'border-[#2F6A66] bg-[#2F6A66]/25 text-[#E8E2D4]'
                    : 'border-[#3f3b38] bg-[#242424] text-[#9f9a92] hover:border-[#5a5550] hover:text-[#c8c4bd]'
                }`}
              >
                {range.label}
              </button>
            )
          })}
        </div>
        <p className="text-[10px] tabular-nums text-[#7f7a73]" data-testid="admin-usage-range">
          {faRangeText(activeRange)}
        </p>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div
          className="rounded-[4px] border border-[#3f3b38] bg-[#242424] px-3 py-3"
          data-testid="admin-usage-browser"
        >
          <p className="flex items-center gap-1.5 text-[10px] leading-4 text-[#9f9a92]">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: BROWSER_COLOR }}
            />
            تحلیل در مرورگر بازیکن
          </p>
          <p className="mt-2 text-2xl font-black tabular-nums text-[#f0f0f0]">
            {value('analysisBrowser')}
          </p>
        </div>
        <div
          className="rounded-[4px] border border-[#3f3b38] bg-[#242424] px-3 py-3"
          data-testid="admin-usage-server"
        >
          <p className="flex items-center gap-1.5 text-[10px] leading-4 text-[#9f9a92]">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: SERVER_COLOR }}
            />
            تحلیل روی سرور
          </p>
          <p className="mt-2 text-2xl font-black tabular-nums text-[#f0f0f0]">
            {value('analysisServer')}
          </p>
        </div>
        <div className="rounded-[4px] border border-[#3f3b38] bg-[#242424] px-3 py-3">
          <p className="text-[10px] leading-4 text-[#9f9a92]">باز شدن صفحهٔ تحلیل</p>
          <p className="mt-2 text-2xl font-black tabular-nums text-[#f0f0f0]">
            {value('analysisOpen')}
          </p>
        </div>
        <div className="rounded-[4px] border border-[#3f3b38] bg-[#242424] px-3 py-3">
          <p className="text-[10px] leading-4 text-[#9f9a92]">کلید حرکت بهتر</p>
          <p className="mt-2 text-2xl font-black tabular-nums text-[#f0f0f0]">
            {value('bestMoveKey')}
          </p>
        </div>
      </div>

      <div className="mt-3">
        {answered > 0 ? (
          <>
            <div
              className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#2a2a2a]"
              role="img"
              aria-label={`تحلیل در مرورگر: ${faNumber(browser)} · تحلیل روی سرور: ${faNumber(server)}`}
            >
              <span
                className="h-full first:rounded-r-full last:rounded-l-full"
                style={{ width: `${browserPercent}%`, backgroundColor: BROWSER_COLOR }}
                title={`مرورگر: ${faNumber(browser)}`}
              />
              <span
                className="h-full first:rounded-r-full last:rounded-l-full"
                style={{ width: `${serverPercent}%`, backgroundColor: SERVER_COLOR }}
                title={`سرور: ${faNumber(server)}`}
              />
            </div>
            <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[10px]">
              <span className="flex items-center gap-1.5">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: BROWSER_COLOR }}
                />
                <span className="text-[#9f9a92]">مرورگر</span>
                <span className="font-bold tabular-nums text-[#c8c4bd]">
                  {browserPercent.toLocaleString('fa-IR')}٪
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: SERVER_COLOR }}
                />
                <span className="text-[#9f9a92]">سرور</span>
                <span className="font-bold tabular-nums text-[#c8c4bd]">
                  {serverPercent.toLocaleString('fa-IR')}٪
                </span>
              </span>
            </p>
          </>
        ) : (
          <p className="text-[10px] text-[#7f7a73]">
            {windows === null
              ? 'داده‌های این بازه خوانده نشد؛ احتمالاً مهاجرت usage_events اعمال نشده است.'
              : 'در این بازه تحلیلی ثبت نشده است.'}
          </p>
        )}
      </div>

      <p className="mt-3 text-[10px] leading-5 text-[#7f7a73]">
        شمارش از روی نشانگر استفاده است و تحلیل‌ها بر اساس جایی که پاسخ محاسبه شده جدا
        می‌شوند. بازهٔ انتخابی فقط این کارت را فیلتر می‌کند، نه شمارنده‌های همیشگی:{' '}
        <span className="tabular-nums text-[#9f9a92]">
          از ابتدا {allTime.analysisOpen === null ? '—' : faNumber(allTime.analysisOpen)} بار
          صفحه باز شده و {allTime.bestMoveKey === null ? '—' : faNumber(allTime.bestMoveKey)}{' '}
          کلید نتیجه داده است.
        </span>
      </p>
    </div>
  )
}
