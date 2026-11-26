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
/**
 * The gutter the plot keeps on the left of the drawing.
 *
 * Thirty of these were the room the scale's numbers sat in, printed outside the plot
 * and told apart from the marks by being words. With the scale gone they would be thirty
 * pixels of nothing, so the plot is handed them: what is left is barely enough for the
 * ground's own rounded corner to read as a corner rather than as an edge cut off.
 */
const PLOT_LEFT = 4
/** The radius of a mark on the curve. */
const DOT_RADIUS = 4
/**
 * The corner the ground and the filled area are both cut to.
 *
 * They are the same rectangle: the white area is the plot filled from the curve down,
 * so its bottom corners are the ground's bottom corners. Two pixels was small enough
 * that the rounded one and the square one read as the same corner at the size this is
 * drawn, which is the whole problem with a radius nobody can see.
 */
const GROUND_RADIUS = 4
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
/**
 * The line at equal, which is the only one a reader measures against.
 *
 * Drawn last of the chart's own layers, over the filled area and the marks rather than
 * under them: the area is filled from the curve down to the bottom of the plot, so
 * whenever the game is a pawn up the fill lies across the zero line and paints it out.
 * The one rule that decides what the curve means is the one rule that was disappearing
 * for most of a won game.
 */
const ZERO = '#C4C4C3'
const GRID = '#3f3b38'
const AXIS = '#5c6666'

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
  /**
   * True for a move the reader played on the board rather than one of the game's.
   *
   * Drawn on the same scale and in the same colours, because a move the reader tried is
   * judged by the same bands as a move that was played — but separated from the game by
   * a rule, so the chart never reads as though the game itself went that way.
   */
  free?: boolean
}

/**
 * A move the reader has played on the board, as the chart is told about it.
 *
 * Plotted where it branches off the game rather than at the end of it: the reader made
 * that move from a position in the middle of the game, and drawing it after the last
 * move would be the chart saying they played it at the end.
 */
export interface FreeArcMove {
  evaluationCp: number | null
  moveClass: string | null
}

