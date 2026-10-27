'use client'

import { useMemo } from 'react'

import { pieceImagesFor } from '@/lib/chess/piece-skins'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'
import type { PlayerColor } from '@/lib/chess/types'

/** One move of the line, as the history needs to show it. */
export interface HistoryPly {
  san: string
  color: PlayerColor
  /** The move number a score sheet would write for it. */
  moveNumber: number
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

interface HistoryCellProps {
  ply?: HistoryPly
  index?: number
  active: boolean
  onSelect: (ply: number) => void
}

/**
 * One move in the score sheet, drawn the way the room's move list draws it: the piece
 * that moved, then its notation, left to right even on the right-to-left page.
 */
function HistoryCell({ ply, index, active, onSelect }: HistoryCellProps) {
  const { skinId } = usePieceSkin()
  const pieceImages = useMemo(() => pieceImagesFor(skinId), [skinId])

  if (!ply || index === undefined) return <span aria-hidden="true" />

  return (
    <button
      type="button"
      dir="ltr"
      onClick={() => onSelect(index + 1)}
      aria-current={active ? 'true' : undefined}
      data-testid={`learn-history-row-${index}`}
      className={[
        'flex items-center gap-1.5 rounded-[3px] px-2 py-[3px] text-sm leading-6 transition-colors',
        active
          ? 'bg-[#403d39] text-[#f0f0f0]'
          : 'text-[#b9b5ae] hover:bg-[#403d39] hover:text-[#f0f0f0]',
      ].join(' ')}
    >
      <img
        src={pieceImages[ply.piece]}
        alt=""
        aria-hidden="true"
        className="h-[18px] w-[18px] shrink-0"
        style={
          ply.piece.startsWith('b')
            ? {
                filter:
                  'drop-shadow(-0.5px -0.5px 0 white) drop-shadow(0.5px -0.5px 0 white) drop-shadow(-0.5px 0.5px 0 white) drop-shadow(0.5px 0.5px 0 white)',
              }
            : undefined
        }
      />
      <span className="font-semibold">{ply.san}</span>
    </button>
  )
}

/**
 * The line so far, beside the board.
 *
 * A score sheet rather than a list of moves: two columns, one per side, so a round reads
 * as the pair it is instead of two rows apart. The columns are also what the room's move
 * list uses, so a reader moving between a game and a lesson finds the same shape in the
 * same place. Every cell is a place they can jump back to, which is the thing a list of
 * moves is actually for.
 */
export function LessonHistory({ plies, furthest, activePly, onSelect }: LessonHistoryProps) {
  const reached = plies.slice(0, furthest)

  const rounds: Array<{
    number: number
    white?: { ply: HistoryPly; index: number }
    black?: { ply: HistoryPly; index: number }
  }> = []
  reached.forEach((ply, index) => {
    let round = rounds.find((entry) => entry.number === ply.moveNumber)
    if (!round) {
      round = { number: ply.moveNumber }
      rounds.push(round)
    }
    round[ply.color] = { ply, index }
  })

  return (
    <section
      className="flex w-full flex-col overflow-hidden bg-[#1e1e1e] lg:h-full lg:min-h-0"
      data-testid="learn-history"
    >
      <h2 className="sr-only">تاریخچه‌ی بازی</h2>

      {reached.length === 0 ? (
        <div className="px-3 py-4 text-center text-sm text-[#7e766f]" data-testid="learn-history-empty">
          هنوز حرکتی انجام نشده.
        </div>
      ) : (
        <>
          <div
            className="grid shrink-0 grid-cols-[26px_1fr_1fr] gap-x-1 px-1 pb-1 pt-2 text-[11px] text-[#7e766f]"
            data-testid="learn-history-columns"
          >
            <span />
            <span className="px-2 text-left">سفید</span>
            <span className="px-2 text-left">سیاه</span>
          </div>

          <div
            className="max-h-[38vh] overflow-y-auto px-1 pb-1 lg:max-h-none lg:min-h-0 lg:flex-1"
            data-testid="learn-history-rows"
          >
            {rounds.map((round) => (
              <div
                key={round.number}
                className="grid grid-cols-[26px_1fr_1fr] items-center gap-x-1"
              >
                <span className="pl-2 text-right text-[#7e766f]">{round.number}.</span>
                <HistoryCell
                  ply={round.white?.ply}
                  index={round.white?.index}
                  active={round.white?.index === activePly - 1}
                  onSelect={onSelect}
                />
                <HistoryCell
                  ply={round.black?.ply}
                  index={round.black?.index}
                  active={round.black?.index === activePly - 1}
                  onSelect={onSelect}
                />
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
