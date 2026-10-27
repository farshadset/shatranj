'use client'

import {
  BOT_TIERS,
  HIGHEST_PLAYABLE_RATING,
  botFaceFor,
  type BotTier,
} from '@/lib/chess/bot-ladder'

interface BotLevelPickerProps {
  onSelect: (tierId: string) => void
  /** The rung in play, so it can be marked in the grid. */
  selectedTierId?: string | null
  disabled?: boolean
  /** Stars earned per rung id, keyed as the rung's `rating` string. */
  starsByTier?: Record<string, { stars: number }>
}

/**
 * One star of three, as the card reads it.
 *
 * Gold where a win earned one, charcoal where none stands. The shape is the same
 * star the list rows and the picker already use, sized to the card's own text.
 */
function Stars({ earned }: { earned: number }) {
  return (
    <span className="flex items-center justify-center gap-0.5" dir="ltr">
      {[1, 2, 3].map((index) => (
        <svg
          key={index}
          viewBox="0 0 24 24"
          aria-hidden="true"
          className={`h-3.5 w-3.5 ${
            index <= earned ? 'text-amber-400' : 'text-[#3a4148]'
          }`}
        >
          <path
            fill="currentColor"
            d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9z"
          />
        </svg>
      ))}
    </span>
  )
}

/**
 * The bot ladder, as a picker.
 *
 * The five buttons this replaced were one row, which is what forced the ladder
 * to be five rungs: the number of levels was whatever fitted on a line. This is
 * a grid of cards instead, so the ladder can be as long as the range is and
 * every rung is reachable on a phone.
 *
 * Cards rather than rows because a rung's identity is its face. A row gives a
 * name and a number; a card gives a face, which is what makes «رکورد شکسته‌شده»
 * at 3000 and «قوی» at 1900 read as two opponents rather than as two strings.
 *
 * ## Why it is one grid and not six sections
 *
 * It was grouped into bands, behind headings and rules. That bought nothing a
 * player could use: nobody choosing an opponent is looking for the section a
 * rating falls in, and every heading and every rule was something between the
 * player and the cards. So the whole ladder is forty cards in rating order,
 * four across, ten rows — the full range on one screenful, read straight down.
 *
 * The bands are still defined in `bot-ladder.ts`. Nothing here groups by them,
 * and nothing should: a grouping is worth adding back only when a player has to
 * answer a question it answers.
 */
export function BotLevelPicker({ onSelect, selectedTierId, disabled = false, starsByTier }: BotLevelPickerProps) {
  return (
    <div className="space-y-3" data-testid="bot-level-picker">
      <div className="flex items-baseline justify-between gap-2 px-1">
        <p className="text-xs font-semibold text-slate-300">سطح ربات</p>
        <p className="text-xs text-slate-500">تا {HIGHEST_PLAYABLE_RATING} قابل بازی</p>
      </div>

{/* A four-across floor on every width, six where there is room for it.
          The count no longer steps down for the phone: a smaller card is the
          answer there, not fewer rungs — four across is what lets a phone hold
          the whole ladder's rhythm, and the rung's face shrinks with the width
          while its name truncates and the rating still reads.

          `dir="ltr"` on the grid, and only on the grid. The page is right-to-left
          and every card keeps that, so the names and the notes inside still read
          the way they are written. What changes is the order the rungs fill in: a
          ladder is a climb read the way a list of numbers is read on any keyboard,
          from the left, and the lowest rung in the top-left corner is the one that
          says which end of the climb the reader is looking at. */}
      <div
        className="grid grid-cols-4 gap-2 lg:grid-cols-6"
        dir="ltr"
      >
        {BOT_TIERS.map((tier) => (
          <TierCard
            key={tier.id}
            tier={tier}
            selected={tier.id === selectedTierId}
            disabled={disabled || !tier.available}
            onSelect={onSelect}
            stars={starsByTier?.[tier.id]?.stars ?? 0}
          />
        ))}
      </div>
    </div>
  )
}

function TierCard({
  tier,
  selected,
  disabled,
  onSelect,
  stars = 0,
}: {
  tier: BotTier
  selected: boolean
  disabled: boolean
  onSelect: (tierId: string) => void
  /** Best star count earned against this rung, 0 when none. */
  stars?: number
}) {
  return (
    <div
      className={[
        'flex flex-col items-center gap-1 rounded-xl p-1.5 text-center transition',
        disabled
          ? 'bg-[#21272e] opacity-55'
          : selected
            ? 'bg-[rgba(116,155,191,0.22)] shadow-[0_0_12px_rgba(116,155,191,0.25)]'
            : // Borderless, sitting on a small shadow that falls down and to the
              // left: the depth the border used to suggest, without drawing a
              // line around every face in the wall.
              'bg-[#1B1B1F] shadow-[-3px_6px_10px_rgba(0,0,0,0.45)] hover:-translate-y-0.5 hover:bg-[#2a2f36] hover:shadow-[-4px_8px_14px_rgba(0,0,0,0.5)]',
      ].join(' ')}
    >
      <button
        type="button"
        onClick={() => onSelect(tier.id)}
        disabled={disabled}
        data-testid={`bot-level-${tier.id}`}
        title={tier.available ? `حریف ربات با ریتینگ ${tier.rating}` : 'این سطح هنوز فعال نیست'}
        className={[
          'flex w-full flex-col items-center gap-1 rounded-lg text-center',
          disabled ? 'cursor-not-allowed' : 'cursor-pointer',
        ].join(' ')}
      >
        <span className="relative block w-full overflow-hidden rounded-lg bg-slate-800">
          <img
            src={botFaceFor(tier)}
            alt=""
            aria-hidden="true"
            loading="lazy"
            width={320}
            height={320}
            className="aspect-square w-full object-cover"
          />
          {!tier.available ? (
            <span className="absolute end-1 top-1 rounded-full bg-slate-950/80 px-1.5 py-0.5 text-xs font-semibold text-slate-300">
              به‌زودی
            </span>
          ) : null}
        </span>

        {/* `min-w-0` on the text column, not on the card: without it a long
            Persian name sets the flex item's min-content width and pushes the card
            wider than its grid track, which is what made the ladder scroll sideways
            on a phone. Inside the min-w-0 box `truncate` has something to truncate
            against, so a name that does not fit shortens instead of stretching.

            One colour for every name. It used to be amber for the rungs that name a
            player and grey for the rest, which read as a rating rather than as a style:
            the ladder's strongest seven rungs wore a colour nobody could name, and a
            player choosing an opponent was being shown a distinction they had not
            asked for. The rating underneath is already the number that says which rung
            this is. */}
        <span className="min-w-0 w-full">
          <span className="block truncate text-xs font-bold leading-tight text-white">
            {tier.label}
          </span>
          <span
            className="mt-0.5 block font-mono text-sm font-bold leading-none text-[#9bc4e4]"
            dir="ltr"
          >
            {tier.rating}
          </span>
          {/* The three stars ride beneath the rating: gold where a win earned
              one, charcoal where none stands. Gold rather than the picker's own
              turquoise because the rung's mark of honour is the one spot the card
              is allowed to be warm. */}
          <Stars earned={stars} />
        </span>
      </button>
    </div>
  )
}