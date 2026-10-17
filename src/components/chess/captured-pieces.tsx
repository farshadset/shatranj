'use client'

import { capturedBy, type PromotionSource } from '@/lib/chess/captured'
import { pieceImagePath } from '@/lib/chess/piece-skins'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'

/**
 * Keyed by the colour of the piece that was taken, not of the player taking it, so
 * the icon reads as the piece itself: a white pawn captured by black is drawn
 * white. Kings are absent because a king is never captured.
 */

/**
 * Side of an icon, in the same units as the `h-[20px] w-[20px]` below.
 *
 * Written down rather than read from the DOM because the overlap is computed from
 * it, and a value duplicated in a class string and a style object is a value that
 * can disagree.
 */
const ICON_PX = 20

/**
 * How much of the previous icon each new one covers: two thirds of it, so the
 * step is a third of an icon rather than a whole one.
 *
 * Exact rather than rounded. At 16px a whole pixel is more than a third, and the
 * row grows visibly faster than it should across sixteen pieces.
 */
const OVERLAP_PX = (ICON_PX * 2) / 3

/**
 * A one-pixel light edge around a dark piece.
 *
 * A black piece on the `#1e1e1e` bar is a dark shape on a dark ground, and at 60% opacity
 * on top of that it is very nearly invisible: the silhouette that tells a knight from a
 * rook is the silhouette, and without an edge there is nothing left of it. The edge is
 * what puts the silhouette back.
 *
 * Four `drop-shadow`s rather than a stroke because these are `<img>`s of standalone SVG
 * files, so nothing inside the artwork can be reached from here — a CSS `stroke` would
 * need the SVG inlined, and rewriting eight piece files to fix a twenty-pixel icon is the
 * wrong trade. `drop-shadow` works off the alpha of what is already rasterised, which is
 * exactly the silhouette we want the edge to follow.
 *
 * Four is the number of directions a pixel ring can be made of. They overlap at the
 * corners, where the edge is a touch denser than along a side; that reads as an edge
 * rather than as a defect, and a single shadow with no blur would just be an offset copy
 * rather than a ring.
 */
const DARK_PIECE_OUTLINE =
  'drop-shadow(1px 0 0 #6F6D6B) drop-shadow(-1px 0 0 #6F6D6B) drop-shadow(0 1px 0 #6F6D6B) drop-shadow(0 -1px 0 #6F6D6B)'

/**
 * The pieces a player has taken, shown under their name in the player bar.
 *
 * The number is the total material taken, not a running score of the game, and it
 * only appears once something has actually been captured so a quiet opening does
 * not put a stray "+0" next to both names.
 *
 * ## Only the pawns stack
 *
 * Pawn is the one piece a side can lose eight of — there are only ever two knights,
 * two bishops and two rooks, and one queen — so the pawns overlap and nothing else
 * does: a run of eight pawns costs a third of an icon each after the first, and the
 * four or five pieces behind them stay far enough apart to be told apart at a
 * glance.
 *
 * Overlapping every piece looked tidier and was worse. A knight under a rook at
 * this size is not a rook under a knight, it is a smudge, and the whole point of
 * drawing the pieces rather than printing "+14" is that they can be read.
 *
 * A third of an icon left showing is the point of the offset and not a side
 * effect. Each pawn shows the left third of itself, which is its base and enough
 * of the silhouette to know how many have been taken. At a third of an overlap
 * the icons technically touched and the row still read as eight separate pieces,
 * which is what this was meant to stop.
 */
export function CapturedPieces({
  fen,
  capturer,
  testId,
  moves,
  lead,
}: {
  fen: string
  capturer: 'white' | 'black'
  testId: string
  /** The game's moves, which is what separates a captured pawn from a promoted one. */
  moves?: PromotionSource[]
  /**
   * How far this seat is ahead on material, or zero or less when it is not.
   *
   * The number drawn is this and not what the seat has taken. The pieces themselves
   * already say "I have taken these"; the number's job is the only thing the pictures
   * cannot say, which is the margin. Printing both sides' totals put two figures on
   * screen that had to be subtracted to find the answer, and made an even game look
   * like a 5–4 one.
   */
  lead?: number
}) {
  // The same set the board is drawing, for the reason the move list reads it too: the
  // captured row is a list of pieces, and a pawn from another set beside a pawn from this
  // one is two different objects.
  const { skinId } = usePieceSkin()
  const { pieces, points } = capturedBy(fen, capturer, moves)
  if (points === 0) return null

  // Only the side that is ahead carries a number, so an even game shows none at all
  // rather than showing the same figure twice.
  const margin = lead ?? points
  const showsMargin = margin > 0

  return (
    <span
      className="flex items-center"
      dir="ltr"
      data-testid={testId}
      aria-label={
        showsMargin
          ? `${points} material captured, ${margin} ahead on material`
          : `${points} material captured`
      }
    >
      {/* The translucency is on this wrapper rather than on each icon, and that is
          the whole fix for stacked pawns reading darker where they cross.

          Opacity on an element is composited per element, so two icons at 60% over
          each other do not land on 60%: they land on `1 - (1 - 0.6)(1 - 0.6)`, which
          is 0.84. The overlap came out a shade darker than either neighbour, which on
          a row of identical pawns read as a shading fault rather than as eight pieces.

          Opacity here composites the finished row once instead, so every part of every
          icon — the overlapping thirds included — carries the same 60%. The icons
          themselves are opaque, which also means the dark piece's outline is drawn at
          full strength and is then dimmed with everything else, rather than being drawn
          faintly to begin with. */}
      <span className="flex items-center opacity-60">
        {pieces.map((piece, index) => {
          // Both halves of the condition matter. `captured.ts` emits pawns first, so
          // today every pawn after the one before it is also a pawn; checking the
          // neighbour as well means a future change to that order cannot leave a
          // knight sliding under a rook.
          const stacksOnPrevious = piece.type === 'p' && pieces[index - 1]?.type === 'p'
          const isDark = piece.color === 'b'

          return (
            <img
              // Captured pieces of the same type are identical, so the index is the
              // only thing that tells them apart in the list.
              key={`${piece.color}${piece.type}-${index}`}
              src={pieceImagePath(skinId, `${piece.color}${piece.type.toUpperCase()}`)}
              alt=""
              aria-hidden="true"
              // A stacked pawn slides back under its neighbour, so the row grows by a
              // third of an icon per pawn instead of a whole one. Everything else
              // sits where it is.
              //
              // `relative` with an increasing z-index because the pawns have to overlap
              // in a known order. Painting alone would put the last one on top, which
              // is right, but it does so by accident of DOM order and only within one
              // stacking context — a border or a transform added to the bar later
              // would silently reorder them.
              style={{
                ...(stacksOnPrevious
                  ? { marginInlineStart: `-${OVERLAP_PX}px`, zIndex: index }
                  : {}),
                ...(isDark ? { filter: DARK_PIECE_OUTLINE } : {}),
              }}
              className="relative h-[20px] w-[20px] shrink-0"
            />
          )
        })}
      </span>
      {showsMargin ? (
        <span
          className="ms-2 text-xs font-semibold tabular-nums text-[#b9b5ae]"
          data-testid={`${testId}-lead`}
        >
          +{margin}
        </span>
      ) : null}
    </span>
  )
}