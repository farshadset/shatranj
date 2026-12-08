import { faNumber } from '@/components/admin/admin-format'

/**
 * Small charts for the dashboard, drawn with SVG and CSS instead of adding a
 * charting dependency to a panel that needs a handful of shapes.
 *
 * Every series keeps the same palette so a colour means the same thing in the
 * donut, the stacked bar and the legend beside them.
 */

const SERIES_COLORS = ['#2F6A66', '#749bbf', '#c9a86a', '#8a6f5a', '#b45b5b', '#6f8f6a']

export interface ChartSegment {
  label: string
  value: number
  color?: string
}

function percentLabel(value: number, total: number): string {
  if (total <= 0) return '۰٪'
  const percent = (Math.max(0, value) / total) * 100
  const rounded = percent >= 10 ? Math.round(percent) : Math.round(percent * 10) / 10
  return `${faNumber(rounded)}٪`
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
      color: segment.color ?? SERIES_COLORS[index % SERIES_COLORS.length],
    }
    offset += percent
    return entry
  })

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <div className="relative h-40 w-40 shrink-0">
        <svg
          viewBox="0 0 42 42"
          className="h-full w-full -rotate-90"
          role="img"
          aria-label={`${centerLabel}: ${centerValue}`}
        >
          <circle cx="21" cy="21" r="15.9155" fill="none" stroke="#2a2a2a" strokeWidth="4.2" />
          {drawn.map((segment) =>
            segment.percent > 0 ? (
              <circle
                key={segment.label}
                cx="21"
                cy="21"
                r="15.9155"
                fill="none"
                stroke={segment.color}
                strokeWidth="4.2"
                strokeDasharray={`${Math.max(0, segment.percent - 0.6)} ${100 - Math.max(0, segment.percent - 0.6)}`}
                strokeDashoffset={-segment.offset}
                strokeLinecap="butt"
                className="transition-opacity hover:opacity-80"
              >
                <title>{`${segment.label}: ${faNumber(segment.value)} (${percentLabel(segment.value, total)})`}</title>
              </circle>
            ) : null,
          )}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-3xl font-black tabular-nums tracking-tight text-[#f0f0f0]">
            {centerValue}
          </span>
          <span className="mt-0.5 text-[10px] font-bold text-[#9f9a92]">{centerLabel}</span>
        </div>
      </div>
      <ul className="w-full space-y-2">
        {drawn.map((segment) => (
          <li key={segment.label} className="flex items-center justify-between gap-3 text-[11px]">
            <span className="flex min-w-0 items-center gap-1.5 text-[#b9b5ae]">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: segment.color }}
              />
              <span className="truncate">{segment.label}</span>
            </span>
            <span className="flex shrink-0 items-baseline gap-1.5">
              <span className="font-bold tabular-nums text-[#f0f0f0]">
                {faNumber(segment.value)}
              </span>
              <span className="text-[9px] tabular-nums text-[#7f7a73]">
                {percentLabel(segment.value, total)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function StackedBar({
  segments,
  emptyLabel,
}: {
  segments: ChartSegment[]
  emptyLabel: string
}) {
  const total = segments.reduce((sum, segment) => sum + Math.max(0, segment.value), 0)
  if (total <= 0) {
    return <p className="py-3 text-center text-[10px] text-[#7f7a73]">{emptyLabel}</p>
  }
  const drawn = segments.map((segment, index) => ({
    ...segment,
    percent: (Math.max(0, segment.value) / total) * 100,
    color: segment.color ?? SERIES_COLORS[index % SERIES_COLORS.length],
  }))

  return (
    <div>
      <div
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#2a2a2a]"
        role="img"
        aria-label={drawn
          .map((segment) => `${segment.label}: ${faNumber(segment.value)}`)
          .join(' · ')}
      >
        {drawn.map((segment) =>
          segment.percent > 0 ? (
            <span
              key={segment.label}
              className="h-full first:rounded-r-full last:rounded-l-full"
              style={{ width: `${segment.percent}%`, backgroundColor: segment.color }}
              title={`${segment.label}: ${faNumber(segment.value)}`}
            />
          ) : null,
        )}
      </div>
      <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1">
        {drawn.map((segment) => (
          <li key={segment.label} className="flex items-center gap-1.5 text-[10px]">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: segment.color }}
            />
            <span className="text-[#9f9a92]">{segment.label}</span>
            <span className="font-bold tabular-nums text-[#c8c4bd]">
              {faNumber(segment.value)}
            </span>
            <span className="tabular-nums text-[#6f6a63]">
              {percentLabel(segment.value, total)}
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
    <ul className="space-y-3">
      {items.map((item, index) => {
        const width = Math.max(3, (item.value / max) * 100)
        return (
          <li key={`${item.label}-${index}`}>
            <div className="flex items-center justify-between gap-3 text-[11px]">
              <span className="truncate font-mono text-[#b9b5ae]" dir="ltr">
                {item.label}
              </span>
              <span className="shrink-0 rounded-full border border-[#3f3b38] bg-[#262626] px-1.5 py-0.5 text-[9px] font-bold tabular-nums text-[#c8c4bd]">
                {faNumber(item.value)}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#2a2a2a]">
              <div
                className="h-full rounded-full bg-gradient-to-l from-[#2F6A66] to-[#4f918b]"
                style={{ width: `${width}%` }}
              />
            </div>
          </li>
        )
      })}
    </ul>
  )
}

interface TrendPoint {
  label: string
  value: number
  title?: string
}

export interface AudienceRow {
  id: string
  label: string
  description: string
  online: number | null
  signups: number | null
  purchases: number | null
}

const AUDIENCE_SERIES = [
  { key: 'online', label: 'آنلاین', color: '#4f918b' },
  { key: 'signups', label: 'ثبت‌نام', color: '#749bbf' },
  { key: 'purchases', label: 'خرید اکانت', color: '#c9a86a' },
] as const

/**
 * The audience matrix: one row per time window, one bar per metric.
 *
 * A table rather than a line chart because the windows overlap (today is inside
 * this week, last week is a slice) and a table is the honest shape for that: each
 * number is read on its own, and each column is scaled to its own maximum so a
 * hundred signups do not flatten three purchases into nothing. A null shows a
 * dash: it means the source could not be read, not that nobody came.
 */
export function AudienceBreakdown({ rows }: { rows: AudienceRow[] }) {
  const maxima = Object.fromEntries(
    AUDIENCE_SERIES.map((series) => [
      series.key,
      Math.max(1, ...rows.map((row) => row[series.key] ?? 0)),
    ]),
  ) as Record<(typeof AUDIENCE_SERIES)[number]['key'], number>

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[620px] border-collapse text-right">
        <thead>
          <tr className="border-b border-[#3f3b38]">
            <th scope="col" className="w-[30%] px-2 pb-2 text-[10px] font-bold text-[#7f7a73]">
              بازه
            </th>
            {AUDIENCE_SERIES.map((series) => (
              <th
                key={series.key}
                scope="col"
                className="px-2 pb-2 text-[10px] font-bold text-[#9f9a92]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: series.color }}
                  />
                  {series.label}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-[#2b2927] last:border-0">
              <th scope="row" className="px-2 py-2 text-right align-middle font-normal">
                <span className="block text-[11px] font-bold text-[#c8c4bd]">{row.label}</span>
                <span className="mt-0.5 block text-[9px] font-medium text-[#6f6a63]">
                  {row.description}
                </span>
              </th>
              {AUDIENCE_SERIES.map((series) => {
                const value = row[series.key]
                if (value === null) {
                  return (
                    <td
                      key={series.key}
                      className="px-2 py-2 text-[11px] text-[#6f6a63]"
                      title="خوانده نشد"
                    >
                      —
                    </td>
                  )
                }
                const width = Math.max(value > 0 ? 4 : 0, (value / maxima[series.key]) * 100)
                return (
                  <td key={series.key} className="px-2 py-2">
                    <div className="flex items-center gap-2">
                      <span className="w-9 shrink-0 text-left text-[11px] font-black tabular-nums text-[#f0f0f0]">
                        {faNumber(value)}
                      </span>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#2a2a2a]">
                        <span
                          className="block h-full rounded-full"
                          style={{ width: `${width}%`, backgroundColor: series.color }}
                        />
                      </span>
                    </div>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function smoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return ''
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`
  let path = `M ${points[0].x} ${points[0].y}`
  for (let index = 0; index < points.length - 1; index += 1) {
    const previous = points[index - 1] ?? points[index]
    const current = points[index]
    const next = points[index + 1]
    const after = points[index + 2] ?? next
    const controlOneX = current.x + (next.x - previous.x) / 6
    const controlOneY = current.y + (next.y - previous.y) / 6
    const controlTwoX = next.x - (after.x - current.x) / 6
    const controlTwoY = next.y - (after.y - current.y) / 6
    path += ` C ${controlOneX.toFixed(2)} ${controlOneY.toFixed(2)}, ${controlTwoX.toFixed(2)} ${controlTwoY.toFixed(2)}, ${next.x.toFixed(2)} ${next.y.toFixed(2)}`
  }
  return path
}

/**
 * The seven-day trend as a filled line: the shape of the week is the first
 * thing an operator looks for, and a line reads as a trend in a way seven bars
 * do not. The line draws itself once on load, so the eye follows the week.
 */
export function TrendAreaChart({ items }: { items: TrendPoint[] }) {
  const W = 720
  const H = 210
  const padX = 30
  const padTop = 26
  const padBottom = 30
  const max = Math.max(...items.map((item) => item.value), 1)
  const innerW = W - padX * 2
  const innerH = H - padTop - padBottom
  const stepX = items.length > 1 ? innerW / (items.length - 1) : 0

  const points = items.map((item, index) => ({
    x: padX + index * stepX,
    y: padTop + innerH - (item.value / max) * innerH,
  }))

  const linePath = smoothPath(points)
  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(2)} ${(H - padBottom).toFixed(2)} L ${points[0].x.toFixed(2)} ${(H - padBottom).toFixed(2)} Z`
      : ''

  const gridLines = [0, 0.25, 0.5, 0.75, 1]

  return (
    <div className="w-full" role="img" aria-label="بازی‌های ساخته‌شده در هفت روز گذشته">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full overflow-visible">
        <defs>
          <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2F6A66" stopOpacity="0.38" />
            <stop offset="60%" stopColor="#2F6A66" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#2F6A66" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="trend-line" x1="1" y1="0" x2="0" y2="0">
            <stop offset="0%" stopColor="#4f918b" />
            <stop offset="100%" stopColor="#2F6A66" />
          </linearGradient>
        </defs>

        {gridLines.map((ratio) => {
          const y = padTop + innerH * ratio
          return (
            <line
              key={ratio}
              x1={padX}
              x2={W - padX}
              y1={y}
              y2={y}
              stroke="#3f3b38"
              strokeWidth="1"
              strokeDasharray={ratio === 1 ? '0' : '3 5'}
            />
          )
        })}

        {areaPath ? <path d={areaPath} fill="url(#trend-fill)" className="trend-area" /> : null}
        {linePath ? (
          <path
            d={linePath}
            fill="none"
            stroke="url(#trend-line)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={1}
            className="trend-draw"
          />
        ) : null}

        {items.map((item, index) => {
          const point = points[index]
          const anchor = index === 0 ? 'start' : index === items.length - 1 ? 'end' : 'middle'
          return (
            <g key={`${item.label}-${index}`}>
              <circle
                cx={point.x}
                cy={point.y}
                r="4"
                fill="#1e1e1e"
                stroke="#7fb8b2"
                strokeWidth="2"
              >
                <title>{item.title ?? `${item.label}: ${faNumber(item.value)}`}</title>
              </circle>
              <text
                x={point.x}
                y={point.y - 12}
                textAnchor={anchor}
                className="fill-[#c8c4bd] text-[11px] font-bold"
              >
                {faNumber(item.value)}
              </text>
              <text
                x={point.x}
                y={H - 8}
                textAnchor={anchor}
                className="fill-[#7f7a73] text-[10px]"
              >
                {item.label}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

/**
 * A 270° gauge for a number measured against a cap, where the distance to the
 * cap matters more than the number itself: engine seconds against the daily
 * budget. Turns amber near the cap and red past it.
 */
export function RadialGauge({
  value,
  max,
  centerValue,
  centerLabel,
  caption,
}: {
  value: number
  max: number
  centerValue: string
  centerLabel: string
  caption?: string
}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  const percent = max > 0 ? (value / max) * 100 : 0
  const tone = percent >= 85 ? '#b45b5b' : percent >= 60 ? '#c9a86a' : '#4f918b'
  const arc = 'M 20.3 79.7 A 42 42 0 1 1 79.7 79.7'

  return (
    <div className="flex flex-col items-center">
      <div className="relative h-40 w-48">
        <svg viewBox="0 0 100 92" className="h-full w-full" role="img" aria-label={`${centerLabel}: ${centerValue}`}>
          <path
            d={arc}
            fill="none"
            stroke="#2a2a2a"
            strokeWidth="9"
            strokeLinecap="round"
          />
          {ratio > 0 ? (
            <path
              d={arc}
              fill="none"
              stroke={tone}
              strokeWidth="9"
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray={`${ratio * 100} 100`}
              className="transition-[stroke]"
            />
          ) : null}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pb-4 text-center">
          <span className="text-3xl font-black tabular-nums tracking-tight text-[#f0f0f0]">
            {centerValue}
          </span>
          <span className="mt-0.5 text-[10px] font-bold text-[#9f9a92]">{centerLabel}</span>
        </div>
      </div>
      <p
        className="mt-1 rounded-full border border-[#3f3b38] bg-[#262626] px-2.5 py-1 text-[10px] font-bold tabular-nums"
        style={{ color: tone }}
      >
        {faNumber(Math.round(percent))}٪ از سقف روزانه
      </p>
      {caption ? (
        <p className="mt-2 text-center text-[10px] leading-5 text-[#7f7a73]">{caption}</p>
      ) : null}
    </div>
  )
}
