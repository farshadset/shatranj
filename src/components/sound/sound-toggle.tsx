'use client'

import { useSoundPreference } from '@/lib/sound/sound-preference'

/**
 * The sound preference, in the shape the settings panels use.
 *
 * It used to have a second, rail-shaped variant for the sidebar. The rail no longer
 * carries it; the preference is still reachable from the game, puzzle and settings
 * panels, which all use this row.
 */
export function SoundToggle() {
  const { enabled, setEnabled } = useSoundPreference()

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
