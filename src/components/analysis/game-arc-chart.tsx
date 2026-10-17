'use client'

import { useMemo, useRef } from 'react'

import { classColor } from './move-class-icon'
import { whiteShareFromCp } from './evaluation-bar'
import type { AnalysisMove } from '@/lib/chess/analysis/types'

/**
 * The game arc: the shape of the game, plotted as an area chart.
 *
 * It answers a question no move list can. A move list says each move was fine, or
 * was not; the arc says the game was level for twenty moves and then one move lost
 * it, which is the thing a player actually wants to know and the thing they cannot
 * reconstruct by reading eighty rows.
 *
 * The vertical scale is the same compression the evaluation bar uses, and for the
 * same reason: the interesting part of any game is inside a pawn either way, and a
 * linear scale would spend most of its height on positions nobody is still thinking
 * about. Because the scale saturates, a mating attack and a winning rook both sit at
 * the top, which is honest — neither of them is going to be given back.
 *
 * Every point is a button rather than a drawn-on marker, so the chart is a control:
 * clicking a move moves the board to it. That is what makes the shape explorable
 * rather than a picture to look at.
 */

const VIEW_HEIGHT = 100
/**
 * Left gutter in viewBox units, reserved for the scale.
 *
 * The scale is drawn as HTML beside the chart rather than inside it, so this is empty
 * space the line starts after rather than something drawn in. Wide enough for the
 * widest label at the size the panel renders it.
 */
const GUTTER = 34

export interface ArcDatum {
  ply: number
  cp: number
  /** Null for a point where the engine had no verdict to plot. */
  moveClass: string | null
}

