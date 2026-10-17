'use client'

import { MoveClassIcon, CLASS_COLORS, classLabel } from './move-class-icon'
import { formatEval } from './evaluation-bar'
import type { AnalysisMove, AnalysisPlayer } from '@/lib/chess/analysis/types'

/**
 * The panel that says what happened on the move being looked at.
 *
 * chess.com puts this in a speech bubble next to a mascot. The bubble is kept, the
 * mascot is not: there is no such asset here, and an empty circle drawn to stand in
 * for one would be decoration pretending to be a character. What makes the panel
 * worth reading is not the bubble, it is that it names the mistake and the move that
 * avoided it, and that is plain text.
 *
 * The evaluation swing is shown as a number rather than left to the reader to work
 * out from the bar, because the number is the answer and the bar is the illustration.
 * It is signed from the mover's side: a negative number on White's move means the
 * position got worse for White, which is the only reading of it that means anything
 * while looking at a move rather than at a position.
 */
export function MoveFeedback({
  move,
  turn,
}: {
  /** The move being looked at, or null at the starting position. */
  move: AnalysisMove | null
  /** Whose move it was, which decides the seat the numbers are read from. */
  turn: AnalysisPlayer | null
}) {
  if (!move) {
    return (
      <section
        className="rounded-[6px] border border-[#3a3734] bg-[#262421] p-3.5"
        data-testid="move-feedback"
      >
        <p className="text-sm leading-6 text-[#8f8a84]">
          یک حرکت را از فهرست پایین انتخاب کنید تا تحلیلش همین‌جا باز شود.
        </p>
      </section>
    )
  }

  // The swing from the mover's point of view. Both evaluations arrive from White's
  // side, so Black's move is the mirror image.
  const sign = move.color === 'white' ? 1 : -1
  const swingCp = sign * (move.evalAfterCp - move.evalBeforeCp)
  const moverName = turn?.name ?? (move.color === 'white' ? 'سفید' : 'مشکی')
  const moverEstimatedElo = turn?.estimatedElo ?? null

  return (
    <section
      className="rounded-[6px] border border-[#3a3734] bg-[#262421] p-3.5"
      data-testid="move-feedback"
    >
      <div className="flex items-center gap-3">
        <MoveClassIcon moveClass={move.class as never} size={28} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2 text-base font-bold text-[#f0f0f0]">
            <span>{classLabel(move.class)}</span>
            {/* The move number as it is written on a score sheet. The ply was shown
                here before, so a twenty-five move game announced "49." and the reader
                had no way to place it. */}
            <span className="text-sm font-normal text-[#8f8a84]">
              {Math.ceil(move.ply / 2)}.
              {move.color === 'white' ? ' سفید' : ' مشکی'} · {move.san}
            </span>
          </p>
          <p className="mt-1 text-sm leading-5 text-[#b9b5ae]">
            {describe(move, moverName, moverEstimatedElo)}
          </p>
        </div>
        <span
          dir="ltr"
          className="shrink-0 font-mono text-base font-semibold tabular-nums"
          style={{ color: swingCp < 0 ? CLASS_COLORS.blunder : CLASS_COLORS.best }}
          title="تغییر ارزیابی این حرکت"
        >
          {formatSwing(swingCp)}
        </span>
      </div>

      {move.bestMoveSan ? (
        <p className="mt-3 rounded-[4px] bg-[#1f1d1b] px-3 py-2 text-sm leading-5 text-[#b9b5ae]">
          بهترین حرکت موتور:{' '}
          <span className="font-mono font-bold text-[#f0f0f0]" dir="ltr">
            {move.bestMoveSan}
          </span>{' '}
          {/* The cost is dropped when it is zero. A move the engine ranked second on the
              same evaluation is no worse than its first choice, and "0 centipawns"
              beside a suggestion reads as the suggestion having been ignored. */}
          {move.cpLoss > 0 ? (
            <span className="text-[#7e766f]">
              ({Math.round(move.cpLoss)} سانتی‌پاون اختلاف)
            </span>
          ) : (
            <span className="text-[#7e766f]">(به اندازه همان حرکت، بدون اختلاف)</span>
          )}
        </p>
      ) : null}

      {move.note ? (
        <p className="mt-2 rounded-[4px] bg-[#1f1d1b] px-3 py-2 text-sm leading-5 text-[#b9b5ae]">
          {move.note}
        </p>
      ) : null}

      <p className="mt-3 text-xs text-[#7e766f]">
        ارزیابی پیش از حرکت <span dir="ltr">{formatEval(move.evalBeforeCp)}</span> و پس از آن{' '}
        <span dir="ltr">{formatEval(move.evalAfterCp)}</span>
      </p>
    </section>
  )
}

/**
 * A signed evaluation, in the one direction it is meant to be read.
 *
 * Pinned left to right because a Persian line puts a minus sign at the right-hand
 * end of the number, so "-0.05" renders as "0.05-" and reads as a positive swing
 * with a stray mark. The minus is written as U+2212 rather than a hyphen for the
 * same reason a minus is used at all: it is a sign, not a dash, and at this size the
 * hyphen is short enough to read as one.
 */
function formatSwing(cp: number): string {
  const pawns = cp / 100
  if (Math.abs(pawns) >= 100) return '#'
  const sign = pawns > 0 ? '+' : pawns < 0 ? '−' : ''
  return `${sign}${Math.abs(pawns).toFixed(2)}`
}

/**
 * A sentence about the move, in the mover's terms.
 *
 * Written rather than assembled from templates where it can be, because a review
 * that says "اشتباه" and nothing else tells a player nothing they can act on. The
 * engine's own preference is the one piece of concrete advice available, so it is
 * named whenever it differs from the move played.
 */
function describe(
  move: AnalysisMove,
  moverName: string,
  estimatedElo: number | null
): string {
  const level =
    estimatedElo === null
      ? ''
      : ` (سطح تخمینی این بازی: ${estimatedElo})`

  switch (move.class) {
    case 'brilliant':
      return `${moverName} یک قربانی مطمئن پیدا کرد. این حرکت در بهترین انتخاب‌های موتور است.`
    case 'great':
      return `${moverName} موقعیت را کاملاً برگرداند یا برد. این حرکت در بهترین انتخاب موتور است.`
    case 'best':
      return `${moverName} بهترین حرکت ممکن را زد.${level}`
    case 'excellent':
      return `${moverName} حرکت بسیار خوبی زد و عملاً چیزی از دست نداد.${level}`
    case 'good':
      return `${moverName} حرکت خوبی زد، هرچند کمی از بهترین فاصله داشت.`
    case 'book':
      return `این حرکت از کتاب بازی است و در هر بازی‌ای تقریباً یکسان بازی می‌شود.`
    case 'inaccuracy':
      return `${moverName} کمی دقت را از دست داد؛ حرکت بهتری وجود داشت.`
    case 'mistake':
      return `${moverName} اشتباه کرد و موقعیت را واقعاً بدتر کرد.`
    case 'blunder':
      return `${moverName} فاحش اشتباه کرد و عملاً بازی را به حریف سپرد.`
    default:
      return `${moverName} این حرکت را بازی کرد.`
  }
}