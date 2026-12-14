'use client'

import { useMemo, useRef, useState } from 'react'
import { faNumber, faRangeText } from '@/components/admin/admin-format'

/**
 * The audience chart, with the reading logic of a trading chart.
 *
 * A range bar picks the period, each metric is its own pane with its own scale
 * (three purchases would be a flat line on a shared scale next to a hundred
 * signups), the legend toggles series, and hovering draws a crosshair with the
 * values of that moment. Every range reads from data already on the page, so
 * switching costs no request.
 *
 * Online is counted from game sessions, which record a browser's last activity:
 * per bucket it is the browsers last seen in that bucket, while the range total
 * above is the exact distinct count for the whole range.
 */

export interface AudienceRangeView {
  id: string
  label: string
  since: string | null
  until: string | null
  online: number | null
  signups: number | null
  purchases: number | null
}

export interface AudiencePointView {
  id: string
  label: string
  at: string
  online: number
  signups: number
  purchases: number
}

export interface AudienceSeriesView {
  hourly: AudiencePointView[]
  daily: AudiencePointView[]
  weekly: AudiencePointView[]
  monthly: AudiencePointView[]
}

type MetricKey = 'online' | 'signups' | 'purchases'

const METRICS: Array<{ key: MetricKey; label: string; color: string }> = [
  { key: 'online', label: 'آنلاین', color: '#4f918b' },
  { key: 'signups', label: 'ثبت‌نام', color: '#749bbf' },
  { key: 'purchases', label: 'خرید اکانت', color: '#c9a86a' },
]

/** Which zoom level each range reads; the lists are sized so none of them is cut. */
const RANGE_SERIES: Record<string, keyof AudienceSeriesView> = {
  today: 'hourly',
  this_week: 'daily',
  last_week: 'daily',
  this_month: 'daily',
  last_month: 'daily',
  last_3_months: 'daily',
  last_6_months: 'weekly',
  last_year: 'weekly',
  all: 'monthly',
}

const W = 1000
const LEFT = 46
const RIGHT = 10
const TOP = 10
const PANE_H = 76
const GAP = 20
const AXIS_H = 22
const PLOT_W = W - LEFT - RIGHT

function xAt(index: number, count: number): number {
  if (count <= 1) return LEFT + PLOT_W / 2
  return LEFT + (index / (count - 1)) * PLOT_W
}

function isZero(point: AudiencePointView): boolean {
  return point.online === 0 && point.signups === 0 && point.purchases === 0
}

