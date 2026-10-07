'use client'

import { Bot, User } from 'lucide-react'

import { CapturedPieces } from './captured-pieces'
import { LiveClock } from './live-clock'
import { RatingSuspicionMark } from './rating-suspicion-mark'
import type { PlayerColor } from '@/lib/chess/types'

/**
 * One seat's bar, above or below the board, laid out the way chess.com lays it out:
 * the avatar, then the name with its rating in parentheses and the material that seat
 * has taken, and the clock at the far end.
 *
 * The page is RTL, so the order is mirrored from chess.com rather than copied: the
 * avatar sits at the start of the row (the right, where a Persian reader starts) and
 * the clock is pushed to the end. Everything inside the name block is left to right
 * on purpose, because a username, a rating and a rating change are Latin text and
 * digits, and "(1450) +12" reads wrongly the moment the row is flipped.
 *
 * The pieces a seat has taken stay in their own component rather than being redrawn
 * here, so both bars keep counting material the same way the board does.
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
  warningsIssued,
  isBot,
  fen,
  remainingMs,
  activeSince,
  running,
  result,
  testIdPrefix,
  edge,
}: {
  /** The seat this bar describes. */
  color: PlayerColor
  name: string
  /** Null while the seat is empty; also what keeps the generated avatar stable. */
  playerId: string | null
  rating: number | null
  warningsIssued: number
  isBot: boolean
  /** The current position, for the material this seat has taken. */
  fen: string
  remainingMs: number
  activeSince: number | null
  /** True while this seat is the side to move. */
  running: boolean
  /** Rating change or result word once the game is over, null while it runs. */
  result: PlayerStripResult | null
  testIdPrefix: 'own' | 'opponent'
  /** Which end of the board this bar is attached to, for the rounded corners. */
  edge: 'top' | 'bottom'
}) {
  return (
    <div
      className={[
        'flex items-center gap-3 border border-[#3a3734] px-3 py-2 transition-colors',
        edge === 'top' ? 'rounded-t-md' : 'rounded-b-md',
        // The seat to move is the one the eye should land on first, so its bar is
        // lifted off the background the way chess.com lifts the active player.
        running ? 'bg-[#403d39]' : 'bg-[#2a2826]',
      ].join(' ')}
      data-testid={`player-strip-${testIdPrefix}`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <PlayerAvatar name={name} playerId={playerId} isBot={isBot} />
        <div dir="ltr" className="flex min-w-0 items-center gap-2">
          <span
            className="truncate text-[15px] font-semibold text-[#f0efe9]"
            data-testid={`${testIdPrefix}-name`}
          >
            {name}
            {isBot ? (
              <span
                className="ml-1.5 rounded bg-cyan-400/20 px-1.5 py-0.5 align-middle text-[10px] font-bold text-cyan-100"
                data-testid={`${testIdPrefix}-bot-badge`}
                title="این حریف یک ربات است، نه یک بازیکن"
              >
                ربات
              </span>
            ) : null}
          </span>
          {rating === null ? null : (
            // The parentheses belong to the label, not to the number: the number is
            // read on its own by the rating tests and by anything comparing numbers.
            <span className="shrink-0 text-[13px] text-[#b9b5ae]">
              (<span data-testid={`${testIdPrefix}-rating`}>{rating}</span>)
            </span>
          )}
          <RatingSuspicionMark warningsIssued={warningsIssued} ownRating={testIdPrefix === 'own'} />
          {result ? <ResultLabel result={result} testIdPrefix={testIdPrefix} /> : null}
          <CapturedPieces fen={fen} capturer={color} testId={`${testIdPrefix}-captured`} />
        </div>
      </div>
      <LiveClock
        remainingMs={remainingMs}
        activeSince={activeSince}
        running={running}
        testId={`${testIdPrefix}-clock`}
      />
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
    return <span className="shrink-0 text-[11px] text-yellow-400">{result.label}</span>
  }
  return (
    <span
      className={[
        'shrink-0 text-[11px] font-bold',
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
 * The round portrait chess.com puts at the end of the player row.
 *
 * A room carries no avatar, no country and no profile of any kind — a seat is only
 * `{id, name}` — so the portrait is generated: the seat's initials on a colour derived
 * from its id, which is stable for the length of the game and differs between the two
 * seats. The alternative was an empty circle, which tells a player nothing about who
 * they are looking at.
 */
function PlayerAvatar({
  name,
  playerId,
  isBot,
}: {
  name: string
  playerId: string | null
  isBot: boolean
}) {
  const base =
    'flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full text-[13px] font-bold ring-1 ring-white/10'

  if (isBot) {
    return (
      <span className={`${base} bg-[#33404a] text-cyan-200`} aria-hidden>
        <Bot className="h-5 w-5" />
      </span>
    )
  }
  if (playerId === null) {
    return (
      <span className={`${base} bg-[#3a3937] text-[#a9a49c]`} aria-hidden>
        <User className="h-5 w-5" />
      </span>
    )
  }

  const hue = hashHue(playerId)
  return (
    <span
      className={`${base} uppercase`}
      style={{ backgroundColor: `hsl(${hue} 42% 30%)`, color: `hsl(${hue} 70% 88%)` }}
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