'use client'

import type { PlayerColor } from '@/lib/chess/types'

/**
 * The vertical bar down the side of the board.
 *
 * The bar itself is chess.com's idea, and it is worth understanding why it is
 * drawn the way it is: the fill grows from the centre rather than from the bottom, so
 * a balanced position is a bar split exactly in half and a winning one slides the
 * split upward. A player reads their advantage as "how far past the middle am I",
 * which is the same thing an engine evaluation says, without needing to know what a
 * pawn is worth.
 *
 * The split is compressed rather than linear. A linear bar pinned at one pawn up
 * looks the same at one pawn and at nine, because a mate is not nine times better
 * than a pawn, it is a different kind of result. The curve below spreads the middle
 * of the range out and lets the ends saturate, which is what keeps a winning position
 * visibly winning instead of obviously winning.
 */

/** Where the bar's fill sits for an evaluation in centipawns from White's side. */
export function whiteShareFromCp(cp: number): number {
  // A hundredth of a bar per centipawn at the extremes would put a queen up against
  // the top at depth 8, where most winning positions are.
  const clamped = Math.max(-BAR_CP_RANGE, Math.min(BAR_CP_RANGE, cp))
  // Full or empty at the end of the range, rather than very nearly: the reading stops at
  // ten pawns too, and a bar pinned against the top of the board with a sliver of ground
  // still showing above it is saying something the number beside it is not. The curve
  // can only approach its ends, so the ends are stated rather than approached.
  if (clamped >= BAR_CP_RANGE) return 1
  if (clamped <= -BAR_CP_RANGE) return 0
  // The logistic maps an even position to exactly a half, which is what makes the
  // centre of the bar mean balanced rather than "slightly favouring whoever". Its
  // steepness is chosen against `BAR_CP_RANGE` rather than on its own: the fill is
  // already most of the way up by the time the reading is halfway to its cap, so the
  // middle of the scale is where a reader spends most of a game.
  return 1 / (1 + Math.exp(-clamped / 250))
}

/**
 * How far the bar and its reading go, in centipawns, which is ten pawns.
 *
 * The engine does not stop at this: a position where one side is a queen up with
 * nothing left on the board really is worth twenty or thirty pawns, and it says so. The
 * bar cannot show that, and neither can a reading on top of it — so both stop at the
 * same place rather than the number running on past a scale that has already ended.
 */
const BAR_CP_RANGE = 1000

/**
 * The number a mate score carries, packed into the score itself.
 *
 * The engine reports `score mate N`, where N is plies, and the review keeps a mate as
 * `MATE_CP - N` so that the distance survives being stored, averaged against other
 * scores and sent to the page. Reading it back is the same subtraction, and it is the
 * only place on this page that needs to know that.
 */
const MATE_CP = 10_000

/** An ordinary evaluation never reaches this; a mate always does. */
const MATE_CP_FLOOR = MATE_CP - 999

/**
 * A mate score as the reader is shown it: "M3" for a mate in three, "-M3" for the same
 * against the side being shown, and "#" for a position that is already mate.
 *
 * The plies the engine counts are turned into moves, because "mate in 5" is the phrase
 * everybody says: a mate five plies away is three moves — the mating side's, its
 * opponent's, the mating side's — and a count of plies is a count of half-moves.
 */
function mateLabel(cp: number): string | null {
  if (Math.abs(cp) < MATE_CP_FLOOR) return null;
  const plies = MATE_CP - Math.abs(cp);
  if (plies === 0) return '#'
  return `${cp > 0 ? '' : '-'}M${Math.ceil(plies / 2)}`
}

/** An evaluation as the "+0.42" a player reads, in pawns, within the bar's own range. */
export function formatEval(cp: number): string {
  const mate = mateLabel(cp)
  if (mate !== null) return mate
  const pawns = withinBarRange(cp) / 100
  return `${pawns > 0 ? '+' : pawns < 0 ? '−' : ''}${Math.abs(pawns).toFixed(2)}`
}

/** The whole-number form chess.com shows on a narrow bar, where tenths will not fit. */
export function formatEvalAbbreviated(cp: number): string {
  const mate = mateLabel(cp)
  if (mate !== null) return mate
  const pawns = withinBarRange(cp) / 100
  return `${pawns > 0 ? '' : pawns < 0 ? '-' : ''}${Math.abs(pawns).toFixed(1)}`
}

/** The evaluation pulled back inside `BAR_CP_RANGE`, so the reading never outruns the bar. */
function withinBarRange(cp: number): number {
  return Math.max(-BAR_CP_RANGE, Math.min(BAR_CP_RANGE, cp))
}

/**
 * The same bar, laid down: a horizontal strip for each row of the move list.
 *
 * The reference draws a small bar beside every move instead of printing its evaluation
 * as a number, and a row of six-digit figures is not what a reader scans anyway — the
 * question the column answers is "who is better now, and by how much", which is a shape
 * and not a value. It is the same `whiteShareFromCp` the bar beside the board uses and
 * the same split-from-the-centre idea, turned on its side: even is a strip in two equal
 * halves, and White's share grows towards the right of it while Black's grows left.
 *
 * The exact evaluation is not lost, only not printed: it is the strip's tooltip and it
 * is read out by a screen reader, which is what a column of numbers was for.
 */
