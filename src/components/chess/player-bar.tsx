'use client'

interface PlayerBarProps {
  name: string
  subtitle?: string | null
  timeLabel: string
  isActive: boolean
  isThinking?: boolean
  capturedPieces?: string[]
  tone?: 'opponent' | 'self'
}

/**
 * The offline room's player row, matching the online room's PlayerStrip.
 *
 * It carries less than the online strip does — no rating test id, no generated
 * avatar, no live clock — because an offline game has no seat ids and its clock
 * is written by the local state machine rather than by a server snapshot. What it
 * shares is the shape: a lifted background for the side to move and a clock slab
 * that goes light when that side is on the clock, so the two rooms read as one
 * product.
 */
export function PlayerBar({
  name,
  subtitle,
  timeLabel,
  isActive,
  isThinking = false,
  capturedPieces = [],
  tone = 'opponent',
}: PlayerBarProps) {
  return (
    <div
      className={[
        'flex h-[58px] items-center gap-3 px-3 transition-colors',
        tone === 'opponent' ? 'rounded-t-[4px]' : 'rounded-b-[4px]',
        isActive ? 'bg-[#403d39]' : 'bg-[#262421]',
      ].join(' ')}
      data-testid={`player-bar-${tone}`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          className={[
            'flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] bg-[#283233] text-[#bfe0dc]',
            isThinking ? 'animate-pulse' : '',
          ].join(' ')}
          aria-hidden
        >
          <span className="text-lg leading-none">🤖</span>
        </span>
        <div dir="ltr" className="flex min-w-0 flex-col">
          <span className="truncate text-base font-semibold leading-tight text-[#f0f0f0]">
            {name}
          </span>
          {subtitle ? <span className="truncate text-sm text-[#b9b5ae]">{subtitle}</span> : null}
        </div>
        {capturedPieces.length > 0 ? (
          <span className="hidden items-center gap-px sm:flex" aria-hidden="true">
            {capturedPieces.map((piece, index) => (
              <img
                key={`${piece}-${index}`}
                src={piece}
                alt=""
                className="h-4 w-4 opacity-60"
                draggable={false}
              />
            ))}
          </span>
        ) : null}
      </div>
      <span
        className={[
          'flex h-[40px] w-[90px] shrink-0 items-center justify-center rounded-[4px]',
          'font-mono text-2xl font-semibold tabular-nums transition-colors',
          isActive ? 'bg-[#ebe9e5] text-[#262421]' : 'bg-[#403d39] text-[#7e766f]',
        ].join(' ')}
        data-testid={`player-bar-time-${tone}`}
      >
        {timeLabel}
      </span>
    </div>
  )
}
