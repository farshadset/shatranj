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
        'flex items-center justify-between gap-3 px-4 py-2 transition-colors',
        tone === 'opponent' ? 'rounded-t-md border border-[#3a3734] bg-[#2a2826]' : '',
        tone === 'self' ? 'rounded-b-md border border-[#3a3734] bg-[#2a2826]' : '',
      ].join(' ')}
      data-testid={`player-bar-${tone}`}
    >
      <div className="flex min-w-0 items-center gap-2 text-sm text-[#cbc7c2]">
        <span
          className={[
            'relative inline-flex h-2.5 w-2.5 shrink-0 rounded-full transition-colors',
            isActive ? 'bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,0.25)]' : 'bg-[#5c574f]',
          ].join(' ')}
        >
          {isThinking ? (
            <span className="absolute inset-0 animate-ping rounded-full bg-cyan-400/70" />
          ) : null}
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-semibold text-slate-100">{name}</span>
          {subtitle ? <span className="truncate text-[10px] text-[#9f9a93]">{subtitle}</span> : null}
        </div>
        {capturedPieces.length > 0 ? (
          <span className="hidden items-center gap-0.5 sm:flex" aria-hidden="true">
            {capturedPieces.map((piece, index) => (
              <img
                key={`${piece}-${index}`}
                src={piece}
                alt=""
                className="h-3.5 w-3.5 opacity-90"
                draggable={false}
              />
            ))}
          </span>
        ) : null}
      </div>
      <span
        className={[
          'shrink-0 rounded-md px-3 py-1 text-lg font-bold tabular-nums transition-colors',
          isActive ? 'bg-[#171716] text-[#f0ede6]' : 'bg-[#3a3937] text-[#a9a49c]',
        ].join(' ')}
        data-testid={`player-bar-time-${tone}`}
      >
        {timeLabel}
      </span>
    </div>
  )
}