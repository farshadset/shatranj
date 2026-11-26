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
 */
export function PuzzleLevelSelect({
  difficultyId,
  onChange,
  testId,
}: {
  difficultyId: PuzzleDifficultyId
  onChange: (value: PuzzleDifficultyId) => void
  testId?: string
}) {
  const options: { id: PuzzleDifficultyId; label: string }[] = [
    { id: 'all', label: ALL_DIFFICULTIES_LABEL },
    ...PUZZLE_DIFFICULTIES,
  ]
  return (
    <div
      role="radiogroup"
      aria-label="سطح پازل"
      data-testid={testId}
      className="grid grid-cols-1 gap-1 sm:grid-cols-5"
    >
      {options.map((option) => {
        const selected = difficultyId === option.id
        return (
          <label
            key={option.id}
            className={[
              'flex cursor-pointer items-center justify-center rounded-[4px] px-1 py-1.5 text-center text-[12px] font-semibold transition-colors',
              selected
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