export function AudienceChart({
  ranges,
  series,
}: {
  ranges: AudienceRangeView[]
  series: AudienceSeriesView
}) {
  const [activeRangeId, setActiveRangeId] = useState('this_week')
  const [hidden, setHidden] = useState<Set<MetricKey>>(new Set())
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)

  const activeRange = ranges.find((range) => range.id === activeRangeId) ?? ranges[0]

  const points = useMemo(() => {
    if (!activeRange) return []
    const source = series[RANGE_SERIES[activeRange.id] ?? 'daily'] ?? []
    const since = activeRange.since ? Date.parse(activeRange.since) : -Infinity
    const until = activeRange.until ? Date.parse(activeRange.until) : Infinity
    const inRange = source.filter((point) => {
      const at = Date.parse(point.at)
      return at >= since && at < until
    })
    // Empty buckets before the first activity are dropped, so "all" does not
    // spend most of its width on months that predate the site.
    const firstActive = inRange.findIndex((point) => !isZero(point))
    return firstActive > 0 ? inRange.slice(firstActive) : inRange
  }, [activeRange, series])

  const visibleMetrics = METRICS.filter((metric) => !hidden.has(metric.key))
  const chartHeight =
    TOP + visibleMetrics.length * (PANE_H + GAP) - GAP + AXIS_H

  const panes = visibleMetrics.map((metric, paneIndex) => {
    const top = TOP + paneIndex * (PANE_H + GAP)
    const max = Math.max(1, ...points.map((point) => point[metric.key]))
    const yAt = (value: number): number => top + PANE_H - (value / max) * PANE_H
    const coords = points.map((point, index) => ({
      x: xAt(index, points.length),
      y: yAt(point[metric.key]),
    }))
    const line = coords
      .map((coord, index) => `${index === 0 ? 'M' : 'L'} ${coord.x.toFixed(2)} ${coord.y.toFixed(2)}`)
      .join(' ')
    const area =
      coords.length > 1
        ? `${line} L ${coords[coords.length - 1].x.toFixed(2)} ${(top + PANE_H).toFixed(2)} L ${coords[0].x.toFixed(2)} ${(top + PANE_H).toFixed(2)} Z`
        : ''
    return { metric, top, max, yAt, coords, line, area }
  })

  const timeTicks = useMemo(() => {
    if (points.length === 0) return []
    const wanted = 5
    const indexes = new Set<number>()
    for (let tick = 0; tick < wanted; tick += 1) {
      indexes.add(Math.round((tick / (wanted - 1)) * (points.length - 1)))
    }
    return [...indexes].sort((a, b) => a - b)
  }, [points.length])

  function toggleMetric(key: MetricKey): void {
    setHidden((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function handleMove(event: React.MouseEvent<SVGSVGElement>): void {
    const svg = svgRef.current
    if (!svg || points.length === 0) return
    const rect = svg.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / rect.width) * W
    if (x < LEFT || x > W - RIGHT) {
      setHoverIndex(null)
      return
    }
    const ratio = (x - LEFT) / PLOT_W
    const index = Math.round(ratio * (points.length - 1))
    setHoverIndex(Math.min(points.length - 1, Math.max(0, index)))
  }

  const hovered = hoverIndex === null ? null : points[hoverIndex] ?? null
  const hoverX = hoverIndex === null ? null : xAt(hoverIndex, points.length)
  const empty = points.length === 0 || points.every(isZero)
  const tooltipLeft =
    hoverX === null ? 0 : Math.min(86, Math.max(14, (hoverX / W) * 100))

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="بازه زمانی">
          {ranges.map((range) => {
            const active = range.id === activeRange?.id
            return (
              <button
                key={range.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setActiveRangeId(range.id)
                  setHoverIndex(null)
                }}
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
      </div>

      <p className="mt-2 text-[10px] tabular-nums text-[#7f7a73]">
        {faRangeText(activeRange)}
      </p>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {METRICS.map((metric) => {
          const off = hidden.has(metric.key)
          const value = activeRange ? activeRange[metric.key] : null
          return (
            <button
              key={metric.key}
              type="button"
              aria-pressed={!off}
              onClick={() => toggleMetric(metric.key)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] transition-colors ${
                off
                  ? 'border-[#2f2c29] bg-transparent text-[#6f6a63]'
                  : 'border-[#3f3b38] bg-[#242424] text-[#c8c4bd]'
              }`}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: off ? '#4a4642' : metric.color }}
              />
              {metric.label}
              <span className="font-black tabular-nums text-[#f0f0f0]">
                {value === null ? '—' : faNumber(value)}
              </span>
            </button>
          )
        })}
      </div>

      {points.length === 0 ? (
        <p className="py-10 text-center text-[11px] text-[#7f7a73]">
          داده‌ای برای این بازه خوانده نشد.
        </p>
      ) : (
        <div className="relative mt-2">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${chartHeight}`}
            className="h-auto w-full select-none"
            role="img"
            aria-label="روند آنلاین، ثبت‌نام و خرید اکانت در بازهٔ انتخاب‌شده"
            onMouseMove={handleMove}
            onMouseLeave={() => setHoverIndex(null)}
          >
            <defs>
              {METRICS.map((metric) => (
                <linearGradient
                  key={metric.key}
                  id={`audience-fill-${metric.key}`}
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop offset="0%" stopColor={metric.color} stopOpacity="0.22" />
                  <stop offset="100%" stopColor={metric.color} stopOpacity="0" />
                </linearGradient>
              ))}
            </defs>

            {panes.map((pane) => (
              <g key={pane.metric.key}>
                {[0.5, 1].map((ratio) => (
                  <line
                    key={ratio}
                    x1={LEFT}
                    x2={W - RIGHT}
                    y1={pane.top + PANE_H * (1 - ratio)}
                    y2={pane.top + PANE_H * (1 - ratio)}
                    stroke="#3f3b38"
                    strokeWidth="1"
                    strokeDasharray="3 5"
                  />
                ))}
                <line
                  x1={LEFT}
                  x2={W - RIGHT}
                  y1={pane.top + PANE_H}
                  y2={pane.top + PANE_H}
                  stroke="#3f3b38"
                  strokeWidth="1"
                />
                <text
                  x={LEFT - 8}
                  y={pane.top + 9}
                  textAnchor="end"
                  className="fill-[#7f7a73] text-[10px] tabular-nums"
                >
                  {faNumber(pane.max)}
                </text>
                <text
                  x={LEFT - 8}
                  y={pane.top + PANE_H}
                  textAnchor="end"
                  className="fill-[#6f6a63] text-[10px] tabular-nums"
                >
                  ۰
                </text>
                <text
                  x={W - RIGHT}
                  y={pane.top + 9}
                  textAnchor="end"
                  className="text-[10px] font-bold"
                  fill={pane.metric.color}
                >
                  {pane.metric.label}
                </text>

                {pane.area ? (
                  <path d={pane.area} fill={`url(#audience-fill-${pane.metric.key})`} />
                ) : null}
                {pane.coords.length === 1 ? (
                  <circle
                    cx={pane.coords[0].x}
                    cy={pane.coords[0].y}
                    r="3.5"
                    fill="#1e1e1e"
                    stroke={pane.metric.color}
                    strokeWidth="2"
                  />
                ) : (
                  <path
                    d={pane.line}
                    fill="none"
                    stroke={pane.metric.color}
                    strokeWidth="2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}
              </g>
            ))}

            {timeTicks.map((index) => (
              <text
                key={index}
                x={xAt(index, points.length)}
                y={chartHeight - 6}
                textAnchor={
                  index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'
                }
                className="fill-[#7f7a73] text-[10px]"
              >
                {points[index].label}
              </text>
            ))}

            {hoverX !== null ? (
              <g>
                <line
                  x1={hoverX}
                  x2={hoverX}
                  y1={TOP}
                  y2={chartHeight - AXIS_H}
                  stroke="#9f9a92"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                />
                {panes.map((pane) => {
                  const coord = pane.coords[hoverIndex ?? 0]
                  if (!coord) return null
                  return (
                    <circle
                      key={pane.metric.key}
                      cx={coord.x}
                      cy={coord.y}
                      r="4"
                      fill="#1e1e1e"
                      stroke={pane.metric.color}
                      strokeWidth="2"
                    />
                  )
                })}
              </g>
            ) : null}
          </svg>

          {hovered ? (
            <div
              dir="rtl"
              className="pointer-events-none absolute top-1 z-10 -translate-x-1/2 whitespace-nowrap rounded-[4px] border border-[#3f3b38] bg-[#141414]/95 px-2.5 py-2 text-[10px] shadow-lg"
              style={{ left: `${tooltipLeft}%` }}
            >
              <p className="mb-1 font-bold text-[#c8c4bd]">{hovered.label}</p>
              <ul className="space-y-0.5">
                {visibleMetrics.map((metric) => (
                  <li key={metric.key} className="flex items-center gap-2">
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: metric.color }}
                    />
                    <span className="text-[#9f9a92]">{metric.label}</span>
                    <span className="mr-auto font-black tabular-nums text-[#f0f0f0]">
                      {faNumber(hovered[metric.key])}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {empty ? (
            <p className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-[11px] text-[#7f7a73]">
              در این بازه هنوز چیزی ثبت نشده است.
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}
