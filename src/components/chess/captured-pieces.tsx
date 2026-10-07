'use client'

import { capturedBy } from '@/lib/chess/captured'

/**
 * Keyed by the colour of the piece that was taken, not of the player taking it, so
 * the icon reads as the piece itself: a white pawn captured by black is drawn
 * white. Kings are absent because a king is never captured.
 */
const PIECE_IMAGES: Record<'w' | 'b', Record<string, string>> = {
  w: {
    p: '/chess/pieces/cburnett/wP.svg',
    n: '/chess/pieces/cburnett/wN.svg',
    b: '/chess/pieces/cburnett/wB.svg',
    r: '/chess/pieces/cburnett/wR.svg',
    q: '/chess/pieces/cburnett/wQ.svg',
  },
  b: {
    p: '/chess/pieces/cburnett/bP.svg',
    n: '/chess/pieces/cburnett/bN.svg',
    b: '/chess/pieces/cburnett/bB.svg',
    r: '/chess/pieces/cburnett/bR.svg',
    q: '/chess/pieces/cburnett/bQ.svg',
  },
}

/**
 * The pieces a player has taken, shown beside their name in the player bar.
 *
 * The number is the total material taken, not a running score of the game, and it
 * only appears once something has actually been captured so a quiet opening does
 * not put a stray "+0" next to both names.
 */
export function CapturedPieces({
  fen,
  capturer,
  testId,
}: {
  fen: string
  capturer: 'white' | 'black'
  testId: string
}) {
  const { pieces, points } = capturedBy(fen, capturer)
  if (points === 0) return null

  return (
    <span
      className="flex items-center gap-1"
      dir="ltr"
      data-testid={testId}
      aria-label={`${points} material captured`}
    >
      {pieces.map((piece, index) => (
        <img
          // Captured pieces of the same type are identical, so the index is the
          // only thing that tells them apart in the list.
          key={`${piece.color}${piece.type}-${index}`}
          src={PIECE_IMAGES[piece.color][piece.type]}
          alt=""
          aria-hidden="true"
          className="h-3.5 w-3.5 opacity-70"
        />
      ))}
      <span className="text-[10px] font-bold tabular-nums text-[#d1d0cc]">+{points}</span>
    </span>
  )
}