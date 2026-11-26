'use client'

import { useSoundPreference } from '@/lib/sound/sound-preference'

/**
 * The speaker, in the two shapes the site needs.
 *
 * `row` is a settings checkbox, laid out like the other preferences in the game and
 * puzzle panels. `rail` is the sidebar's own line, because the rail has no checkboxes
 * and a control that looked like the content's would read as something being switched
 * rather than as chrome.
 */
export function SoundToggle({ variant = 'row' }: { variant?: 'row' | 'rail' }) {
  const { enabled, setEnabled } = useSoundPreference()

  if (variant === 'rail') {
    return (
      <button
        type="button"
        onClick={() => setEnabled(!enabled)}
        aria-pressed={enabled}
        data-testid="sidebar-sound-toggle"
        className="mb-1 flex w-full items-center gap-3 rounded-xl px-3 py-3 text-right text-sm font-bold text-slate-200 transition hover:bg-[#232323]"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="h-5 w-5 shrink-0"
        >
          <path d="M11 5 6 9H3v6h3l5 4V5Z" />
          {enabled ? (
            <>
              <path d="M15.5 8.5a5 5 0 0 1 0 7" />
              <path d="M18.5 5.5a9 9 0 0 1 0 13" />
            </>
          ) : (
            <>
              <path d="m16 9 5 6M21 9l-5 6" />
            </>
          )}
        </svg>
        <span className="flex-1">افکت صوتی</span>
        <span
          className={[
            'rounded-full px-1.5 py-0.5 text-xs font-bold',
            enabled
              ? 'bg-cyan-400/20 text-cyan-300'
              : 'bg-[#2a2a2a] text-slate-400',
          ].join(' ')}
          data-testid="sidebar-sound-state"
        >
          {enabled ? 'روشن' : 'خاموش'}
        </span>
      </button>
    )
  }

  return (
    <label
      className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-[4px] p-1.5 transition hover:bg-[#403d39]"
      data-testid="sound-effects-toggle-label"
    >
      <input
        type="checkbox"
        checked={enabled}
        onChange={(event) => setEnabled(event.target.checked)}
        data-testid="sound-effects-checkbox"
        className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[#81b64c]"
      />
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-[#ffffff]">افکت‌های صوتی</span>
        <span className="mt-0.5 block text-xs leading-5 text-[#ffffff]">
          صدای حرکت، کیش، پایان بازی، چت و اعلان‌ها پخش می‌شود.
        </span>
      </span>
    </label>
  )
}
