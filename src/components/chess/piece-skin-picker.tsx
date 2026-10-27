'use client'

import { useState } from 'react'

import { PIECE_SKINS, pieceImagePath, type PieceSkin } from '@/lib/chess/piece-skins'
import { FoldPanel } from '@/components/ui/fold-panel'

/**
 * The piece-set picker.
 *
 * The same shape as the board-skin picker and for the same reason: the thing being
 * chosen is what the board will look like, and a name cannot show that. Each card draws
 * a white and a black piece on the *current* board's square colours, because that is the
 * pairing the player will actually judge — a set that reads well on cream can vanish on
 * teal, and nothing on the card would reveal it but a real piece beside a real square.
 *
 * So the preview takes its two colours from the board skin rather than carrying its own.
 * A picker that showed the pieces on a fixed swatch would be showing a combination the
 * player does not have.
 */

export function PieceSkinPicker({
  selectedSkinId,
  onSelect,
  light,
  dark,
  open: openProp,
  onToggle,
}: {
  selectedSkinId: string
  onSelect: (skinId: string) => void
  /** The board's own two square colours, so the preview is the real pairing. */
  light: string
  dark: string
  /**
   * The fold state, optional: a parent that owns it — the settings panel opens one
   * section at a time — drives the picker with this pair, and a picker nobody bossed
   * around remembers its own.
   */
  open?: boolean
  onToggle?: () => void
}) {
  const [ownOpen, setOwnOpen] = useState(false)
  const isOpen = openProp ?? ownOpen
  const toggleOpen = () => {
    if (onToggle) {
      onToggle()
    } else {
      setOwnOpen((prev) => !prev)
    }
  }

  return (
    // The panel around this draws the surface and the padding, so this renders its own
    // content only — a card inside a card would be two borders and two shadows.
    <div data-testid="piece-skin-picker">
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={isOpen}
        data-testid="piece-skin-toggle"
        className="flex w-full items-center justify-between gap-2 rounded-[4px] p-1.5 text-right transition hover:bg-[#403d39]"
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-[#ffffff]">
            ظاهر مهره های شطرنج
          </span>
        </span>
        {/* The same chevron as the board picker, turning with the state, so the two read
            as one control rather than as two that happen to look alike. */}
        <span
          aria-hidden="true"
          className={`shrink-0 text-[#ffffff] transition-transform duration-200 ${
            isOpen ? 'rotate-180' : ''
          }`}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>

      {/* The same fold every panel on the site uses: the section slides open and
          closes rather than appearing, and the one the reader is leaving folds
          shut while the next one unfolds. */}
      <FoldPanel open={isOpen}>
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          {PIECE_SKINS.map((skin) => (
            <SkinCard
              key={skin.id}
              skin={skin}
              isSelected={skin.id === selectedSkinId}
              light={light}
              dark={dark}
              onSelect={() => onSelect(skin.id)}
            />
          ))}
        </div>
      </FoldPanel>
    </div>
  )
}

function SkinCard({
  skin,
  isSelected,
  light,
  dark,
  onSelect,
}: {
  skin: PieceSkin
  isSelected: boolean
  light: string
  dark: string
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={isSelected}
      data-testid={`piece-skin-option-${skin.id}`}
      className={[
        'rounded-[5px] border p-1.5 text-right transition',
        isSelected
          ? 'border-[#3A7D78] bg-[#3A7D78]/10'
          : 'border-[#3f3b38] hover:border-[#4a4744] hover:bg-[#2f2c29]',
      ].join(' ')}
    >
      {/* A black piece on the light square and a white one on the dark square, which is
          the pairing the board puts them in and so the one that has to read.

          The piece is set back from the bottom edge on purpose. At full height a set like
          `cburnett`, whose king is drawn nearly to the frame, sits flush on the square's
          edge, and a card of two squares with pieces pressed against the bottom reads as
          clipped rather than as a choice. Lifted and scaled down, the gap reads as the
          same breathing room the board gives a piece. */}
      <span className="flex" aria-hidden="true">
        {([
          { side: 'b', colour: light },
          { side: 'w', colour: dark },
        ] as const).map(({ side, colour }) => (
          <span
            key={side}
            className="flex aspect-square w-1/2 items-end justify-center pb-[6%]"
            style={{ backgroundColor: colour }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={pieceImagePath(skin.id, `${side}K`)}
              alt=""
              className="h-[74%] w-[74%]"
            />
          </span>
        ))}
      </span>
      <span className="mt-1.5 block text-sm font-semibold text-[#ffffff]">{skin.label}</span>
    </button>
  )
}