'use client'

import type { PlayerColor } from '@/lib/chess/types'

/** One move of the line, as the history needs to show it. */
export interface HistoryPly {
  san: string
  color: PlayerColor
  /** The piece that moved, as the image name it is drawn from: `wP`, `bN`. */
  piece: string
}

interface LessonHistoryProps {
  /** Every move of the lesson, in order. */
  plies: HistoryPly[]
  /**
   * How far the reader has got.
   *
   * The list stops here rather than at the end of the line: a lesson that showed the
   * moves that are coming would be giving the answer away, and the point of a reader
   * stepping through a line one move at a time is that the next one is not on the page yet.
   */
  furthest: number
  /** The move the board is showing, so the row can be marked. */
  activePly: number
  /** Jumps the board to that move. */
  onSelect: (ply: number) => void
}

/**
 * The line so far, beside the board.
 *
 * A score sheet rather than a list of moves: the number, the piece that moved drawn beside
 * it, the move, and which side made it — so a reader can find the move they are looking at
 * the same way they would find it on paper. Every row is a place they can jump back to,
 * which is the thing a list of moves is actually for.
 */
export function LessonHistory({ plies, furthest, activePly, onSelect }: LessonHistoryProps) {
  const reached = plies.slice(0, furthest)

  return (
    <section
      className="w-full overflow-hidden rounded-2xl border border-slate-700 bg-slate-900/70"
      data-testid="learn-history"
    >
      <h2 className="border-b border-slate-700 px-3 py-2.5 text-xs font-bold text-slate-300">
        تاریخچه‌ی بازی
      </h2>

      <div className="max-h-[52vh] overflow-y-auto" data-testid="learn-history-rows">
        <button
          type="button"
          onClick={() => onSelect(0)}
          aria-current={activePly === 0 ? 'true' : undefined}
          data-testid="learn-history-row-0"
          className={[
            'flex w-full items-center gap-2 px-3 py-[3px] text-right text-sm leading-6 transition-colors',
            activePly === 0 ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:bg-slate-800',
          ].join(' ')}
        >
          <span className="w-[22px] shrink-0 text-right text-xs text-slate-500">۰.</span>
          <span className="ms-auto shrink-0 text-xs text-slate-500">شروع آموزش</span>
        </button>

        {reached.map((ply, index) => {
          const isActive = activePly === index + 1
          return (
            <button
              key={`${ply.san}-${index}`}
              type="button"
              onClick={() => onSelect(index + 1)}
              aria-current={isActive ? 'true' : undefined}
              data-testid={`learn-history-row-${index + 1}`}
              className={[
                'flex w-full items-center gap-2 px-3 py-[3px] text-right text-sm leading-6 transition-colors',
                isActive
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:bg-slate-800',
              ].join(' ')}
            >
              <span className="w-[22px] shrink-0 text-right text-xs text-slate-500">
                {Math.floor(index / 2) + 1}.
              </span>
              <img
                src={`/chess/pieces/cburnett/${ply.piece}.svg`}
                alt=""
                aria-hidden="true"
                className="h-[18px] w-[18px] shrink-0"
              />
              <span dir="ltr" className="font-semibold">
                {ply.san}
              </span>
              <span className="ms-auto shrink-0 text-xs text-slate-500">
                {ply.color === 'white' ? 'سفید' : 'سیاه'}
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}