'use client'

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
  // the top at depth 8, where most winning positions are. Four hundred is about
  // where a full board advantage stops being distinguishable from a mate on a bar
  // this narrow.
  const clamped = Math.max(-4000, Math.min(4000, cp))
  // The logistic maps an even position to exactly a half, which is what makes the
  // centre of the bar mean balanced rather than "slightly favouring whoever".
  return 1 / (1 + Math.exp(-clamped / 400))
}

/** An evaluation as the "+0.42" a player reads, in pawns. */
export function formatEval(cp: number): string {
  const pawns = cp / 100
  if (Math.abs(pawns) >= 100) return '#'
  return `${pawns > 0 ? '+' : pawns < 0 ? '−' : ''}${Math.abs(pawns).toFixed(2)}`
}

/** The whole-number form chess.com shows on a narrow bar, where tenths will not fit. */
export function formatEvalAbbreviated(cp: number): string {
  const pawns = cp / 100
  if (Math.abs(pawns) >= 100) return '#'
  return `${pawns > 0 ? '' : pawns < 0 ? '-' : ''}${Math.abs(pawns).toFixed(1)}`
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
        style={{ width: `${share * 100}%` }}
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
}: {
  /** Centipawns from White's side. Null when the engine has no opinion. */
  cp: number | null
  className?: string
}) {
  const share = cp === null ? 0.5 : whiteShareFromCp(cp)

  return (
    // The clip lives on the inner fill layer rather than on the outer box. The bar is
    // 14px wide but its label ("+0.3", "-1.2") is wider than that at any legible size,
    // so clipping the whole thing sheared the digits off. Only the fill needs rounding;
    // the label is centred on the bar and allowed to sit proud of it, which is how a
    // real eval readout behaves.
    <div
      className={`relative w-[14px] shrink-0 rounded-[3px] bg-[#403d39] ${className}`}
      data-testid="evaluation-bar"
      dir="ltr"
    >
      {/* White's half. Anchored to the bottom and sized as a share of the full bar,
          so the boundary between the two halves is the line that moves. */}
      <div className="absolute inset-0 overflow-hidden rounded-[3px]">
        <div
          className="absolute inset-x-0 bottom-0 bg-[#f0f0f0] transition-[height] duration-200"
          style={{ height: `${share * 100}%` }}
        />
        {/* The centre line. Present only because it is the bar's zero, and a bar with
            no visible zero gives nothing to measure the fill against. */}
        <div className="absolute inset-x-0 top-1/2 h-px bg-[#262421]/70" />
      </div>
      {/* Half-width, so the text overflows symmetrically either side of the 14px bar
          and reads centred on it instead of being cut at the bar's edges. */}
      <span
        className="absolute inset-y-0 left-1/2 w-max -translate-x-1/2 self-center text-xs font-semibold leading-3 text-[#f0f0f0]"
        style={{ textShadow: '0 1px 2px rgba(0,0,0,0.9)', top: 4 }}
      >
        {cp === null ? '' : formatEvalAbbreviated(cp)}
      </span>
    </div>
  )
}