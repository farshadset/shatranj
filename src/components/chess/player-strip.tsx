'use client'

import type { ReactNode } from 'react'
import { Bot, User } from 'lucide-react'

import { CapturedPieces } from './captured-pieces'
import { LiveClock } from './live-clock'
import { RatingSuspicionMark } from './rating-suspicion-mark'
import type { PlayerColor } from '@/lib/chess/types'
import type { PromotionSource } from '@/lib/chess/captured'

/**
 * One seat's tag, above or below the board, drawn the way chess.com draws it:
 * the round avatar, then the username with its rating in parentheses, then the
 * material that seat has taken, and the clock pushed to the far end of the row.
 *
 * The page is RTL, so the order is mirrored from chess.com rather than copied: the
 * avatar sits at the start of the row (the right, where a Persian reader starts) and
 * the clock is pushed to the end. Everything inside the name block is left to right
 * on purpose, because a username, a rating and a rating change are Latin text and
 * digits, and "(1450) +12" reads wrongly the moment the row is flipped.
 *
 * The two seats share one background, `#1e1e1e`, so the row reads as a single dark
 * band framing the board rather than as two panels of different weights.
 *
 * That does give up the lifted tag that used to mark the seat to move, and it is worth
 * saying plainly that this is what the turn now rests on: the clock, which goes light
 * on the seat that is running and stays dim on the one that is not. Nothing else about
 * the row changes with the turn.
 *
 * The pieces a seat has taken stay in their own component rather than being redrawn
 * here, so both tags keep counting material the same way the board does.
 */

export type PlayerStripResult = {
  label: string
  tone: 'win' | 'loss' | 'draw'
}