export function GameArcChart({
  data,
  freeMoves = [],
  branchPly = 0,
  totalPlies,
  activePly,
  onSelectPly,
}: {
  data: ArcDatum[]
  /** The reader's own moves, plotted from where the reader left the game. */
  freeMoves?: FreeArcMove[]
  /** The ply the reader branched from, which is where their first move sits. */
  branchPly?: number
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

  /**
   * The reader's own line, plotted on its own path rather than added to the game's.
   *
   * The two share the axis, which is the point: a move the reader tried from the fourth
   * ply sits at the fifth ply on this scale, which is exactly where a second move played
   * there would sit. Adding them to the game's points instead would put two points on
   * one ply and draw a spike between a position the game reached and one the reader
   * tried from the same place — a chart saying the game did both.
   *
   * Only moves the engine has judged are plotted, because a point drawn at zero for a
   * move nobody measured would be the chart claiming a position that was never read.
   */
  const freePoints = useMemo<ArcDatum[]>(() => {
    const branch = data.find((point) => point.ply === branchPly)
    const rest = freeMoves
      .map((move, index) => ({
        ply: branchPly + index + 1,
        cp: move.evaluationCp,
        moveClass: move.moveClass,
        free: true,
      }))
      .filter((point) => point.cp !== null) as ArcDatum[]
    if (rest.length === 0) return []
    /* Anchored at the position the reader branched from, so their line starts where the
       game's does rather than floating above the middle of it. A branch taken before the
       first move has no game point to anchor to, and the starting position is even by
       definition — it is where the game's own curve begins too. */
    const anchor =
      branch ??
      (branchPly === 0
        ? { ply: 0, cp: 0, moveClass: null, free: false }
        : null)
    return anchor ? [{ ...anchor, free: false }, ...rest] : rest
  }, [branchPly, data, freeMoves])

  /**
   * The axis runs to whichever line is longer.
   *
   * The game is what the chart usually measures, but a reader can branch from the last
   * move and play on: those positions are past the game's end, and an axis that stopped
   * there would draw their line outside the plot, which reads as the chart not moving at
   * all. The game's own curve is unchanged; it simply ends before the right edge.
   */
  const spanPlies = Math.max(totalPlies, branchPly + freeMoves.length)

  const geometry = useMemo(() => {
    // A dot's radius off the right edge, so the last move is whole: the plot runs to the
    // last ply now rather than one step short of it, and a mark sitting exactly on the
    // edge would be drawn as a semicircle.
    const plotWidth = Math.max(1, width - PLOT_LEFT - DOT_RADIUS)
    const span = Math.max(1, spanPlies)
    return {
      plotWidth,
      span,
      xFor: (ply: number) => PLOT_LEFT + (ply / span) * plotWidth,
      yFor: (cp: number) => {
        const clamped = Math.max(-SCALE_CP, Math.min(SCALE_CP, cp))
        return PLOT_TOP + PLOT_HEIGHT / 2 - (clamped / SCALE_CP) * (PLOT_HEIGHT / 2)
      },
    }
  }, [width, spanPlies])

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
    const ply = Math.round(fraction * geometry.span)
    return Math.max(1, Math.min(geometry.span, ply))
  }

  // Nothing to plot. An empty frame with a scale on it reads as a game that was drawn
  // and happened to be flat, which is a different and wrong claim from the engine
  // having had nothing to say about this game at all. A reader's own judged moves are
  // still something to plot even when the game itself could not be reviewed.
  if (data.length === 0 && freePoints.length === 0) {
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
    { x: geometry.xFor(0), y: PLOT_TOP + PLOT_HEIGHT / 2 },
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
  const gameRight = points[points.length - 1].x
  // The reader's line can run past the end of the game, and the ground has to reach
  // whatever was drawn last or the last of their moves is left on the panel's colour.
  const freeRight =
    freePoints.length > 0
      ? geometry.xFor(freePoints[freePoints.length - 1].ply)
      : gameRight
  const plotRight = Math.max(gameRight, freeRight)

  return (
    <div ref={boxRef} className="relative rounded-[4px] bg-[#1E1E1E] p-3" data-testid="game-arc">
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
          {/* The ground is the plot and nothing else: the same rectangle the clip is cut
              to, from the axis to the last move and no further. It is the one place on
              this panel that is a different colour from the surface around it, and a
              ground carried past the plot turns that one surface into a frame drawn
              round a picture of a chart — which is the frame this drawing does not have
              anywhere else.

              The curve and the area are clipped to the plot so the spline's overshoot at
              the first segment cannot paint over the margin either: the line is started
              at equal and its neighbour is a whole move away, which is enough for the
              curve to bow left of the axis by a pixel and a half.

              The clip's corners are rounded with the ground's own radius, because the
              white area's bottom corners are the same two corners of the same rectangle:
              left square and the ground right beside them, and the two disagreed. */}
          <defs>
            <clipPath id="arc-plot">
              <rect
                x={PLOT_LEFT}
                y={0}
                width={plotRight - PLOT_LEFT}
                height={PLOT_BOTTOM}
                rx={GROUND_RADIUS}
                ry={GROUND_RADIUS}
              />
            </clipPath>
          </defs>
          <rect
            x={PLOT_LEFT}
            y={0}
            width={plotRight - PLOT_LEFT}
            height={PLOT_BOTTOM}
            rx={GROUND_RADIUS}
            ry={GROUND_RADIUS}
            fill={GROUND}
          />

          {/* The grid, minus its frame.
              The four rules at the top, the bottom and the two scales were the outline of
              the plot: with the ground behind them in the panel's own colour they read as
              a box drawn around the drawing, and a chart with a box around it is a
              picture of a chart rather than a chart. The two rules inside it are left —
              they are what a reader measures the area against — and so is the one at
              equal. */}
          <g stroke={GRID} strokeWidth="1" fill="none">
            <line x1={PLOT_LEFT} y1={PLOT_TOP + quarter} x2={plotRight} y2={PLOT_TOP + quarter} />
            <line x1={PLOT_LEFT} y1={PLOT_BOTTOM - quarter} x2={plotRight} y2={PLOT_BOTTOM - quarter} />
            {midX <= plotRight ? (
              <line x1={midX} y1={PLOT_TOP} x2={midX} y2={PLOT_BOTTOM} />
            ) : null}
          </g>
          <line x1={PLOT_LEFT} y1={PLOT_TOP} x2={PLOT_LEFT} y2={PLOT_BOTTOM} stroke={AXIS} strokeWidth="1" />

          {/* No scale. The numbers were the one thing in the drawing that could not be read as
              the chart: a pawn is not a unit a reader measures a line with, five of them
              is not half of what the plot has to offer, and the labels had to be told
              apart from the marks because they said something the shape already says.
              What is left is the area, which is measured against the line at equal and
              needs nothing else to say what it means. */}

          <path d={area} fill={FILL} clipPath="url(#arc-plot)" />
          <path
            d={line}
            fill="none"
            stroke={LINE}
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            clipPath="url(#arc-plot)"
          />

          {/* The reader's own moves are separated from the game by a rule on the zero
              line rather than by a different colour: everything here is the same
              judgement on the same scale, and the line is what says which side of it a
              move was made on. */}
          {freeMoves.length > 0 ? (
            <line
              x1={geometry.xFor(branchPly + 0.5)}
              y1={PLOT_TOP}
              x2={geometry.xFor(branchPly + 0.5)}
              y2={PLOT_BOTTOM}
              stroke={ZERO}
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          ) : null}

          {/* The reader's line, over the game's and never mixed into it: a thinner dashed
              stroke from the position they left the game at, with the class of each of
              their moves on it. A game and a reader's try-out are two games from one
              position and the chart has to be able to say so. */}
          {freePoints.length > 1 ? (
            <path
              d={spline(freePoints.map((point) => ({ x: geometry.xFor(point.ply), y: geometry.yFor(point.cp) })))}
              fill="none"
              stroke={LINE}
              strokeWidth="1.5"
              strokeDasharray="4 3"
              strokeLinecap="round"
              opacity="0.85"
            />
          ) : null}

          {data.map((point) => {
            const x = geometry.xFor(point.ply)
            const y = geometry.yFor(point.cp)
            return (
              <g key={point.ply}>
                {marked.has(point.ply) ? (
                  <circle
                    cx={x}
                    cy={y}
                    r={DOT_RADIUS}
                    fill={classColor(point.moveClass ?? 'best')}
                    {...(point.free ? { stroke: '#262421', strokeWidth: 2 } : {})}
                  />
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

          {/* The line at equal, over the area and the marks rather than under them: the
              white area is filled from the curve down to the bottom of the plot, so
              wherever the game is a pawn up the fill lies straight across this line and
              hides it. It is the rule the whole drawing is measured against, so it is
              drawn where nothing in the chart can be painted over it — and still only
              across the plot, never into the margin past the last move. */}
          <line
            x1={PLOT_LEFT}
            y1={middle}
            x2={plotRight}
            y2={middle}
            stroke={ZERO}
            strokeWidth="2"
          />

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

          {/* The reader's own moves, marked where their line runs. Outlined in the
              chart's own ground so a dot shared with a game point reads as two things on
              one ply rather than one thing drawn twice. */}
          {freePoints
            .filter((point) => point.free)
            .map((point) => (
              <circle
                key={`free-${point.ply}`}
                cx={geometry.xFor(point.ply)}
                cy={geometry.yFor(point.cp)}
                r={DOT_RADIUS}
                fill={classColor(point.moveClass ?? 'best')}
                stroke={GROUND}
                strokeWidth="2"
              />
            ))}

          {/* The end of the game, drawn on top of everything else so it is the last
              thing the eye lands on. It closes the game's plot; a reader's line that
              carries on past it is drawn beyond this rule rather than instead of it. */}
          <line x1={gameRight} y1={0} x2={gameRight} y2={PLOT_BOTTOM} stroke={GRID} strokeWidth="1" />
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
