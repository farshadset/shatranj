'use client'

import { MoveHistoryEntry } from '@/lib/chess/types'
import { formatClock } from '@/lib/chess/clock-format'
import { pieceImagesFor } from '@/lib/chess/piece-skins'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'
import { useMemo } from 'react'


/**
 * chess.com's clock column.
 *
 * The same formatter the seat clock uses, so a move spent on a correspondence clock
 * reads the way the clock beside the board does rather than as a number of minutes
 * nobody would recognise. Under a minute it gains centiseconds, because at that point
 * the only question left is how long the player has to find a move; above an hour it
 * gains hours, and above a day it gains days, for the same reason.
 */

/**
 * The clock the player who made this move was left on.
 *
 * Read through the piece's colour rather than from an index, because the colour is what
 * says whose clock the cell is about. Zero means the source recorded none.
 */
function clockOf(move: MoveHistoryEntry): number {
  return move.piece.startsWith('w') ? move.whiteTimeMs : move.blackTimeMs
}

/** Whether a move was made by the light pieces. Read off the piece, not off its place in the line. */
const isWhiteMove = (move: MoveHistoryEntry) => move.piece.startsWith('w')

interface MoveCellProps {
  move?: MoveHistoryEntry
  index?: number
  active: boolean
  showClock: boolean
  onSelectMove?: (index: number) => void
}

/**
 * One move: its figurine, its notation, and the clock it left behind.
 *
 * A cell and not a row, because the list is two columns wide — a row is a whole
 * round now, and what a reader wants to click is the move, not the pair it happens
 * to sit beside.
 *
 * Rendered left to right inside the cell even on a right-to-left page: chess
 * notation and clocks are both read left to right, and a cell that flipped with
 * the page would put "Qh4xe1#" back to front.
 */
function MoveCell({ move, index, active, showClock, onSelectMove }: MoveCellProps) {
  // Read here rather than threaded through MoveList: the cell is one per move and the
  // list can hold a hundred, so passing the table down would mean handing it to a
  // hundred components to keep the same set the board is drawing.
  const { skinId } = usePieceSkin()
  // Memoised because there is one cell per move: a hundred of these, and rebuilding the
  // same twelve strings a hundred times on every render is work nobody asked for.
  const PIECE_IMAGES = useMemo(() => pieceImagesFor(skinId), [skinId])
  // An empty half of a round, which a game read one move at a time ends on often.
  // Left blank rather than filled with a dash, which would read as something played.
  if (!move || index === undefined) return <span aria-hidden="true" />

  const clock = showClock ? clockOf(move) : 0

  return (
    <div
      dir="ltr"
      onClick={onSelectMove ? () => onSelectMove(index) : undefined}
      role={onSelectMove ? 'button' : undefined}
      tabIndex={onSelectMove ? 0 : undefined}
      onKeyDown={
        onSelectMove
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onSelectMove(index)
              }
            }
          : undefined
      }
      data-testid={`move-list-row-${index}`}
      // So the cell the board is showing says so to a screen reader and not only in
      // colour. The puzzle's move list already marks its current row this way and this
      // one did not, which left the two lists describing the same thing differently.
      aria-current={active ? 'true' : undefined}
      className={[
        'flex items-center gap-1.5 rounded-[3px] px-2 py-[3px] text-sm leading-6 transition-colors',
        onSelectMove ? 'cursor-pointer' : '',
        active
          ? 'bg-[#403d39] text-[#f0f0f0]'
          : 'text-[#b9b5ae] hover:bg-[#403d39] hover:text-[#f0f0f0]',
      ].join(' ')}
    >
      <img
        src={PIECE_IMAGES[move.piece]}
        alt=""
        aria-hidden="true"
        className="h-[18px] w-[18px] shrink-0"
        style={
          move.piece.startsWith('b')
            ? {
                // The dark set is black ink on a dark square, so on a dark panel it
                // needs the same thin light outline chess.com gives it.
                filter:
                  'drop-shadow(-0.5px -0.5px 0 white) drop-shadow(0.5px -0.5px 0 white) drop-shadow(-0.5px 0.5px 0 white) drop-shadow(0.5px 0.5px 0 white)',
              }
            : undefined
        }
      />
      <span className="font-semibold">{move.san}</span>
      {/*
        A clock reading is shown only when the source recorded one. A finished game
        reopened from a provider's PGN has no per-move clock at all, and printing
        `00.00` down the column would be a number this site measured rather than one
        anybody played.
      */}
      {clock > 0 ? (
        <span className="ms-auto shrink-0 font-mono text-xs tabular-nums text-[#7e766f]">
          {formatClock(clock)}
        </span>
      ) : null}
    </div>
  )
}