export function PlayerStrip({
  color,
  name,
  playerId,
  rating,
  deviation,
  isBot,
  fen,
  moves,
  lead,
  remainingMs,
  activeSince,
  running,
  result,
  testIdPrefix,
  showClock = true,
}: {
  /** The seat this tag describes. */
  color: PlayerColor
  name: string
  /** Null while the seat is empty; also what keeps the generated avatar stable. */
  playerId: string | null
  rating: number | null
  /** Departure from this seat's own history in standard deviations, null when unjudged. */
  deviation: number | null
  isBot: boolean
  /** The current position, for the material this seat has taken. */
  fen: string
  /**
   * The game's moves.
   *
   * The position alone cannot tell a captured pawn from a promoted one, and without this
   * a player who has crowned three pawns is credited with having captured three.
   */
  moves?: PromotionSource[]
  /**
   * How far this seat is ahead on material. Signed from this seat's point of view, so
   * the same number is negative on the other bar; the component draws nothing unless it
   * is positive, which is what keeps a single figure on the board.
   */
  lead?: number
  remainingMs: number
  activeSince: number | null
  /** True while this seat is the side to move. */
  running: boolean
  /** Rating change or result word once the game is over, null while it runs. */
  result: PlayerStripResult | null
  testIdPrefix: 'own' | 'opponent'
  /**
   * False for a game that is played without a clock, which is every bot game.
   *
   * Not a matter of drawing the clock at zero: a row of zeroes reads as a clock
   * that has run out, so a game with no clock draws no clock at all and the seat
   * takes the room the clock would have occupied.
   */
  showClock?: boolean
}) {
  return (
    <div
      className="relative flex h-[58px] items-center gap-3 bg-[#1e1e1e] px-3"
      data-testid={`player-strip-${testIdPrefix}`}
    >
      {/* The clock comes first in the source, which is what puts it on the right of a
          right-to-left row: a number that changes every second belongs where the eye
          lands first when reading, and the identity of the player reads after it. The
          row is a flex line, so this is decided by order alone, not by direction. */}
      {showClock ? (
        <LiveClock
          remainingMs={remainingMs}
          activeSince={activeSince}
          running={running}
          testId={`${testIdPrefix}-clock`}
        />
      ) : null}
      {/* `flex-1` takes the room left over from the clock, and a right-to-left row puts
          the first of its children against the right-hand end of that room, which left
          the avatar and the name pressed up against the clock with the far side of the
          strip empty. `justify-end` moves them to the other end, so the clock sits at one
          edge and the player at the other. */}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-3">
{/* A column rather than a row, so the material a seat has taken sits under the
          name instead of trailing after it. Beside the name it was the longest thing in
          the bar: a late middlegame runs to eight pawns and a queen, and at that length
          it pushed the rating and the name along with it and shortened the name to
          whatever was left. Underneath, the name gets the width of the bar and the
          material gets a line of its own, and the two no longer compete for either. */}
      <div dir="ltr" className="flex min-w-0 flex-col items-start gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="truncate text-base font-semibold leading-tight text-[#f0f0f0]"
            data-testid={`${testIdPrefix}-name`}
          >
            {name}
          </span>
          {rating === null ? null : (
            // The parentheses belong to the label, not to the number: the number is
            // read on its own by the rating tests and by anything comparing numbers.
            <span className="shrink-0 text-sm text-[#b9b5ae]">
              (<span data-testid={`${testIdPrefix}-rating`}>{rating}</span>)
            </span>
          )}
          <RatingSuspicionMark deviation={deviation} ownRating={testIdPrefix === 'own'} />
          {result ? <ResultLabel result={result} testIdPrefix={testIdPrefix} /> : null}
        </div>
        <CapturedPieces
          fen={fen}
          capturer={color}
          testId={`${testIdPrefix}-captured`}
          moves={moves}
          lead={lead}
        />
      </div>
        {/* After the name in the source, which is what puts it on the left of a
            right-to-left row: the picture then reads as the outermost thing at the left
            edge of the strip, with the name, the rating and the captured pieces running
            away from it towards the clock. */}
        <PlayerAvatar
          name={name}
          playerId={playerId}
          isBot={isBot}
          testId={`${testIdPrefix}-avatar`}
        />
      </div>

      {/* A flat bottom edge left the strip as a band of colour with a cut where it
          ends, which is what a strip of paper looks like without a shadow under it.
          The gradient fades up from #555351 into the strip's own background, so the
          edge has a soft line instead of a hard one — depth, not a border. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-[linear-gradient(to_bottom,transparent_0%,#232120_38%,#2e2b28_72%,#332f2c_88%,#211f1e_100%)]"
      />
    </div>
  )
}

/**
 * The identity half of a player row, with no clock.
 *
 * The same avatar, name and rating the room's own strip draws, minus the clock.
 * A clock is not something a page without a game shows as zero: it is something
 * that page does not have, and a row of zeroes reads as a game that is not
 * running rather than as no game at all.
 */
export function PlayerIdentityBar({
  name,
  playerId,
  rating,
  ratingTestId,
  provisional = false,
  provisionalTestId,
  start,
  surface = '#262421',
  testId = 'player-identity-bar',
  edge = 'bottom',
  className = '',
}: {
  name: string
  /** Null while there is nobody to draw; also what keeps the generated avatar stable. */
  playerId: string | null
  rating: number | null
  /** Where the rating number goes for whoever is reading the page's markup. */
  ratingTestId?: string
  /** True while the rating has too few results behind it to be trusted. */
  provisional?: boolean
  provisionalTestId?: string
  /**
   * Something to put at the reading end of the row, before the name — a control
   * belonging to the same subject as the identity rather than to the board.
   */
  start?: ReactNode
  /** The bar's own colour, so two bars either side of one board can match. */
  surface?: string
  testId?: string
  /** Which end of a board this row sits against, or 'none' for a free-standing bar. */
  edge?: 'top' | 'bottom' | 'none'
  className?: string
}) {
  return (
    <div
      className={[
        'flex h-[58px] items-center gap-3 px-3',
        edge === 'top'
          ? 'rounded-t-[4px]'
          : edge === 'bottom'
            ? 'rounded-b-[4px]'
            : 'rounded-[4px]',
        surface === '#262421' ? 'bg-[#262421]' : `bg-[${surface}]`,
        className,
      ].join(' ')}
      data-testid={testId}
    >
      {start}
      {/* The row order is the room's, minus the clock: on a right-to-left row the
          name lands at the start the reader begins from and the portrait at the far
          end, which is where the clock used to be. */}
      <div dir="ltr" className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className="truncate text-base font-semibold leading-tight text-[#f0f0f0]"
          data-testid={`${testId}-name`}
        >
          {name}
        </span>
        {rating === null ? null : (
          // The parentheses belong to the label, not to the number: the number is
          // read on its own by the rating tests and by anything comparing numbers.
          <span className="shrink-0 text-sm text-[#b9b5ae]">
            (<span data-testid={ratingTestId}>{rating}</span>)
          </span>
        )}
        {/* Not shown: whether the rating has settled is a detail of how the number
            is worked out, and next to the number it reads as a warning about the
            number. Kept in the DOM for the tests that assert the rating is still
            provisional, and out of the way of anyone reading the row. */}
        <span
          data-testid={provisionalTestId ?? `${testId}-provisional`}
          className="sr-only"
        >
          {provisional ? 'مقدم' : ''}
        </span>
      </div>
      <PlayerAvatar name={name} playerId={playerId} isBot={false} />
    </div>
  )
}

function ResultLabel({
  result,
  testIdPrefix,
}: {
  result: PlayerStripResult
  testIdPrefix: 'own' | 'opponent'
}) {
  if (result.tone === 'draw') {
    // A draw has no change to report, so it gets no delta test id: the delta is where
    // a rating change belongs, and a "+0" would read as one.
    return <span className="shrink-0 text-xs text-yellow-400">{result.label}</span>
  }
  return (
    <span
      className={[
        'shrink-0 text-xs font-bold',
        result.tone === 'win' ? 'text-green-400' : 'text-red-400',
      ].join(' ')}
      dir="ltr"
      data-testid={`${testIdPrefix}-result-delta`}
    >
      {result.label}
    </span>
  )
}

/**
 * The round portrait chess.com puts at the start of the player row.
 *
 * A room carries no avatar, no country and no profile of any kind — a seat is only
 * `{id, name}` — so the portrait is generated: the seat's initials on a colour derived
 * from its id, which is stable for the length of the game and differs between the two
 * seats. The alternative was an empty circle, which tells a player nothing about who
 * they are looking at.
 *
 * Exported because the analysis column has to name the same two players and draw them
 * the same way: a second portrait implementation would give the same person two
 * colours in two places on the same page.
 */
export function PlayerAvatar({
  name,
  playerId,
  isBot,
  testId,
  size = 'md',
}: {
  name: string
  playerId: string | null
  isBot: boolean
  testId?: string
  /**
   * `md` is the room's own size, for a row the avatar heads.
   *
   * `sm` and `lg` are the analysis column's: a portrait beside a number has to leave the
   * number room, and a portrait that heads a column of two players has to be big enough
   * to be recognised as a person rather than as a token.
   */
  size?: 'sm' | 'md' | 'lg'
}) {
  const box =
    size === 'lg' ? 'h-16 w-16 text-lg' : size === 'sm' ? 'h-8 w-8 text-xs' : 'h-10 w-10 text-sm'
  const glyph = size === 'lg' ? 'h-7 w-7' : size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'
  const base = `flex ${box} shrink-0 items-center justify-center overflow-hidden rounded-[4px] font-bold`

  if (isBot) {
    // The picture, not a word, is what says this seat is a bot. The name beside it
    // is the rung the player chose, and a badge reading "ربات" on top of that said
    // the same thing a third time.
    return (
      <span
        className={`${base} bg-[#33404a] text-cyan-200`}
        data-testid={testId ? `${testId}-bot` : undefined}
        title="این حریف یک ربات است، نه یک بازیکن"
        aria-hidden
      >
        <Bot className={glyph} />
      </span>
    )
  }
  if (playerId === null) {
    return (
      <span
        className={`${base} bg-[#3a3937] text-[#a9a49c]`}
        data-testid={testId}
        aria-hidden
      >
        <User className={glyph} />
      </span>
    )
  }

  const hue = hashHue(playerId)
  return (
    <span
      className={`${base} uppercase`}
      style={{ backgroundColor: `hsl(${hue} 42% 30%)`, color: `hsl(${hue} 70% 88%)` }}
      data-testid={testId}
      aria-hidden
    >
      {initialsOf(name)}
    </span>
  )
}

/** A stable hue per seat, so the same player keeps the same colour all game. */
function hashHue(seed: string): number {
  let hash = 0
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0
  }
  return hash % 360
}

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return words[0].slice(0, 2)
  return words[0][0] + words[1][0]
}
