'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

import { classColor } from './move-class-icon'
import type { MoveClass } from '@/lib/chess/anti-cheat/review'
import type { AnalysisMove } from '@/lib/chess/analysis/types'

/**
 * The game arc: the shape of the game, plotted as an area chart.
 *
 * It answers a question no move list can. A move list says each move was fine, or
 * was not; the arc says the game was level for twenty moves and then one move lost
 * it, which is the thing a player actually wants to know and the thing they cannot
 * reconstruct by reading eighty rows.
 *
 * The scale is linear and spans ten pawns either side of equal, which is the
 * reference's scale and the plainest reading of an evaluation. Past ten pawns it is
 * clamped rather than continued, because a position nine pawns up and one that is
 * mate are not drawn as different heights: neither is going to be given back.
 *
 * The chart is drawn in real pixels rather than stretched to fill its box. That costs
 * a resize observer and buys two things the reference has and a stretched viewBox
 * cannot: the dots stay round rather than becoming ellipses, and the scale can be real
 * text inside the drawing instead of HTML positioned beside it and hoped to line up.
 */

const HEIGHT = 104
/**
 * The room the plot leaves at the top and the bottom of the box.
 *
 * The scale clamps at `SCALE_CP` either way, so a move at an extreme lands exactly on
 * the edge of the drawing and the dot marking it — a radius of four — is drawn as a
 * semicircle. Half a mark on the move that decided the game is the wrong mark, and
 * making the box taller alone does not help: the clamp decides where those points sit,
 * not the box. The plot is inset by a dot's radius instead, and the extra height above
 * it buys the curve room to be steep without running into the frame.
 */
const PLOT_INSET = 6
const PLOT_TOP = PLOT_INSET
const PLOT_BOTTOM = HEIGHT - PLOT_INSET
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP
/** Space on the left for the scale, so the labels sit outside the plot. */
const PLOT_LEFT = 30
/** The range of the scale, in centipawns either side of equal. */
const SCALE_CP = 1000
/**
 * Colour of the evaluation line and of the area under it.
 *
 * Both are solid white. The area was transparent, which on this panel is the same as
 * saying the chart is no colour at all: at seventy-five per cent over a near-black
 * ground the fill read as a grey wash and the white line on top of it read as a hairline
 * through it. Opaque, the filled area is the chart — white below the curve, the panel
 * above it — and the curve is the line between the two rather than a stroke painted
 * across both.
 */
const LINE = '#FFFFFF'
const FILL = '#FFFFFF'
/**
 * The ground the plot is drawn on, inside the box rather than on it.
 *
 * The panel around the chart is the page's own surface and the labels sit on it, so the
 * ground belongs to the plot: a rectangle from the axis to the right edge, under
 * everything else in the drawing, which is also what makes the grid read as a grid.
 *
 * It runs the full height of the drawing rather than from the top grid line to the
 * bottom one. A move at either end of the scale is a dot of radius four sitting on the
 * extreme, and on a ground that stopped at the grid lines half of every one of those
 * dots would be outside it — the marks for exactly the moves that decided the game, in
 * a different colour from every other mark.
 */
const GROUND = '#3F3D39'
/** The line at equal, which is the only one a reader measures against. */
const ZERO = '#8c8a88'
const GRID = '#3f3b38'
const AXIS = '#5c6666'
const LABEL = '#8b8781'

/**
 * The classes in the order they are spent on when the marks have to be divided.
 *
 * Blunder first, because it is the move a player wants to find, and Book last, because
 * a move played from theory is not an event — it is also the class that fills in the
 * opening, so ranking it low keeps the marks out of the part of the game nobody is
 * arguing about. `brilliant` and `great` sit above blunder rather than among the good
 * moves because a move that found something is as much an event on this line as one
 * that missed it.
 */
const PRIORITY: MoveClass[] = [
  'brilliant',
  'great',
  'blunder',
  'mistake',
  'miss',
  'inaccuracy',
  'excellent',
  'good',
  'best',
  'book',
]