interface MoveListProps {
  moves: MoveHistoryEntry[]
  /** Index of the move the board is currently showing, or null when live. */
  activeIndex?: number | null
  onSelectMove?: (index: number) => void
  /**
   * False for a game played without a clock, which is every bot game.
   *
   * The room still stores a time for each move, because the column is not the only
   * reader of it, but a number next to every move would claim the game was timed.
   */
  showClock?: boolean
  /**
   * The colour the list paints itself, so it can be the panel it sits in rather than a
   * second object inside it.
   *
   * The room's sidebar is `#1e1e1e` and its action row sits on it, so the list uses
   * the same colour and reads as one surface rather than a dark box dropped into the
   * panel. Where the panel really is near-black — the personal games list, the
   * analysis page — the default is what it wants, so this is a per-caller choice
   * rather than a change to the list.
   */
  surface?: string
  /**
   * Whether the list takes the whole height of the panel it is in, from lg up.
   *
   * Only for the panels where the list is the last thing in them. The room's sidebar
   * ends at the list, so a list capped at a share of the window left bare panel under
   * it for the length of a game. A panel with controls below the list — the offline
   * board's own quick settings — has the opposite problem: the list grows, the panel
   * does not, and the panel clips what it cannot fit rather than scrolling, so those
   * controls stop being reachable at all.
   */
  fill?: boolean
}

/**
 * The move list beside the board, in chess.com's "figurine" style: two columns, one
 * per side, each move drawn beside the piece that made it with the clock that move
 * left behind tucked after it.
 *
 * The columns are what make a score sheet of a game: one row is a round, and the
 * light pieces' move and the dark pieces' reply are read side by side rather than
 * two rows apart. White sits in the reading-start column, because on a
 * right-to-left page that is the column a reader reaches first, and white is the
 * side that moves first — so the list is read in the order it was played.
 *
 * Which column a move goes in is read off the piece that made it rather than off
 * its place in the line, so a game opened part-way through, or one whose history
 * begins mid-game, still puts each side in its own column.
 */
export function MoveList({
  moves,
  activeIndex = null,
  onSelectMove,
  showClock = true,
  surface = '#1e1e1e',
  fill = false,
}: MoveListProps) {
  // Written as literals rather than an arbitrary value, because Tailwind only
  // emits a class it can see in the source; the same trick `PlayerIdentityBar` uses.
  const surfaceClass =
    surface === '#262421'
      ? 'bg-[#262421]'
      : surface === '#1e1e1e'
        ? 'bg-[#1e1e1e]'
        : `bg-[${surface}]`

  if (moves.length === 0) {
    return (
      <div className="w-full" data-testid="move-list">
        <div className={`${surfaceClass} px-3 py-4 text-center text-sm text-[#7e766f]`}>
          هنوز حرکتی انجام نشده.
        </div>
      </div>
    )
  }

  const rounds: Array<{
    number: number
    white?: { move: MoveHistoryEntry; index: number }
    black?: { move: MoveHistoryEntry; index: number }
  }> = []
  moves.forEach((move, index) => {
    const number = Math.floor(index / 2) + 1
    const round = (rounds[number - 1] ??= { number })
    const slot = isWhiteMove(move) ? 'white' : 'black'
    round[slot] = { move, index }
  })

  return (
    /* A flex column of its own from lg up, so a filling list takes whatever height the
       panel has left rather than standing at `38vh` with bare panel under it.
       `min-h-0` because a flex child will not shrink below its content without it,
       which is what would otherwise push the list out of the panel instead of into a
       scroll. */
    <div
      className={[
        'w-full',
        fill ? 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col' : '',
      ].join(' ')}
      data-testid="move-list"
    >
      <div
        className={[
          'overflow-hidden',
          fill ? 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col' : '',
          surfaceClass,
        ].join(' ')}
      >
        <div
          className="grid shrink-0 grid-cols-[26px_1fr_1fr] gap-x-1 px-1 pb-1 pt-2 text-[11px] text-[#7e766f]"
          data-testid="move-list-columns"
        >
          <span />
          {/* Over the left of each cell, because that is where the figurine is and
              a heading that sits somewhere else in the box labels nothing. The
              cells are left-to-right inside an RTL page, so "left" is the end the
              notation starts at. */}
          <span className="px-2 text-left">سفید</span>
          <span className="px-2 text-left">سیاه</span>
        </div>
        {/* The cap is the phone's, and a filling list's cap off: under the board the
            list competes with it for the window, so it takes a share and the page
            scrolls. Beside the board there is nothing to compete with — the panel is
            the full height of the column — so it takes what is there instead. */}
        <div
          className={[
            'max-h-[38vh] overflow-y-auto px-1 pb-1',
            fill ? 'lg:max-h-none lg:min-h-0 lg:flex-1' : '',
          ].join(' ')}
        >
          {rounds.map((round, index) => (
            <div
              key={round.number}
              className={[
                'grid grid-cols-[26px_1fr_1fr] items-center gap-x-1',
                index % 2 === 0 ? 'bg-[#1E1E1E]' : 'bg-[#232323]',
              ].join(' ')}
            >
              <span className="pl-2 text-right text-[#7e766f]">{round.number}.</span>
              <MoveCell
                move={round.white?.move}
                index={round.white?.index}
                active={round.white?.index === activeIndex}
                showClock={showClock}
                onSelectMove={onSelectMove}
              />
              <MoveCell
                move={round.black?.move}
                index={round.black?.index}
                active={round.black?.index === activeIndex}
                showClock={showClock}
                onSelectMove={onSelectMove}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}