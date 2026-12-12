import type { PieceSymbol } from 'chess.js'

/** The same scale the rest of the chess code uses, kept here so concepts stay pure. */
export const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
}

const PIECE_FA: Record<PieceSymbol, string> = {
  p: 'سرباز',
  n: 'اسب',
  b: 'فیل',
  r: 'رخ',
  q: 'وزیر',
  k: 'شاه',
}

export function pieceNameFa(piece: PieceSymbol): string {
  return PIECE_FA[piece]
}

/** The classes collapsed into the six things the coach says differently. */
export type Group = 'book' | 'sharp' | 'solid' | 'slip' | 'mistake' | 'blunder'

export function groupOf(moveClass: string | null | undefined): Group {
  switch (moveClass) {
    case 'brilliant':
    case 'great':
    case 'best':
      return 'sharp'
    case 'excellent':
    case 'good':
      return 'solid'
    case 'book':
      return 'book'
    case 'inaccuracy':
      return 'slip'
    case 'blunder':
    case 'miss':
      return 'blunder'
    case 'mistake':
      return 'mistake'
    default:
      return 'solid'
  }
}

/** A small stable hash, so a seed string becomes an index without any randomness. */
export function hashSeed(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}