export function GameArcChart({
  data,
  totalPlies,
  activePly,
  onSelectPly,
}: {
  data: ArcDatum[]
  /** Plies played, which is the width the axis runs to. */
  totalPlies: number
  /** The ply the board is showing, or null for the starting position. */
  activePly: number | null
  onSelectPly: (ply: number) => void
}) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const width = 1000

  const geometry = useMemo(() => {
    const span = Math.max(1, totalPlies)
    const xFor = (ply: number) => GUTTER + ((ply - 1) / span) * (width - GUTTER)
    const yFor = (cp: number) => (1 - whiteShareFromCp(cp)) * VIEW_HEIGHT
    return { span, xFor, yFor }
  }, [totalPlies])

  if (data.length === 0) {
    return (
      <div className="rounded-[4px] bg-[#262421] px-3 py-4 text-center text-sm text-[#7e766f]">
        ارزیابی موتوری برای این بازی در دسترس نیست.
      </div>
    )
  }

  // The line is drawn from the starting position, at zero, so a game whose first
  // point is already a pawn up still shows where it came from. Without it the chart
  // begins in the middle of the air.
  const points = [
    { x: geometry.xFor(1), y: VIEW_HEIGHT / 2 },
    ...data.map((point) => ({
      x: geometry.xFor(point.ply),
      y: geometry.yFor(point.cp),
    })),
  ]
  const line = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(' ')
  const area = `${line} L${points[points.length - 1].x.toFixed(1)},${VIEW_HEIGHT} L${points[0].x.toFixed(1)},${VIEW_HEIGHT} Z`

  /**
   * Which move a click or drag at a client position landed on.
   *
   * Read from the SVG's own box rather than from the window, because the chart is
   * responsive and a click three pixels either side of a point should still land on
   * that point rather than on nothing.
   */
  const plyAt = (clientX: number): number | null => {
    const box = svgRef.current?.getBoundingClientRect()
    if (!box || box.width === 0) return null
    const x = ((clientX - box.left) / box.width) * width
    const fraction = (x - GUTTER) / (width - GUTTER)
    const ply = Math.round(fraction * geometry.span) + 1
    return Math.max(1, Math.min(geometry.span, ply))
  }

  return (
    <div className="relative rounded-[4px] bg-[#262421] p-3" data-testid="game-arc">
      {/* The scale is HTML rather than SVG text.
          The chart stretches its viewBox non-uniformly to fill the panel, so any text
          inside it is scaled differently on each axis and comes out squashed. The line
          does not care, and a number a reader cannot read is worse than no number. */}
      <div
        className="pointer-events-none absolute inset-y-3 left-3 flex flex-col justify-between text-xs leading-none text-[#7e766f]"
        dir="ltr"
      >
        <span>+2</span>
        <span>0</span>
        <span>−2</span>
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${VIEW_HEIGHT}`}
        preserveAspectRatio="none"
        className="h-[110px] w-full touch-none select-none"
        style={{ direction: 'ltr' }}
        role="img"
        aria-label="نمودار ارزیابی بازی"
        onClick={(event) => {
          const ply = plyAt(event.clientX)
          if (ply !== null) onSelectPly(ply)
        }}
      >
        {/* The band each evaluation sits in, drawn behind everything. Three lines is
            enough: the middle is the only one a reader compares against, and a grid
            dense enough to measure against makes the shape unreadable. */}
        <g stroke="#3f3b38" strokeWidth="1" vectorEffect="non-scaling-stroke">
          <line x1={GUTTER} y1={VIEW_HEIGHT / 2} x2={width} y2={VIEW_HEIGHT / 2} />
          <line x1={GUTTER} y1={VIEW_HEIGHT * 0.25} x2={width} y2={VIEW_HEIGHT * 0.25} />
          <line x1={GUTTER} y1={VIEW_HEIGHT * 0.75} x2={width} y2={VIEW_HEIGHT * 0.75} />
        </g>
        <line
          x1={GUTTER}
          y1={VIEW_HEIGHT / 2}
          x2={width}
          y2={VIEW_HEIGHT / 2}
          stroke="#8c8a88"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />

        <path d={area} fill="rgba(124,181,236,0.28)" />
        <path
          d={line}
          fill="none"
          stroke="#7cb5ec"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />

        {data.map((point) => {
          const x = geometry.xFor(point.ply)
          const y = geometry.yFor(point.cp)
          const isActive = activePly === point.ply
          // Only the moves that were not the engine's own choice are worth marking.
          // Marking all of them turns the chart into a dotted line and the shape into
          // the thing the reader has to look past.
          const worthMarking = point.moveClass !== null && point.moveClass !== 'best'
          return (
            <g key={point.ply}>
              {worthMarking ? (
                <circle
                  cx={x}
                  cy={y}
                  r={2.6}
                  fill={classColor(point.moveClass ?? 'best')}
                  stroke="#262421"
                  strokeWidth="0.8"
                />
              ) : null}
              {isActive ? (
                <line
                  x1={x}
                  y1={0}
                  x2={x}
                  y2={VIEW_HEIGHT}
                  stroke="#f0f0f0"
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
              {/* A hit target far larger than the dot. A 3px circle is not something a
                  finger or a mouse can reliably land on. */}
              <circle
                cx={x}
                cy={y}
                r={width / geometry.span / 2}
                fill="transparent"
                style={{ cursor: 'pointer' }}
              >
                <title>{`حرکت ${point.ply} — ${(point.cp / 100).toFixed(2)}`}</title>
              </circle>
            </g>
          )
        })}

      </svg>
    </div>
  )
}

/**
 * Turns the two per-colour move lists into the arc's points.
 *
 * One list of plies in order rather than a merge of two, because the two colours
 * interleave and a merge by index would put White's third move next to Black's third
 * rather than after it.
 */
export function toArcData(whiteMoves: AnalysisMove[], blackMoves: AnalysisMove[]) {
  const all = [...whiteMoves, ...blackMoves].sort((a, b) => a.ply - b.ply)
  return all.map((move) => ({
    ply: move.ply,
    cp: move.evalAfterCp,
    moveClass: move.class,
  }))
}