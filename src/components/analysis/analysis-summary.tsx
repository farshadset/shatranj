'use client'

import { CLASS_LABELS } from '@/lib/chess/anti-cheat/review'
import { MoveClassIcon, SUMMARY_ORDER, classColor } from './move-class-icon'
import type { AnalysisMove, AnalysisPlayer } from '@/lib/chess/analysis/types'

/**
 * A player's accuracy and what it was made of.
 *
 * The score leads and the evidence follows it: the number is the share of winning
 * chances a player kept, and the bar beneath is where that share went. A reader can
 * check one against the other at a glance — 62% with an almost entirely green bar would
 * be a scoring bug — and that check is impossible with the number alone.
 *
 * The tally underneath is written out rather than left as a row of coloured discs. Six
 * discs in six shades of green and orange is a puzzle rather than a summary: it asks
 * the reader to learn which hue means which and hold that mapping while looking. Naming
 * them costs a few lines and turns the same information into something read rather than
 * decoded.
 *
 * The colours stay, because they are what let a reader find the same move in the list
 * below by eye. The words are there for the reader who cannot rely on hue.
 */
export function PlayerAccuracy({
  player,
  color,
}: {
  player: AnalysisPlayer
  color: 'white' | 'black'
}) {
  const segments = SUMMARY_ORDER.filter(
    (moveClass) => moveClass !== 'book' && player.counts[moveClass] > 0
  )
  const scored = segments.reduce((total, moveClass) => total + player.counts[moveClass], 0)
  const bookMoves = player.counts.book

  return (
    <section
      className="rounded-[6px] border border-[#3a3734] bg-[#262421] p-3.5"
      data-testid={`accuracy-${color}`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-[#f0f0f0]">
            {player.name}
          </span>
          <span className="block text-xs text-[#8f8a84]">
            {color === 'white' ? 'بازیکن سفید' : 'بازیکن سیاه'}
          </span>
        </span>
        <span className="shrink-0 text-left">
          <span className="block font-mono text-2xl font-bold leading-none tabular-nums text-[#f0f0f0]">
            {player.accuracy === null ? '—' : `${player.accuracy.toFixed(1)}%`}
          </span>
          <span className="block text-xs text-[#8f8a84]">دقت</span>
        </span>
      </div>

      {/* Widths are shares of the moves that were actually scored, so a player with
          twenty scored moves and one with fifty are both drawn across the full width
          and the two can be compared by eye. */}
      {scored > 0 ? (
        <div className="mt-3 flex h-[7px] w-full overflow-hidden rounded-full bg-[#1f1d1b]">
          {segments.map((moveClass) => (
            <div
              key={moveClass}
              className="h-full"
              style={{
                width: `${(player.counts[moveClass] / scored) * 100}%`,
                backgroundColor: classColor(moveClass),
              }}
            />
          ))}
        </div>
      ) : null}

      {scored > 0 ? (
        <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5">
          {segments.map((moveClass) => (
            <li key={moveClass} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: classColor(moveClass) }}
              />
              <span className="min-w-0 flex-1 truncate text-xs text-[#b9b5ae]">
                {CLASS_LABELS[moveClass]}
              </span>
              <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-[#d9d4cd]">
                {player.counts[moveClass]}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-[#8f8a84]">حرکتی برای امتیازدهی نبود.</p>
      )}

      {/* Two facts that used to share one line and read as a single sentence. */}
      <dl className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[#3a3734] pt-2.5 text-xs text-[#8f8a84]">
        {bookMoves > 0 ? (
          <div className="flex items-center gap-1.5">
            <dt>حرکت کتاب</dt>
            <dd className="font-mono tabular-nums text-[#b9b5ae]">{bookMoves}</dd>
          </div>
        ) : null}
        {player.estimatedElo === null ? null : (
          <div className="flex items-center gap-1.5">
            <dt>سطح تخمینی</dt>
            <dd className="font-mono font-semibold tabular-nums text-[#b9b5ae]">
              {player.estimatedElo}
            </dd>
          </div>
        )}
      </dl>
    </section>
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
  const number = Math.ceil(move.ply / 2)
  return move.color === 'white'
    ? `حرکت ${number}. سفید`
    : `حرکت ${number}. مشکی`
}

/**
 * The two or three things worth saying about the game.
 *
 * Each card states one fact and offers the move it is about, rather than describing a
 * category. An earlier version titled one card "low accuracy" and then described the
 * move as the more accurate one, which is how a player with 98% came to be told, in
 * those words, that accuracy was his problem.
 */
interface TakeawayCard {
  key: string
  title: string
  body: string
  move: AnalysisMove
  tone: string
}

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
  const moves = [...whiteMoves, ...blackMoves].filter(
    (move) => move.class !== 'book'
  )
  const nameOf = (move: AnalysisMove | undefined) =>
    move ? (move.color === 'white' ? white.name : black.name) : null

  const worst = moves
    .filter((move) => move.class === 'blunder' || move.class === 'mistake')
    .sort((a, b) => b.expectedPointsLost - a.expectedPointsLost)[0]
  const worstInaccuracy = moves
    .filter((move) => move.class === 'inaccuracy')
    .sort((a, b) => b.expectedPointsLost - a.expectedPointsLost)[0]
  const best = moves
    .filter((move) => move.class === 'brilliant' || move.class === 'great' || move.class === 'best')
    .sort((a, b) => a.expectedPointsLost - b.expectedPointsLost)[0]

  const cards = [
    worst
      ? {
          key: 'worst',
          title: 'بزرگ‌ترین اشتباه',
          body: `${nameOf(worst)} در ${describePly(worst)} بیشترین امتیاز را از دست داد.`,
          move: worst,
          tone: 'text-[#e9544f]',
        }
      : null,
    worstInaccuracy
      ? {
          key: 'sloppy',
          title: 'نادقیق‌ترین حرکت',
          body: `${nameOf(worstInaccuracy)} در ${describePly(worstInaccuracy)} حرکتی کم‌دقت‌تر از حد معمول بازی کرد.`,
          move: worstInaccuracy,
          tone: 'text-[#f0b32e]',
        }
      : null,
    best
      ? {
          key: 'best',
          title: 'بهترین بازی',
          body: `${nameOf(best)} در ${describePly(best)} بهترین انتخاب ممکن را زد.`,
          move: best,
          tone: 'text-[#26c2a3]',
        }
      : null,
  ].filter(Boolean) as Array<TakeawayCard>

  if (cards.length === 0) {
    return (
      <section className="rounded-[6px] border border-[#3a3734] bg-[#262421] p-3.5" data-testid="analysis-takeaways">
        <p className="text-sm leading-6 text-[#b9b5ae]">
          در این بازی اشتباه بزرگی دیده نشد؛ حرکت‌ها روان و نزدیک به بهترین انتخاب بودند.
        </p>
      </section>
    )
  }

  return (
    <section className="grid gap-2" data-testid="analysis-takeaways">
      {cards.map((card) => (
        <button
          key={card.key}
          type="button"
          onClick={() => onSelectPly(card.move.ply)}
          className="group flex items-start gap-2.5 rounded-[6px] border border-[#3a3734] bg-[#262421] p-3 text-right transition hover:border-[#4a4744] hover:bg-[#2c2a27]"
        >
          {/* The wire type says `class` is a plain string, so the cast is the same one
              the move list makes at the same boundary. */}
          <MoveClassIcon moveClass={card.move.class as never} size={22} />
          <span className="min-w-0 flex-1">
            <span className={`block text-sm font-bold ${card.tone}`}>{card.title}</span>
            <span className="mt-0.5 block text-xs leading-5 text-[#b9b5ae]">
              {card.body}
            </span>
            <span className="mt-1 block font-mono text-xs text-[#7e766f]">
              {card.move.san} · {card.move.cpLoss > 0 ? `${card.move.cpLoss.toFixed(0)} سانتی‌پاون` : 'بدون افت'}
            </span>
          </span>
        </button>
      ))}
    </section>
  )
}