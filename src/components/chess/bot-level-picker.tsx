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
export function BotLevelPicker({ onSelect, selectedTierId, disabled = false }: BotLevelPickerProps) {
  return (
    <div className="space-y-3" data-testid="bot-level-picker">
      <div className="flex items-baseline justify-between gap-2 px-1">
        <p className="text-xs font-semibold text-slate-300">سطح ربات</p>
        <p className="text-xs text-slate-500">تا {HIGHEST_PLAYABLE_RATING} قابل بازی</p>
      </div>

{/* Columns by how many portraits stay recognisable, not by how many fit.
          Six across is the desktop answer and the reason the page is `max-w-3xl`:
          at that width each card lands near 100px, which is about the size a face
          is still a face rather than a smudge. Six was on every screen, which on a
          390px phone meant six cards in 358px — 39px each, a portrait no larger
          than a thumbnail icon and a name truncated to two characters.

          The count steps down with the width and the card never gets smaller than
          the face needs. The base is one column and every step is a floor rather
          than a target: below 360px one card is the whole width and the portrait
          is as large as the screen allows, which is the right answer on a device
          too narrow to give two cards a name each. Two across from 360px (the
          narrowest phone the project supports), three from 640px, four from
          768px, six from 1024px where the `max-w-3xl` column has room for it.
          A card is never squeezed to fit a count; the count gives way instead.

          Twenty-four rows on a phone instead of six is a longer page, not a worse
          one — the ladder was already scrolled, it was the cards that were
          unreadable.

          `dir="ltr"` on the grid, and only on the grid. The page is right-to-left
          and every card keeps that, so the names and the notes inside still read
          the way they are written. What changes is the order the rungs fill in: a
          ladder is a climb read the way a list of numbers is read on any keyboard,
          from the left, and the lowest rung in the top-left corner is the one that
          says which end of the climb the reader is looking at. */}
      <div
        className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"
        dir="ltr"
      >
        {BOT_TIERS.map((tier) => (
          <TierCard
            key={tier.id}
            tier={tier}
            selected={tier.id === selectedTierId}
            disabled={disabled || !tier.available}
            onSelect={onSelect}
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
}: {
  tier: BotTier
  selected: boolean
  disabled: boolean
  onSelect: (tierId: string) => void
}) {
  return (
    <div
      className={[
        'flex flex-col items-center gap-1 rounded-xl border p-1.5 text-center transition',
        disabled
          ? 'border-slate-800 bg-slate-900/40 opacity-55'
          : selected
            ? 'border-cyan-400/70 bg-cyan-500/10 shadow-[0_0_12px_rgba(34,211,238,0.12)]'
            : 'border-slate-700/70 bg-slate-900/50 hover:-translate-y-0.5 hover:border-cyan-400/50 hover:bg-slate-800/60',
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
            className="mt-0.5 block font-mono text-sm font-bold leading-none text-cyan-300"
            dir="ltr"
          >
            {tier.rating}
          </span>
        </span>
      </button>
    </div>
  )
}