/** How many moves the chart is allowed to point at. */
const DOT_BUDGET = 20

/**
 * Which plies get a dot.
 *
 * A short game is not a budget problem. When every classified move fits inside the
 * budget they are all drawn, because dividing twenty dots between seven classes and
 * then thinning each class is machinery for a game that never needed it, and the
 * result would leave moves out of a chart that had room for every one of them.
 *
 * Past that the budget is spent evenly, one share per class that actually occurs.
 * Classes that do not occur are dropped from the arithmetic entirely rather than
 * counted as zeroes: twenty shared between ten classes would give two each and leave
 * half the game unmarked even when a class was never played, while twenty shared
 * between the seven that were played gives each of them what it is worth.
 *
 * Within a class the moves are taken at even intervals across that class, so where in
 * the game a kind of mistake happened is what shows. Taking the first few instead
 * would bunch every mark into the opening and leave the rest of the game bare, which
 * reads as the rest of it having been played well.
 *
 * This is not a histogram and must not be read as one. Book and Best are the most
 * common classes and get no more marks than Mistake, which is rare. That is the point:
 * shares the marks out evenly so the common ones do not spend the whole budget and the
 * rare ones — the ones a player is looking for — disappear.
 */
function pliesToMark(data: ArcDatum[]): Set<number> {
  const byClass = new Map<MoveClass, number[]>()
  for (const point of data) {
    if (point.moveClass === null) continue
    const known = point.moveClass as MoveClass
    const seen = byClass.get(known)
    if (seen) seen.push(point.ply)
    else byClass.set(known, [point.ply])
  }

  const present = PRIORITY.filter((moveClass) => byClass.has(moveClass))
  if (present.length === 0) return new Set()

  const total = present.reduce((sum, moveClass) => sum + byClass.get(moveClass)!.length, 0)
  if (total <= DOT_BUDGET) {
    return new Set(present.flatMap((moveClass) => byClass.get(moveClass)!))
  }

  const share = Math.floor(DOT_BUDGET / present.length)
  const remainder = DOT_BUDGET - share * present.length

  const marked = new Set<number>()
  present.forEach((moveClass, index) => {
    // The first classes in priority order take the leftovers, so the budget is spent
    // exactly and the classes that matter most are the ones that end up whole.
    const quota = share + (index < remainder ? 1 : 0)
    const plies = byClass.get(moveClass)!
    const stride = plies.length / quota
    for (let i = 0; i < quota; i += 1) marked.add(plies[Math.floor(i * stride)])
  })
  return marked
}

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
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)

  /**
   * The chart is laid out in pixels, so its own width is an input rather than
   * something the drawing can assume. Measured rather than assumed because the panel
   * is a fixed column on a desktop and the full width of the page on a phone.
   */
  useEffect(() => {
    const element = boxRef.current
    if (!element) return
    const measure = () => setWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // Above any early return below: a hook after one is called a different number of
  // times depending on the props, which is what React's rules of hooks exist to stop.
  const marked = useMemo(() => pliesToMark(data), [data])

  const geometry = useMemo(() => {
    const plotWidth = Math.max(1, width - PLOT_LEFT)
    const span = Math.max(1, totalPlies)
    return {
      plotWidth,
      span,
      xFor: (ply: number) => PLOT_LEFT + ((ply - 1) / span) * plotWidth,
      yFor: (cp: number) => {
        const clamped = Math.max(-SCALE_CP, Math.min(SCALE_CP, cp))
        return PLOT_TOP + PLOT_HEIGHT / 2 - (clamped / SCALE_CP) * (PLOT_HEIGHT / 2)
      },
    }
  }, [width, totalPlies])

  /**
   * Which move a click at a client position landed on.
   *
   * Read from the SVG's own box rather than from the window, because the chart is
   * responsive and a click a few pixels either side of a point should still land on
   * that point rather than on nothing.
   */
  const plyAt = (clientX: number): number | null => {
    const box = boxRef.current?.getBoundingClientRect()
    if (!box || box.width === 0) return null
    const x = clientX - box.left - PLOT_LEFT
    const fraction = x / geometry.plotWidth
    const ply = Math.round(fraction * geometry.span) + 1
    return Math.max(1, Math.min(geometry.span, ply))
  }

  // Nothing to plot. An empty frame with a scale on it reads as a game that was drawn
  // and happened to be flat, which is a different and wrong claim from the engine
  // having had nothing to say about this game at all.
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
    { x: geometry.xFor(1), y: PLOT_TOP + PLOT_HEIGHT / 2 },
    ...data.map((point) => ({ x: geometry.xFor(point.ply), y: geometry.yFor(point.cp) })),
  ]
  const line = spline(points)
  const area = `${line} L${points[points.length - 1].x.toFixed(1)},${PLOT_BOTTOM} L${points[0].x.toFixed(1)},${PLOT_BOTTOM} Z`

  const middle = PLOT_TOP + PLOT_HEIGHT / 2
  const quarter = PLOT_HEIGHT / 4
  const midX = PLOT_LEFT + geometry.plotWidth / 2
  // Where the drawn game stops, which is not always where the plot does: a game whose
  // last moves were never judged has points that stop short of the right edge. Every line
  // in the drawing and the ground itself are cut to this, rather than to the plot's own
  // edge, so nothing carries on over the margin past the last move.
  const plotRight = points[points.length - 1].x

  return (
    <div ref={boxRef} className="relative rounded-[4px] bg-[#262421] p-3" data-testid="game-arc">
      {width > 0 ? (
        <svg
          viewBox={`0 0 ${width} ${HEIGHT}`}
          width={width}
          height={HEIGHT}
          className="block w-full touch-none select-none"
          style={{ direction: 'ltr' }}
          role="img"
          aria-label="نمودار ارزیابی بازی"
          onClick={(event) => {
            const ply = plyAt(event.clientX)
            if (ply !== null) onSelectPly(ply)
          }}
        >
          {/* Cut to the plot itself on the bottom and the right — the same two edges the white
              area is closed on — so the ground and the filled area are one rectangle and
              the margin left of the scale, below the plot and past the last move stays
              the panel's own surface. */}
          <rect
            x={PLOT_LEFT}
            y={0}
            width={plotRight - PLOT_LEFT}
            height={PLOT_BOTTOM}
            rx={2}
            ry={2}
            fill={GROUND}
          />

          {/* The grid, then the two lines that mean something: the one at equal, and
              the two verticals a reader uses to place themselves in a chart with no
              numbered axis. Every one of them is cropped to the ground above — a rule
              that runs on past the edge of the panel it belongs to is a line drawn over
              nothing, and it makes the plot look wider than the game is. The centre
              vertical is the exception that has to be dropped rather than cropped: on a
              game that stops short of the middle it would fall outside the ground
              entirely. */}
          <g stroke={GRID} strokeWidth="1" fill="none">
            <line x1={PLOT_LEFT} y1={PLOT_TOP} x2={plotRight} y2={PLOT_TOP} />
            <line x1={PLOT_LEFT} y1={PLOT_TOP + quarter} x2={plotRight} y2={PLOT_TOP + quarter} />
            <line x1={PLOT_LEFT} y1={PLOT_BOTTOM - quarter} x2={plotRight} y2={PLOT_BOTTOM - quarter} />
            <line x1={PLOT_LEFT} y1={PLOT_BOTTOM} x2={plotRight} y2={PLOT_BOTTOM} />
            {midX <= plotRight ? (
              <line x1={midX} y1={PLOT_TOP} x2={midX} y2={PLOT_BOTTOM} />
            ) : null}
          </g>
          <line
            x1={PLOT_LEFT}
            y1={middle}
            x2={plotRight}
            y2={middle}
            stroke={ZERO}
            strokeWidth="2"
          />
          <line x1={PLOT_LEFT} y1={PLOT_TOP} x2={PLOT_LEFT} y2={PLOT_BOTTOM} stroke={AXIS} strokeWidth="1" />

          {/* The scale, in pawns, sitting just below the line each number belongs to. */}
          <g fill={LABEL} fontSize="11" textAnchor="end">
            <text x={PLOT_LEFT - 6} y={PLOT_TOP + 4}>
              10
            </text>
            <text x={PLOT_LEFT - 6} y={PLOT_TOP + quarter + 4}>
              5
            </text>
            <text x={PLOT_LEFT - 6} y={middle + 4}>
              0
            </text>
            <text x={PLOT_LEFT - 6} y={PLOT_BOTTOM - quarter + 4}>
              −5
            </text>
            <text x={PLOT_LEFT - 6} y={PLOT_BOTTOM + 4}>
              −10
            </text>
          </g>

          <path d={area} fill={FILL} />
          <path
            d={line}
            fill="none"
            stroke={LINE}
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {data.map((point) => {
            const x = geometry.xFor(point.ply)
            const y = geometry.yFor(point.cp)
            return (
              <g key={point.ply}>
                {marked.has(point.ply) ? (
                  <circle cx={x} cy={y} r={4} fill={classColor(point.moveClass ?? 'best')} />
                ) : null}
                {/* A hit target far larger than the dot. A 4px circle is not something
                    a finger or a mouse can reliably land on. */}
                <circle
                  cx={x}
                  cy={y}
                  r={geometry.plotWidth / geometry.span / 2}
                  fill="transparent"
                  style={{ cursor: 'pointer' }}
                >
                  <title>{`حرکت ${point.ply} — ${(point.cp / 100).toFixed(2)}`}</title>
                </circle>
              </g>
            )
          })}

          {/* The move being looked at, drawn over the marks rather than under them: at
              three pixels wide it is wide enough that a neighbouring dot, which is eight
              across and seven pixels away, would otherwise clip a piece off it. It runs
              the full height of the ground above it, so the two are one mark rather than
              two of different lengths. */}
          {activePly === null ? null : (
            <line
              x1={geometry.xFor(activePly)}
              y1={0}
              x2={geometry.xFor(activePly)}
              y2={PLOT_BOTTOM}
              stroke="#FFA459"
              strokeWidth="3"
            />
          )}

          {/* The end of the game, drawn on top of everything else so it is the last
              thing the eye lands on. It closes the plot, so it stands on the edge of the
              ground rather than on the edge of the drawing. */}
          <line x1={plotRight} y1={0} x2={plotRight} y2={PLOT_BOTTOM} stroke={GRID} strokeWidth="1" />
        </svg>
      ) : null}
    </div>
  )
}

