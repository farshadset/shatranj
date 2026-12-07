import { faNumber } from '@/components/admin/admin-format'

/**
 * Small charts for the dashboard, drawn with SVG and CSS instead of adding a
 * charting dependency to a panel that needs four shapes.
 */

const SERIES_COLORS = ['#2F6A66', '#749bbf', '#c9a86a', '#8a6f5a', '#b45b5b', '#6f8f6a']

export interface ChartSegment {
  label: string
  value: number
}

export function DonutChart({
  segments,
  centerValue,
  centerLabel,
}: {
  segments: ChartSegment[]
  centerValue: string
  centerLabel: string
}) {
  const total = segments.reduce((sum, segment) => sum + Math.max(0, segment.value), 0)
  let offset = 0
  const drawn = segments.map((segment, index) => {
    const percent = total > 0 ? (Math.max(0, segment.value) / total) * 100 : 0
    const entry = {
      ...segment,
      percent,
      offset,
      color: SERIES_COLORS[index % SERIES_COLORS.length],
    }
    offset += percent
    return entry
  })

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <div className="relative h-36 w-36 shrink-0">
        <svg
          viewBox="0 0 42 42"
          className="h-full w-full -rotate-90"
          role="img"
          aria-label={`${centerLabel}: ${centerValue}`}
        >
          <circle cx="21" cy="21" r="15.9155" fill="none" stroke="#2a2a2a" strokeWidth="5" />
          {drawn.map((segment) =>
            segment.percent > 0 ? (
              <circle
                key={segment.label}
                cx="21"
                cy="21"
                r="15.9155"
                fill="none"
                stroke={segment.color}
                strokeWidth="5"
                strokeDasharray={`${segment.percent} ${100 - segment.percent}`}
                strokeDashoffset={-segment.offset}
                strokeLinecap="butt"
              />
            ) : null,
          )}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-2xl font-black tabular-nums text-[#f0f0f0]">{centerValue}</span>
          <span className="mt-0.5 text-[10px] font-bold text-[#9f9a92]">{centerLabel}</span>
        </div>
      </div>
      <ul className="w-full space-y-1.5">
        {drawn.map((segment) => (
          <li key={segment.label} className="flex items-center justify-between gap-3 text-[11px]">
            <span className="flex min-w-0 items-center gap-1.5 text-[#b9b5ae]">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: segment.color }}
              />
              <span className="truncate">{segment.label}</span>
            </span>
            <span className="shrink-0 font-bold tabular-nums text-[#f0f0f0]">
              {faNumber(segment.value)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function BarList({
  items,
  emptyLabel,
}: {
  items: ChartSegment[]
  emptyLabel: string
}) {
  if (items.length === 0) {
    return <p className="py-6 text-center text-xs text-[#7f7a73]">{emptyLabel}</p>
  }
  const max = Math.max(...items.map((item) => item.value), 1)
  return (
    <ul className="space-y-2.5">
      {items.map((item, index) => (
        <li key={`${item.label}-${index}`}>
          <div className="flex items-center justify-between gap-3 text-[11px]">
            <span className="truncate font-mono text-[#b9b5ae]" dir="ltr">
              {item.label}
            </span>
            <span className="shrink-0 font-bold tabular-nums text-[#f0f0f0]">
              {faNumber(item.value)}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#2a2a2a]">
            <div
              className="h-full rounded-full bg-[#2F6A66]"
              style={{ width: `${Math.max(3, (item.value / max) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function ActivityBars({
  items,
}: {
  items: Array<{ label: string; value: number; title: string }>
}) {
  const max = Math.max(...items.map((item) => item.value), 1)
  return (
    <div className="flex h-44 items-end gap-2 sm:gap-3" role="img" aria-label="بازی‌های ساخته‌شده در هفت روز">
      {items.map((item) => {
        const height = Math.max(4, (item.value / max) * 100)
        return (
          <div key={item.label} className="flex min-w-0 flex-1 flex-col items-center gap-2">
            <span className="text-[10px] font-bold tabular-nums text-[#b9b5ae]">
              {faNumber(item.value)}
            </span>
            <div className="flex h-28 w-full items-end rounded-[3px] bg-[#242424]">
              <div
                title={item.title}
                className="w-full rounded-[3px] bg-gradient-to-t from-[#2F6A66] to-[#4f918b] transition-[height]"
                style={{ height: `${height}%` }}
              />
            </div>
            <span className="truncate text-[9px] font-medium text-[#7f7a73]">{item.label}</span>
          </div>
        )
      })}
    </div>
  )
}
