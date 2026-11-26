'use client'

import {
  ALL_DIFFICULTIES_LABEL,
  PUZZLE_DIFFICULTIES,
  type PuzzleDifficultyId,
} from '@/lib/chess/puzzle-selection'

/**
 * The five levels as one row of radios.
 *
 * Shared by the puzzle tab and the settings page so the two cannot drift: the
 * settings page writes the same key the tab reads, and a control that looked or
 * behaved differently in the two places would read as two different settings.
 *
 * A row of radios rather than a dropdown: the five levels are few enough to show at
 * once, and a select that has to be opened puts a second click between the reader and
 * the choice. Native radios keep the keyboard behaviour a form control is expected to
 * have (arrows move the choice), which is also what keeps the board's arrow-key walk
 * out of them.
 *
 * `appearance` is the one difference between the two hosts. The puzzle tab sits inside
 * the board card and wears the room's flat tile; the settings page is a page of cards
 * and its chosen level wears the pricing CTA's raised gradient. The radio semantics,
 * labels and the stored value stay identical, which is the part that must not drift.
 */
export function PuzzleLevelSelect({
  difficultyId,
  onChange,
  testId,
  appearance = 'row',
}: {
  difficultyId: PuzzleDifficultyId
  onChange: (value: PuzzleDifficultyId) => void
  testId?: string
  appearance?: 'row' | 'cta'
}) {
  const options: { id: PuzzleDifficultyId; label: string }[] = [
    { id: 'all', label: ALL_DIFFICULTIES_LABEL },
    ...PUZZLE_DIFFICULTIES,
  ]
  const cta = appearance === 'cta'
  return (
    <div
      role="radiogroup"
      aria-label="سطح پازل"
      data-testid={testId}
      className={cta ? 'grid grid-cols-1 gap-2 sm:grid-cols-5' : 'grid grid-cols-1 gap-1 sm:grid-cols-5'}
    >
      {options.map((option) => {
        const selected = difficultyId === option.id
        return (
          <label
            key={option.id}
            className={[
              'flex cursor-pointer items-center justify-center text-center font-semibold transition',
              cta
                ? 'min-h-[48px] w-full rounded-[13px] px-4 text-[14px] hover:-translate-y-0.5 hover:brightness-[1.12]'
                : 'rounded-[4px] px-1 py-1.5 text-[12px] transition-colors',
              cta
                ? selected
                  ? 'border border-[#ffffff2b] bg-[linear-gradient(145deg,#36373c,#242529)] text-[#f4f4f5] shadow-[inset_0_1px_rgba(255,255,255,0.125),0_5px_15px_rgba(0,0,0,0.2)]'
                  : 'border border-[#ffffff14] bg-[linear-gradient(145deg,#242529,#1c1d20)] text-slate-400 shadow-[inset_0_1px_rgba(255,255,255,0.06)] hover:text-slate-200'
                : selected
                  ? 'bg-[#57544f] text-[#f0f0f0]'
                  : 'bg-[#403d39] text-[#b9b5ae] hover:bg-[#4a4744] hover:text-[#f0f0f0]',
            ].join(' ')}
          >
            <input
              type="radio"
              name="puzzle-difficulty"
              value={option.id}
              checked={selected}
              onChange={() => onChange(option.id)}
              data-testid={testId ? `${testId}-${option.id}` : undefined}
              className="sr-only"
            />
            {option.label}
          </label>
        )
      })}
    </div>
  )
}