/**
 * A curve through the points, in the way the reference draws one.
 *
 * Catmull-Rom converted to cubic segments: each point's handle is a sixth of the way
 * to its neighbour, which is what gives the reference its continuous curve rather
 * than the corners of a polyline. It can bend past a point, so a swing that did not
 * happen may be drawn between two moves that did — which is the reference's behaviour,
 * and the reason the scale above is linear rather than compressed: on a linear scale a
 * reader can see that a peak between two moves is not one of them.
 */
function spline(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return ''
  if (points.length < 3) {
    return points
      .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)},${point.y.toFixed(1)}`)
      .join(' ')
  }

  const at = (index: number) => points[Math.max(0, Math.min(points.length - 1, index))]
  const parts: string[] = [`M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`]

  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = at(i - 1)
    const p1 = at(i)
    const p2 = at(i + 1)
    const p3 = at(i + 2)
    parts.push(
      `C${(p1.x + (p2.x - p0.x) / 6).toFixed(1)},${(p1.y + (p2.y - p0.y) / 6).toFixed(1)}` +
        ` ${(p2.x - (p3.x - p1.x) / 6).toFixed(1)},${(p2.y - (p3.y - p1.y) / 6).toFixed(1)}` +
        ` ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`
    )
  }
  return parts.join(' ')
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
