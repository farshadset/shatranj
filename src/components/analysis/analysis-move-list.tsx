'use client'

import { pieceImagesFor } from '@/lib/chess/piece-skins'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'
import { useEffect, useRef } from 'react'

import { MoveClassIcon, classLabel } from './move-class-icon'
import { formatEval } from './evaluation-bar'
import type { AnalysisMove } from '@/lib/chess/analysis/types'


/**
 * The move list of a review.
 *
 * The same list the room shows, with three things added because this is a review
 * rather than a record: each move carries the badge for how well it was played, each
 * carries the evaluation the move left behind, and each can be clicked to send the
 * board there.
 *
 * The evaluation column is the reason the rows are not paired. A score sheet puts two
 * moves on one line, which is compact and unreadable the moment each of them has its
 * own badge and its own number: chess.com's review list is one move per row for
 * exactly that reason, and it is what this follows.
 */
export function AnalysisMoveList({
  moves,
  activePly,
  onSelectPly,
}: {
  /** Every move in the game, interleaved and in the order played. */
  moves: AnalysisMove[]
  activePly: number | null
  onSelectPly: (ply: number) => void
}) {
  // The same set the board was reviewed in, so the list beside it is not quoting a game
  // drawn in different pieces.
  const { skinId } = usePieceSkin()
  const PIECE_IMAGES = pieceImagesFor(skinId)

  const activeRef = useRef<HTMLDivElement | null>(null)
  // The first render is the page opening on the last move, and the list has not been
  // scrolled by anyone yet. Scrolling then would slice the top row off for a reader
  // who had done nothing, so the first active ply is skipped and every later one is
  // followed.
  const hasFollowed = useRef(false)

  useEffect(() => {
    if (activePly === null) return
    if (!hasFollowed.current) {
      hasFollowed.current = true
      return
    }
    activeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [activePly])

  if (moves.length === 0) {
    return (
      <div className="rounded-[4px] bg-[#262421] px-3 py-4 text-center text-sm text-[#7e766f]">
        این بازی هیچ حرکتی ندارد.
      </div>
    )
  }

  // Paired up, because that is how a game is read: one number, White's move and then
  // Black's. One row per ply doubled the length of the list and asked the reader to
  // work out which half of a pair they were looking at, since nothing on the row said.
  const pairs: Array<{ number: number; white?: AnalysisMove; black?: AnalysisMove }> = []
  for (const move of moves) {
    const number = Math.ceil(move.ply / 2)
    let pair = pairs.find((entry) => entry.number === number)
    if (!pair) {
      pair = { number }
      pairs.push(pair)
    }
    if (move.color === 'white') pair.white = move
    else pair.black = move
  }

  const cell =
    'flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-[4px] px-1.5 py-[3px] text-left transition-colors'
  const idle = 'text-[#b9b5ae] hover:bg-[#403d39] hover:text-[#f0f0f0]'

  return (
    <div
      className="overflow-hidden rounded-[6px] border border-[#3a3734] bg-[#262421]"
      data-testid="analysis-move-list"
    >
      {/* Names the two halves before any row is read, which is what the pairing
          otherwise leaves to be inferred from the piece colours. */}
      <div className="flex items-center gap-1 border-b border-[#3a3734] px-2 py-1.5 text-xs text-[#8f8a84]">
        <span className="w-[20px] shrink-0 text-right">#</span>
        <span className="min-w-0 flex-1">سفید</span>
        <span className="min-w-0 flex-1 border-s border-[#3a3734] ps-2">مشکی</span>
      </div>

      <div className="max-h-[46vh] overflow-y-auto">
        {pairs.map((pair) => (
          <div
            key={pair.number}
            className="flex items-center gap-1 border-b border-[#2c2a27] px-2 py-0.5 last:border-b-0"
          >
            <span className="w-[20px] shrink-0 text-right text-xs tabular-nums text-[#7e766f]">
              {pair.number}.
            </span>

            {(['white', 'black'] as const).map((color) => {
              const move = pair[color]
              if (!move) {
                return <span key={color} className="min-w-0 flex-1 px-1.5 py-[3px]" />
              }
              const isActive = activePly === move.ply
              return (
                <div
                  key={color}
                  ref={isActive ? activeRef : undefined}
                  dir="ltr"
                  role="button"
                  tabIndex={0}
                  aria-current={isActive ? 'true' : undefined}
                  data-testid={`analysis-move-${move.ply}`}
                  data-move-class={move.class}
                  onClick={() => onSelectPly(move.ply)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onSelectPly(move.ply)
                    }
                  }}
                  className={[
                    cell,
                    color === 'black' ? 'border-s border-[#2c2a27] ps-2' : '',
                    isActive ? 'bg-[#403d39] text-[#f0f0f0]' : idle,
                  ].join(' ')}
                >
                  <img
                    src={PIECE_IMAGES[move.piece] ?? PIECE_IMAGES.wp}
                    alt=""
                    aria-hidden="true"
                    className="h-[17px] w-[17px] shrink-0"
                    style={
                      move.piece.startsWith('b')
                        ? {
                            // The dark set is black ink, so on a dark panel it needs the
                            // thin light outline the room's list gives it.
                            filter:
                              'drop-shadow(-0.5px -0.5px 0 white) drop-shadow(0.5px -0.5px 0 white) drop-shadow(-0.5px 0.5px 0 white) drop-shadow(0.5px 0.5px 0 white)',
                          }
                        : undefined
                    }
                  />
                  <span className="shrink-0 text-sm font-semibold">{move.san}</span>
                  <MoveClassIcon moveClass={move.class as never} size={14} />
                  <span
                    className="ms-auto shrink-0 font-mono text-xs tabular-nums text-[#7e766f]"
                    title="زمان فکر کردن"
                  >
                    {formatThinkTime(move.thinkMs)}
                  </span>
                  <span
                    className="w-[38px] shrink-0 text-right font-mono text-xs tabular-nums"
                    title="ارزیابی موتور پس از این حرکت"
                  >
                    {formatEval(move.evalAfterCp)}
                  </span>
                  <span className="sr-only">{classLabel(move.class)}</span>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * How long a move took, the way chess.com writes it in the review list.
 *
 * Seconds with one decimal below a minute and minutes above, because the question a
 * reader is answering changes: under a minute it is "did they think at all", above
 * it the tenths are noise and the minutes are the number that matters.
 */
function formatThinkTime(ms: number): string {
  const seconds = Math.max(0, ms) / 1000
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
}