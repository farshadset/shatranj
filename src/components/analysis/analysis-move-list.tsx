'use client'

import { pieceImagesFor } from '@/lib/chess/piece-skins'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'
import { useEffect, useRef } from 'react'

import { MoveClassIcon, classLabel } from './move-class-icon'
import { EvaluationStrip } from './evaluation-bar'
import type { AnalysisMove } from '@/lib/chess/analysis/types'


/**
 * The move list of a review.
 *
 * The same list the room shows, with two things added because this is a review
 * rather than a record: each move carries the badge for how well it was played, and
 * each can be clicked to send the board there.
 *
 * The evaluation used to be a third addition, printed as a figure in pawns. It is a
 * small bar now, which is what the reference draws and what the column is actually for:
 * the reader scanning the list wants to see where the game turned, and a column of
 * six-character numbers hides that where a shape shows it at a glance.
 *
 * Moves are paired by number, as a score sheet reads: one number, White's move and then
 * Black's, with the pair split down the middle by a rule.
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
  const scrollerRef = useRef<HTMLDivElement | null>(null)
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
    // The list's own scroll box and nothing else.
    //
    // `scrollIntoView` walks up and scrolls every scrollable ancestor it finds, the
    // window included, so pressing «next» dragged the whole page: the board slid up or
    // down under the reader on every move while they were reading the position. A page
    // that moves on its own while it is being read has to be found again afterwards.
    // The scroller is moved by the smallest amount that shows the row, by hand, so
    // nothing above this list moves at all.
    const scroller = scrollerRef.current
    const row = activeRef.current
    if (!scroller || !row) return
    const box = scroller.getBoundingClientRect()
    const rowBox = row.getBoundingClientRect()
    const margin = 8
    if (rowBox.top < box.top + margin) {
      scroller.scrollTop -= box.top + margin - rowBox.top
    } else if (rowBox.bottom > box.bottom - margin) {
      scroller.scrollTop += rowBox.bottom - (box.bottom - margin)
    }
  }, [activePly])

  if (moves.length === 0) {
    return (
      <div className="rounded-[4px] bg-[#1E1E1E] px-3 py-4 text-center text-sm text-[#7e766f]">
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
      className="overflow-hidden rounded-[4px] bg-[#1E1E1E] lg:flex lg:min-h-0 lg:flex-1 lg:flex-col"
      data-testid="analysis-move-list"
    >
      {/* Names the two halves before any row is read, which is what the pairing
          otherwise leaves to be inferred from the piece colours. */}
      <div className="flex shrink-0 items-center gap-1 border-b border-[#3f3b38] px-2 py-1.5 text-xs text-[#8f8a84]">
        <span className="w-[20px] shrink-0 text-right">#</span>
        <span className="min-w-0 flex-1">سفید</span>
        <span className="min-w-0 flex-1 border-s border-[#3f3b38] ps-2">مشکی</span>
      </div>

      {/* `relative` so the scroller is the containing block for the text the screen
         reader reads in each row. Those spans are absolutely positioned and 1px, and an
         absolutely positioned box is only clipped by an ancestor it is positioned
         against: with the containing block further up, every one of them reached past
         the bottom of this scroller and past the bottom of the page, and the review grew
         a document 450px taller than the window it was supposed to fill. */}
        <div
          ref={scrollerRef}
          className="relative max-h-[46vh] overflow-y-auto lg:max-h-none lg:min-h-0 lg:flex-1"
        >
        {pairs.map((pair, index) => (
          <div
            key={pair.number}
            className={[
              'flex items-center gap-1 border-b border-[#332f2c] px-2 py-0.5 last:border-b-0',
              // Striped, a shade apart, so a row can be followed across the panel by its
              // own background rather than by a rule under it: two moves of the same
              // colour beside each other are otherwise one grey field. Indexed by pair
              // because the pair is the row.
              index % 2 === 0 ? 'bg-[#1E1E1E]' : 'bg-[#232323]',
            ].join(' ')}
          >
            <span className="w-[20px] shrink-0 text-right text-xs tabular-nums text-[#969493]">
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
                    color === 'black' ? 'border-s border-[#332f2c] ps-2' : '',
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
                  <EvaluationStrip cp={move.evalAfterCp} className="ms-auto" />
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