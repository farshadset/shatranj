'use client'

import type { ReactNode } from 'react'

/**
 * One of the room's five walk tiles, drawn as the room draws it: forty-seven pixels
 * tall whatever else happens, the two-tone gradient, the shadow under it, and a
 * dimmed step-down when the move it offers cannot be taken.
 *
 * chess-room.tsx keeps its own copy inside its file; the pages that walk a game —
 * the history viewer, the analysis page, the bar beside an offline board — draw the
 * same tile so a reader's hands never relearn where the steps are.
 */
export function MoveNavButton({
  onClick,
  disabled,
  title,
  icon,
  active = false,
  testId,
}: {
  onClick: () => void
  disabled: boolean
  title: string
  icon: ReactNode
  active?: boolean
  testId?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      data-testid={testId}
      className={[
        'flex h-[47px] min-w-[47px] flex-1 items-center justify-center rounded-xl transition-colors',
        disabled
          ? 'cursor-not-allowed bg-gradient-to-b from-[#38352f] to-[#2c2a27] text-[#7e766f]'
          : active
            ? 'bg-gradient-to-b from-[#57544f] to-[#403d39] text-[#f0f0f0] shadow-[0_2px_8px_-2px_rgba(0,0,0,0.7)]'
            : 'bg-gradient-to-b from-[#403d39] to-[#2c2a27] text-[#c8c4bd] shadow-[0_2px_8px_-2px_rgba(0,0,0,0.7)] hover:from-[#4a4744] hover:to-[#403d39] hover:text-[#f0f0f0]',
      ].join(' ')}
    >
      {icon}
    </button>
  )
}

/** The five steps of the walk, as one shape each — the room's own icon paths. */
export function MoveNavIcon({
  name,
}: {
  name: 'first' | 'prev' | 'play' | 'pause' | 'next' | 'last'
}) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-7 w-7 fill-current">
      {name === 'first' ? (
        <path d="m6.07 22h-.13c-1.6 0-1.93-.33-1.93-1.93v-16.13c0-1.6.33-1.93 1.93-1.93h.13c1.6 0 1.93.33 1.93 1.93v16.13c0 1.6-.33 1.93-1.93 1.93zm13.86-.87-.07.07c-1.13 1.13-1.6 1.13-2.73 0l-6.4-6.37c-1.73-1.77-1.73-3.9 0-5.67l6.4-6.37c1.13 1.13 1.6 1.13 2.73 0l.07.07c1.13 1.13 1.13 1.6 0 2.73l-6.37 6.4 6.37 6.4c1.13 1.13 1.13 1.6 0 2.73zm0 0" />
      ) : null}
      {name === 'prev' ? (
        <path d="m16.27 21.13-.07.07c-1.13 1.13-1.6 1.13-2.73 0l-6.4-6.37c-1.73-1.77-1.73-3.9 0-5.67l6.4-6.37c1.13 1.13 1.6 1.13 2.73 0l.07.07c1.13 1.13 1.13 1.6 0 2.73l-6.37 6.4 6.37 6.4c1.13 1.13 1.13 1.6 0 2.73zm0 0" />
      ) : null}
      {name === 'play' ? (
        <path d="m20.5 12.8-12.73 8.73c-1.27.9-1.77.63-1.77-.93v-17.27c0-1.53.5-1.8 1.77-.9l12.73 8.77c.83.57.83 1.03 0 1.6zm0 0" />
      ) : null}
      {name === 'pause' ? (
        <path d="m8 5.5v13c0 1.1-.9 2-2 2s-2-.9-2-2v-13c0-1.1.9-2 2-2s2 .9 2 2zm12 0v13c0 1.1-.9 2-2 2s-2-.9-2-2v-13c0-1.1.9-2 2-2s2 .9 2 2z" />
      ) : null}
      {name === 'next' ? (
        <path d="m7.73 2.87.07-.07c1.13-1.13 1.6-1.13 2.73 0l6.4 6.37c1.73 1.77 1.73 3.9 0 5.67l-6.4 6.37c-1.13 1.13-1.6 1.13-2.73 0l-.07-.07c-1.13-1.13-1.13-1.6 0-2.73l6.37-6.4-6.37-6.4c-1.13-1.13-1.13-1.6 0-2.73zm0 0" />
      ) : null}
      {name === 'last' ? (
        <path d="m17.93 2h.13c1.6 0 1.93.33 1.93 1.93v16.13c0 1.6-.33 1.93-1.93 1.93h-.13c-1.6 0-1.93-.33-1.93-1.93v-16.13c0-1.6.33-1.93 1.93-1.93zm-13.86.87.07-.07c1.13-1.13 1.6-1.13 2.73 0l6.4 6.37c1.73 1.77 1.73 3.9 0 5.67l-6.4 6.37c-1.13 1.13-1.6 1.13-2.73 0l-.07-.07c-1.13-1.13-1.13-1.6 0-2.73l6.37-6.4-6.37-6.4c-1.13-1.13-1.13-1.6 0-2.73zm0 0" />
      ) : null}
    </svg>
  )
}

/** The half-circle arrow: "again" — a retry while waiting, a rematch after. */
export function RematchIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-5 w-5"
    >
      <polyline points="1 4 1 10 7 10" />
      <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
    </svg>
  )
}
