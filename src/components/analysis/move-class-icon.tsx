'use client'

import { CLASS_LABELS, type MoveClass } from '@/lib/chess/anti-cheat/review'

/**
 * The badge a move carries in a review.
 *
 * chess.com's classification colours, and the reason for them: a move's class is
 * read as a position on a scale, so the good end is green, the bad end is red, and
 * anything that stands apart from the scale rather than sitting on it gets its own
 * hue. Brilliant and Great are the two that stand apart, which is why they are the
 * only ones that are not simply a darker green or a darker red, and Book is brown
 * because it is not a judgement at all.
 *
 * The shapes matter as much as the colours. Roughly one player in twelve has some
 * form of colour blindness, so a badge that carries its meaning only in hue would be
 * unreadable to them. Every badge below is a distinct outline for that reason, and
 * each one is paired with its name in text wherever it is shown at a size that can
 * hold it.
 */

export const CLASS_COLORS: Record<MoveClass, string> = {
  brilliant: '#26c2a3',
  great: '#26a2e8',
  best: '#7fbf4b',
  excellent: '#8fca4b',
  good: '#f1d02f',
  inaccuracy: '#f0b32e',
  mistake: '#ee8a2c',
  blunder: '#e9544f',
  miss: '#e9544f',
  book: '#a87a5d',
}

/**
 * The order the tally is shown in.
 *
 * Best to worst, with Book last because it is outside the scale. `miss` is absent
 * because nothing produces it: it is the class a move would take when a player had
 * something much better and did not find it, which is what an ordinary mistake
 * already is. Keeping it out of the summary avoids a row that can never be filled.
 */
export const SUMMARY_ORDER: MoveClass[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
  'book',
]

/**
 * A single move's badge.
 *
 * `size` is the box in pixels. The glyph inside is drawn on its own 18-unit grid and
 * scaled, so one set of paths serves every size rather than being redrawn per size.
 */
export function MoveClassIcon({
  moveClass,
  size = 18,
}: {
  moveClass: MoveClass
  size?: number
}) {
  const color = CLASS_COLORS[moveClass] ?? CLASS_COLORS.good
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 19"
      aria-hidden="true"
      focusable="false"
      data-move-class={moveClass}
      style={{ display: 'block', flexShrink: 0 }}
    >
      {/* The disc every badge sits on. A faint offset copy underneath is the shadow
          chess.com gives them, which is what lifts the badge off a dark panel. */}
      <path d="M9,.5a9,9,0,1,0,9,9A9,9,0,0,0,9,.5Z" fill="#000" opacity="0.3" />
      <path d="M9,0a9,9,0,1,0,9,9A9,9,0,0,0,9,0Z" fill={color} />
      <g fill="#fff">{GLYPHS[moveClass] ?? GLYPHS.good}</g>
    </svg>
  )
}

/**
 * One path per class.
 *
 * The two that stand apart from the scale get stars, because a star is the shape a
 * reader already associates with something above the ordinary. The rest are the
 * marks chess.com uses: a tick for the moves that cost nothing, a dot for the ones
 * that cost a little, and the two punctuation marks for the ones that cost enough to
 * be named.
 */
const GLYPHS: Record<MoveClass, JSX.Element> = {
  // A four-point star: the sharpest of the three, for the class that is meant to
  // stop a reader.
  brilliant: <path d="M8 2.6h2L11 6.4l3.8 1.2v2L11 10.8l-1 3.8H8l-1-3.8-3.8-1.2v-2L7 6.4z" />,
  // Wider, with more points: still a star, but a softer one than Brilliant.
  great: (
    <path d="M9 2.2l1.5 4 4.3.2-3.4 2.7 1.2 4.1L9 10.8l-3.6 2.4 1.2-4.1-3.4-2.7 4.3-.2z" />
  ),
  best: (
    <path d="M13.6 9.6a4.6 4.6 0,0 1,-8 3.2l-2.4 2.4 1,-2.6a4.6 4.6 0,1 1,9.4-3z" />
  ),
  excellent: (
    <path d="M13.6 9.6a4.6 4.6 0,0 1,-8 3.2l-2.4 2.4 1,-2.6a4.6 4.6 0,1 1,9.4-3z" />
  ),
  // A filled dot rather than a tick: it is the first move that gave anything up, and
  // a tick there would read as praise.
  good: <path d="M9 6.4a2.6 2.6 0,1 1,0 5.2 2.6 2.6 0,0 1,0-5.2z" />,
  // An exclamation mark: the first class where something was genuinely missed.
  inaccuracy: (
    <path d="M7.7 3.4h2.6l-.4 7.4H8.1zM9 12.2a1.5 1.5 0,1 1,0 3 1.5 1.5 0,0 1,0-3z" />
  ),
  // A question mark: the move is now costing real evaluation.
  mistake: (
    <path d="M6.9 5.9c0-1.3 1-2.3 2.2-2.3s2.1.8 2.1 2c0 1.6-1.7 1.7-1.7 3v.7H7.5v-.9c0-1.6 1.7-1.7 1.7-2.9 0-.5-.3-.8-.8-.8s-.9.4-.9 1zM7.5 12.1h1.7v1.7H7.5z" />
  ),
  // An X, as wide as the disc allows.
  blunder: <path d="M6.1 5.2h2L9 7l.9-1.8h2L10.1 7.6 12 9.7h-2L9 10.7l-1 1h-2l1.9-2.1z" />,
  miss: <path d="M6.1 5.2h2L9 7l.9-1.8h2L10.1 7.6 12 9.7h-2L9 10.7l-1 1h-2l1.9-2.1z" />,
  // An open book. Drawn as the two pages of a spread rather than a closed one,
  // because the class is about what was played from theory.
  book: <path d="M3.2 4.4h4.6c.7 0 1.2.4 1.2 1v8.2c-.3-.5-.8-.8-1.4-.8H3.2zm11.6 0h-4.4c-.7 0-1.2.4-1.2 1v8.2c.3-.5.8-.8 1.4-.8h4.2z" />,
}

/** The Persian name of a class, for the tooltip and the tally. */
export function classLabel(moveClass: string): string {
  return CLASS_LABELS[moveClass as MoveClass] ?? moveClass
}

/** The colour of a class, for the arc chart and the move list. */
export function classColor(moveClass: string): string {
  return CLASS_COLORS[moveClass as MoveClass] ?? CLASS_COLORS.good
}