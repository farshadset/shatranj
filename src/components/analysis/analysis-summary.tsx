'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'

import { CLASS_LABELS } from '@/lib/chess/anti-cheat/review'
import { PlayerAvatar } from '@/components/chess/player-strip'
import { MoveClassIcon, TALLY_ORDER, classColor } from './move-class-icon'
import type { AnalysisMove, AnalysisPlayer } from '@/lib/chess/analysis/types'

/**
 * The columns both panels are laid out on.
 *
 * The players, their accuracy and the tally of their moves are three rows of one table
 * split across two boxes, and a count only reads as "this player's" if it stands under
 * the portrait that names them. That holds only if all three are on the same columns and
 * the same padding, so the template is named once here rather than written into each
 * panel and left to drift:
 *
 *   label · slack · White · badge · Black
 *
 * The label column is a width of its own rather than a flexible one, because a flexible
 * one in a panel this narrow hands the class name less room than the word needs and the
 * name is then cut off — «درخشان» is not half a word, and a class whose label reads as
 * «درخشـ…» is a class the page can no longer name. Fixed, it also gives every row the
 * same left edge whatever the length of its label, which is what keeps the two columns of
 * figures in the tally standing under the two portraits in the panel above them.
 *
 * The badge column between the two players is what the tally puts its class badge in —
 * empty in the panel above, so those figures sit under those portraits.
 */
const SEAT_COLUMNS =
  'grid grid-cols-[5.5rem_minmax(0,1fr)_4rem_auto_4rem] items-center gap-x-2'
/** The width of the panel's inside, so both panels' columns land in the same places. */
const SEAT_PADDING = 'px-3'

/**
 * The two players and their accuracy, as the reference's overview prints it.
 *
 * Two rows sharing one set of columns: the players with their portraits, and the
 * accuracy underneath them, so each rating sits under the face it belongs to. That is
 * the reference's arrangement and the reason for it — a row of two numbers needs the
 * portraits to say whose they are, and once the portraits are there the ratings belong
 * under them rather than in a separate block that has to say so again.
 *
 * It replaces a card per player, and the cards were saying almost nothing the tally
 * above them does not: the written tally is the same classes and the same counts, and
 * the book moves were that table's own row. Two copies of one fact is a page the reader
 * has to reconcile rather than one that says anything new. One number survives, because
 * it is the one the tally has no column for; what the score was made of is left to the
 * tally, which counts every class and says the same thing in full.
 *
 * The portraits are the room's own rather than new ones drawn here, so a player is the
 * same colour and the same picture in both places, and each rating is printed in its
 * player's own colour the way the reference prints its two rating components. Neither
 * carries a percent sign: the row is labelled, the figure beside the board carries one,
 * and the reference prints the bare number.
 */
export function AccuracyOverview({
  white,
  black,
}: {
  white: AnalysisPlayer
  black: AnalysisPlayer
}) {
  const seats = [white, black]

  return (
    <section
      className="rounded-[4px] bg-[#1E1E1E]"
      data-testid="accuracy-overview"
    >
      {/* One grid for both rows, not one grid per row: a grid sizes its own `auto`
          column, so two stacked grids would give each row the width of its own label and
          every rating would end up under the wrong portrait.

          The two seats are packed against the far end of the panel rather than spread
          across it — a flexible column sits between them and the label, so the gap
          between the two players is the gap between them and nothing else, and whatever
          is left over collects as one empty stretch instead of as distance between the
          two of them. */}
      <div className={`${SEAT_COLUMNS} ${SEAT_PADDING} py-2.5`}>
        <span className="text-sm font-semibold text-[#f0f0f0]">بازیکنان</span>
        <span />
        {seats[0] ? <PlayerCell player={seats[0]} /> : null}
        {/* The badge column of the shared template, empty here: it is what keeps the two
            portraits the same distance apart as the two columns of counts below them. */}
        <span className="w-[22px]" />
        {seats[1] ? <PlayerCell player={seats[1]} /> : null}

        {/* Spanning the label too, so the rule between the rows is one line and not
            three. */}
        <div className="col-span-full my-2 h-px bg-[#3f3b38]" />
        <span className="text-sm font-semibold text-[#f0f0f0]">دقت</span>
        <span />
        {seats[0] ? <AccuracyChip player={seats[0]} /> : null}
        <span className="w-[22px]" />
        {seats[1] ? <AccuracyChip player={seats[1]} /> : null}
      </div>
    </section>
  )
}

