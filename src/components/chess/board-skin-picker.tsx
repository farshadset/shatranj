'use client'

import { useEffect, useRef, useState } from 'react'

import { BOARD_SKINS, type BoardSkin } from '@/lib/chess/board-skins'
import { pieceFileName, pieceImagePath } from '@/lib/chess/piece-skins'
import { FoldPanel } from '@/components/ui/fold-panel'

/**
 * The colour-scheme picker.
 *
 * A preview per scheme rather than a list of names, because the thing being chosen is
 * what the board will look like and a name cannot show that. Each preview carries a
 * piece on each square colour on purpose: the colours alone are easy to judge and the
 * pieces are the actual test, since the black piece on a too-dark light square is what
 * makes a scheme unusable and nothing else on the card would reveal it.
 *
 * The swatch uses the same four colour pairs the board does, including the washes for
 * the last move and the check, so the two squares at the bottom show the states a
 * player actually spends the game looking at.
 */

const PREVIEW_COLUMNS = 4
/** Only the rows that carry a piece plus the wash below: empty rows were padding. */
const PREVIEW_ROWS = 2

export function BoardSkinPicker({
  selectedSkinId,
  onSelect,
  open: openProp,
  onToggle,
}: {
  selectedSkinId: string
  onSelect: (skinId: string) => void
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
    // The panel around this draws the surface and the padding, so this renders its
    // own content only — a card inside a card would be two borders and two shadows.
    <div data-testid="board-skin-picker">
      {/* Four boards, each with a piece on each square, is most of the panel — and the
          switches above it are the ones a player reaches for during a game. So the
          board skins start closed and open on a click. */}
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={isOpen}
        data-testid="board-skin-toggle"
        className="flex w-full items-center justify-between gap-2 rounded-[4px] p-1.5 text-right transition hover:bg-[#403d39]"
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-[#ffffff]">ظاهر صفحه شطرنج</span>
        </span>
        {/* A chevron that turns with the state, so the panel says whether it is open
            without the reader having to look inside it. */}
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
          closes rather than appearing, and the one the reader is leaving folds shut
          while the next one unfolds. */}
      <FoldPanel open={isOpen}>
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          {BOARD_SKINS.map((skin) => (
            <SkinCard
              key={skin.id}
              skin={skin}
              isSelected={skin.id === selectedSkinId}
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
  onSelect,
}: {
  skin: BoardSkin
  isSelected: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={isSelected}
      data-testid={`board-skin-option-${skin.id}`}
      className={[
        'rounded-[5px] border p-1.5 text-right transition',
        isSelected
          ? 'border-[#3A7D78] bg-[#3A7D78]/10'
          : 'border-[#3f3b38] hover:border-[#4a4744] hover:bg-[#2f2c29]',
      ].join(' ')}
    >
      <SkinPreview skin={skin} />
      <span
        className={[
          'mt-1.5 block text-sm font-semibold',
          'text-[#ffffff]',
        ].join(' ')}
      >
        {skin.label}
      </span>
    </button>
  )
}

/** A small board with a piece on each colour, and the two washes along the bottom. */
function SkinPreview({ skin }: { skin: BoardSkin }) {
  // The two rows that carry a piece: a white king beside a black one, so both colours
  // are judged against the piece that sits on them.
  const pieces: Record<string, 'wk' | 'bk' | undefined> = {
    '0-0': 'bk',
    '0-3': 'wk',
    '1-1': 'wk',
    '1-2': 'bk',
  }

  return (
    <span className="block overflow-hidden rounded-[3px]" aria-hidden="true">
      {Array.from({ length: PREVIEW_ROWS }, (_, row) => (
        <span key={row} className="flex">
          {Array.from({ length: PREVIEW_COLUMNS }, (_, col) => {
            const isLight = (row + col) % 2 === 0
            const pieceCode = pieces[`${row}-${col}`]
            return (
              <span
                key={col}
                className="relative flex aspect-square w-1/4 items-center justify-center"
                style={{ backgroundColor: isLight ? skin.light : skin.dark }}
              >
                {pieceCode ? (
                  <img
                    src={pieceImagePath('cburnett', pieceFileName(pieceCode))}
                    alt=""
                    className="h-[78%] w-[78%]"
                  />
                ) : null}
              </span>
            )
          })}
        </span>
      ))}

      {/* The last-move wash and the check wash, on the colour each has to survive. */}
      <span className="flex">
        <span
          className="w-1/2 aspect-square"
          style={{ backgroundColor: skin.light, boxShadow: `inset 0 0 0 100vmax ${skin.lastMoveOnLight}` }}
        />
        <span
          className="w-1/2 aspect-square"
          style={{ backgroundColor: skin.dark, boxShadow: `inset 0 0 0 100vmax ${skin.checkOnDark}` }}
        />
      </span>
    </span>
  )
}

/**
 * Closes the picker on a click outside it or on Escape.
 *
 * A panel that opens over the board and can only be shut by hitting the button that
 * opened it traps the pointer over the thing the player came to look at.
 *
 * A picker that is drawn twice for two widths (one copy hidden per breakpoint)
 * passes its other copy's ref: either copy counts as inside, since only one of
 * the two is on screen when the click lands.
 */
export function useDismissOnOutside(
  open: boolean,
  onDismiss: () => void,
  extraRefs: Array<React.RefObject<HTMLElement | null>> = []
): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node
      if (![ref, ...extraRefs].some((r) => r.current?.contains(target))) onDismiss()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss()
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, onDismiss, extraRefs])

  return ref
}