/** CSSOM serializes percentages to four decimals, so a longer width fails hydration. */
function shareWidth(share: number): string {
  return `${Number((share * 100).toFixed(4))}%`
}

export function EvaluationStrip({
  cp,
  className = '',
}: {
  /** Centipawns from White's side, or null when the engine has no opinion. */
  cp: number | null
  className?: string
}) {
  const share = cp === null ? 0.5 : whiteShareFromCp(cp)

  return (
    <div
      className={`relative h-[6px] w-[38px] shrink-0 overflow-hidden rounded-[2px] bg-[#4a4744] ${className}`}
      title={cp === null ? 'ارزیابی نامشخص' : `ارزیابی موتور پس از این حرکت: ${formatEval(cp)}`}
      dir="ltr"
    >
      <div
        className="absolute inset-y-0 right-0 bg-[#f0f0f0]"
        style={{ width: shareWidth(share) }}
      />
      {/* Black's share is the track showing through, so only White's is drawn and the
          two always tile the strip exactly. Anchored to the right rather than the left
          because this page is right to left: the white end of the strip is then the same
          edge as the white end of the board, and a reader does not have to remember which
          way round the page goes to know whose advantage they are looking at. */}
      <span className="sr-only">
        {cp === null ? 'ارزیابی نامشخص' : `ارزیابی موتور پس از این حرکت: ${formatEval(cp)}`}
      </span>
    </div>
  )
}

export function EvaluationBar({
  cp,
  className = '',
  showNeutralWhenUnknown = true,
  perspective = 'white',
}: {
  /** Centipawns from White's side. Null when the engine has no opinion. */
  cp: number | null
  className?: string
  /**
   * Whether an unknown evaluation draws as an even bar.
   *
   * Half white is itself an opinion, and a bar with no reading has none. The live game
   * turns this off before the engine's first answer: the starting position is not a
   * draw, and the neutral fill used to flash there and then slide to the real value.
   */
  showNeutralWhenUnknown?: boolean
  /**
   * The side at the bottom of the board beside this bar.
   *
   * White's fill always grows from White's side, so turning the board round has to turn
   * the bar round too: otherwise a black-perspective reader sees the light half under
   * their own pieces even when White is winning.
   */
  perspective?: PlayerColor
}) {
  const share =
    cp === null ? (showNeutralWhenUnknown ? 0.5 : 0) : whiteShareFromCp(cp)

  return (
// The clip lives on the inner fill layer rather than on the outer box. The bar's label
    // ("+0.3", "-1.2") is wider than any usable bar at a legible size, so clipping the
    // whole thing sheared the digits off. Only the fill needs rounding; the label is
    // held against the bar's board-side edge and allowed to sit proud of it, which is
    // how a real eval readout behaves.
    //
    // The width is the caller's. The bar is as wide as whatever it is measuring against
    // — the leftover room beside the board on a wide window, its own narrow strip on a
    // phone — and a width set here would be a second opinion about a measurement the
    // layout has already made.
    <div
      className={`relative shrink-0 rounded-l-[3px] bg-[#403d39] ${className}`}
      data-testid="evaluation-bar"
      dir="ltr"
    >
      {/* White's half. Anchored to White's side of the board and sized as a share of
          the full bar, so the boundary between the two halves is the line that moves. */}
      <div className="absolute inset-0 overflow-hidden rounded-l-[3px]">
        <div
          className={`absolute inset-x-0 ${perspective === 'white' ? 'bottom-0' : 'top-0'} bg-[#f0f0f0] transition-[height] duration-200`}
          style={{ height: shareWidth(share) }}
        />
        {/* The centre line. Present only because it is the bar's zero, and a bar with
            no visible zero gives nothing to measure the fill against. */}
        <div className="absolute inset-x-0 top-1/2 h-px bg-[#262421]/70" />
      </div>
      {/* Centred on the bar and allowed to sit proud of it on either side, because the bar
          is 20px and the reading is a signed number like "-3.5" — set at a size that
          fits inside those 20px rather than at the page's body size, which made the
          number the widest thing on the bar and the bar look like a label with a line
          drawn through it. Held at the top, where the reading is found: a number half
          way up a bar whose fill moves describes a position the reader is not in. */}
      {/*
          The colour is not chosen. `mix-blend-mode: difference` with white text reads
          the backdrop and inverts against it: over the dark ground it comes out light,
          over White's fill it comes out near black, which is what the number needs to do
          once the fill has grown past the top of the bar. Deciding it in JavaScript would
          mean knowing where the fill's edge is in pixels, and the bar's height is the
          board's height — the boundary sits at a different fraction of the bar on every
          screen. The blend is exact at whatever height it lands on, and it moves with
          the fill's transition instead of snapping when a threshold is crossed. */}
      <span
        className="absolute left-1/2 top-1 w-max -translate-x-1/2 text-[10px] font-semibold leading-3 text-white"
        style={{ mixBlendMode: 'difference' }}
      >
        {cp === null ? '' : formatEvalAbbreviated(cp)}
      </span>
    </div>
  )
}