/**
 * One seat: the seat's role over the room's own portrait.
 *
 * Named by role rather than by name, because the reader of this page is one of the two
 * players and the page presents itself from White's side: writing "you" over their own
 * portrait says which of the two figures below is theirs without having to read a name
 * and check it against one. The names are not lost — they are the tally's own header
 * directly underneath, and the tooltip on every count.
 *
 * The name is above the portrait rather than beside it because that is the order the
 * reference prints them in, and because a seat name this long has nowhere to go beside a
 * portrait without being cut off.
 */
function PlayerCell({ player }: { player: AnalysisPlayer }) {
  return (
    // Filling the column rather than a width of its own, so the portrait stands exactly
    // where the count under it stands. A width here would put the two out of line as
    // soon as the two were not the same size.
    <div className="flex min-w-0 flex-col items-center gap-1.5">
      <span className="max-w-full truncate text-base font-semibold text-[#f0f0f0]">
        {player.color === 'white' ? 'شما' : 'حریف'}
      </span>
      <PlayerAvatar
        name={player.name}
        playerId={player.playerId}
        isBot={player.isBot}
        botRating={player.botRating}
        size="lg"
      />
    </div>
  )
}

/**
 * One seat's accuracy, as the tile the portrait above it is.
 *
 * The same width as the portrait, the same four pixel corners, the same heavy weight and
 * the same own-colour ground, so the two figures in the column are visibly the same kind
 * of thing about the same person. It is shorter than the portrait rather than square: at
 * a square it read as a second portrait, and a white square with a number in it is a tile
 * of something else. As a wide bar under the portrait it reads as the caption to it.
 *
 * White is printed on white and Black on the panel, which is how the reference tells the
 * two apart without writing either colour down, and the figure is the bare number the
 * reference prints — the row beside it is labelled, and the figure by the board carries
 * the sign.
 */
function AccuracyChip({ player }: { player: AnalysisPlayer }) {
  return (
    <span
      title={`دقت ${player.name}`}
      data-testid={`accuracy-${player.color}`}
      className={[
        'flex h-10 w-16 items-center justify-center justify-self-center rounded-[4px] font-mono text-xl font-bold tabular-nums',
        player.color === 'white'
          ? 'bg-[#f0f0f0] text-[#262421]'
          : 'border border-[#57534e] bg-[#403d39] text-[#f0f0f0]',
      ].join(' ')}
    >
      {player.accuracy === null ? '—' : player.accuracy.toFixed(1)}
    </span>
  )
}

/**
 * How a ply is written when it is named in a sentence.
 *
 * A ply is counted across the whole game, so ply 49 is White's twenty-fifth move and
 * saying "move 49" about a twenty-five move game is simply wrong. The number a player
 * would say out loud is the one written on the score sheet, and the move itself is
 * given as well so it can be found in the list without counting.
 */
export function describePly(move: AnalysisMove): string {
  const number = Math.ceil(move.ply / 2);
  return move.color === "white"
    ? `حرکت ${number}. سفید`
    : `حرکت ${number}. مشکی`;
}

/**
 * The written tally: what each class of move was actually played, by each side.
 *
 * chess.com's table, down to the order and the badge in the middle of the row, and it
 * replaces the three cards this used to be. The cards named one move — the worst, the
 * sloppiest, the best — and a review is not three moves: a game is mostly good moves and
 * mostly ordinary ones, and none of that was on the page. Worse, the best-move card said
 * "بهترین بازی" over a single move when the engine's verdict was a count, so the one
 * number a reader could have checked it against was the one thing not shown.
 *
 * Every number is a count of moves, which is what the engine actually returns per player,
 * and each row keeps the class's own colour so it can be matched to the same move in the
 * list below by eye.
 *
 * The counts are buttons and the labels are not: a count is a place you can go — the
 * first move of that class by that side — and a label is a name.
 */
export function AnalysisTakeaways({
  whiteMoves,
  blackMoves,
  white,
  black,
  onSelectPly,
}: {
  whiteMoves: AnalysisMove[]
  blackMoves: AnalysisMove[]
  white: AnalysisPlayer
  black: AnalysisPlayer
  onSelectPly: (ply: number) => void
}) {
  /**
   * Whether the classes nobody played are shown as well.
   *
   * A row of two zeroes is the reference's own idea of what to leave out: a game is
   * mostly good moves and mostly ordinary ones, so printing nine rows to say that four
   * of them are empty is a page the reader has to read past. The ones that happened are
   * left, and the rest are a press of the chevron away rather than gone — a reader who
   * wants to confirm that nothing was missed can still see that nothing was.
   */
  const [expanded, setExpanded] = useState(false)

  /** The first move of a class by one side, which is what a count of them links to. */
  const firstOf = (moves: AnalysisMove[], moveClass: string) =>
    moves.find((move) => move.class === moveClass) ?? null

  const scored = TALLY_ORDER.reduce(
    (total, moveClass) => total + white.counts[moveClass] + black.counts[moveClass],
    0,
  )

  /** Both sides' count of a class, which is what decides whether the row has anything. */
  const total = (moveClass: (typeof TALLY_ORDER)[number]) =>
    white.counts[moveClass] + black.counts[moveClass]

  /** How many classes are being kept out of the table until it is opened. */
  const hidden = TALLY_ORDER.filter((moveClass) => total(moveClass) === 0).length

  return (
    <section
      className="overflow-hidden rounded-[4px] bg-[#1E1E1E]"
      data-testid="analysis-takeaways"
    >
      {scored === 0 ? (
        <p className="px-3 py-2 text-xs text-[#8f8a84]">هیچ حرکتی برای امتیازدهی نبود.</p>
      ) : (
        <>
          {TALLY_ORDER.map((moveClass) => {
            const color = classColor(moveClass)
            const whiteFirst = firstOf(whiteMoves, moveClass);
            const blackFirst = firstOf(blackMoves, moveClass);
            const count = total(moveClass)
            /* Only the rows that can actually close are animated.
             *
             * Every row stays in the document and is opened or closed by the height of
             * its own row, because a row that is added to the list appears at full size
             * and the panel grows in one step under the reader's hand — a jump, not a
             * movement. A row nobody played is the only row whose height ever changes,
             * so it is the only row that pays for a transition: nine of them running
             * their own height at once is nine layouts a frame, and a table that is
             * moving once should not cost that. Nothing fades with them either — the
             * clipping is the whole of the effect, and a cross-fade over a growing box
             * reads as the rows arriving late rather than as the table opening. */
            const collapsible = count === 0
            const shown = expanded || count > 0
            return (
              <div
                key={moveClass}
                aria-hidden={shown ? undefined : true}
                className={[
                  'grid',
                  collapsible
                    ? 'transition-[grid-template-rows] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none'
                    : '',
                  shown ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
                ].join(' ')}
              >
                <div className="overflow-hidden">
                  <div className={`${SEAT_COLUMNS} ${SEAT_PADDING} py-1.5`}>
                    <span className="whitespace-nowrap text-sm font-semibold text-[#f0f0f0]">
                      {CLASS_LABELS[moveClass]}
                    </span>
                    <span />
                    {whiteFirst === null ? (
                      <span className="text-center font-mono text-sm font-bold tabular-nums" style={{ color }}>
                        {white.counts[moveClass]}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectPly(whiteFirst.ply)}
                        title={`${white.name} — ${describePly(whiteFirst)}`}
                        className="rounded-[4px] text-center font-mono text-sm font-bold tabular-nums transition-colors hover:bg-[#403d39]"
                        style={{ color }}
                      >
                        {white.counts[moveClass]}
                      </button>
                    )}
                    <MoveClassIcon moveClass={moveClass} size={22} />
                    {blackFirst === null ? (
                      <span className="text-center font-mono text-sm font-bold tabular-nums" style={{ color }}>
                        {black.counts[moveClass]}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectPly(blackFirst.ply)}
                        title={`${black.name} — ${describePly(blackFirst)}`}
                        className="rounded-[4px] text-center font-mono text-sm font-bold tabular-nums transition-colors hover:bg-[#403d39]"
                        style={{ color }}
                      >
                        {black.counts[moveClass]}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )
          })}

          {/* The reference's own chevron, under the table it belongs to. It is the only
              thing on the page that says there is more here, which is why it is a button
              with a name rather than a hint in the margin. */}
          {hidden > 0 || expanded ? (
            <div className="flex justify-center py-1.5">
              <button
                type="button"
                onClick={() => setExpanded((value) => !value)}
                aria-expanded={expanded}
                aria-label={expanded ? 'پنهان‌کردن موارد بدون حرکت' : 'نمایش همه موارد'}
                title={expanded ? 'پنهان‌کردن موارد بدون حرکت' : 'نمایش همه موارد'}
                data-testid="analysis-takeaways-toggle"
                className="flex h-10 w-10 items-center justify-center rounded-[4px] text-[#b9b5ae] transition-colors hover:text-[#f0f0f0]"
              >
                <ChevronDown
                  className={`h-6 w-6 transition-transform ${expanded ? 'rotate-180' : ''}`}
                />
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
