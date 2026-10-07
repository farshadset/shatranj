/**
 * Turns a board position into the tensors the Maia model expects.
 *
 * Maia is not a search engine: it predicts the move a human of a given strength
 * would play, from a single forward pass. That makes the encoding small and fixed,
 * which is why this is worth writing out explicitly rather than shelling out to an
 * engine — there is no search to configure and no depth to get wrong.
 *
 * The model always sees the position from the side to move's point of view. A
 * position with black to move is therefore rotated 180 degrees with the colours
 * swapped before encoding, and the move that comes back has to be rotated again.
 * Getting that flip wrong is the classic way to end up with a bot that opens
 * badly and then plays a mirrored game forever.
 *
 * The layout follows the official Maia reference implementation
 * (CSSLab/maia-platform-frontend, src/lib/engine/tensor.ts): 64 squares by 12 piece
 * channels, plus a 4352-slot legal move mask used to discard illegal predictions.
 */

import { Chess, type Move } from 'chess.js'
import allMoves from './all-moves.json'

const MOVE_TABLE = allMoves as Record<string, number>

/** White P,N,B,R,Q,K then black p,n,b,r,q,k. Index into the channel axis. */
const PIECE_ORDER = ['P', 'N', 'B', 'R', 'Q', 'K', 'p', 'n', 'b', 'r', 'q', 'k']

export const MAIA_BOARD_PLANES = 64 * 12
export const MAIA_MOVE_SLOTS = Object.keys(MOVE_TABLE).length

/** Flips a square vertically, so rank r becomes rank 9-r and the file is unchanged. */
const mirrorSquare = (square: string): string => square[0] + (9 - Number(square[1]))

/** Swaps the case of every piece in a rank, leaving empty-square digits alone. */
const swapColorsInRank = (rank: string): string =>
  [...rank]
    .map((char) => (/[A-Z]/.test(char) ? char.toLowerCase() : /[a-z]/.test(char) ? char.toUpperCase() : char))
    .join('')

/** Mirrors castling rights along with the board: white kingside becomes black kingside. */
const swapCastling = (castling: string): string => {
  if (castling === '-') return '-'
  const held = new Set(castling.split(''))
  const mirrored = new Set<string>()
  if (held.has('K')) mirrored.add('k')
  if (held.has('Q')) mirrored.add('q')
  if (held.has('k')) mirrored.add('K')
  if (held.has('q')) mirrored.add('Q')
  // Re-emit in the canonical KQkq order the FEN format requires.
  return ['K', 'Q', 'k', 'q'].filter((right) => mirrored.has(right)).join('') || '-'
}

/**
 * Rotates a whole position for the model: board upside down, colours swapped, and
 * turn, castling and en passant all adjusted to match.
 */
const mirrorFen = (fen: string): string => {
  const [placement, activeColor, castling, enPassant, halfmove, fullmove] = fen.split(' ')
  const board = placement
    .split('/')
    .slice()
    .reverse()
    .map(swapColorsInRank)
    .join('/')
  const turn = activeColor === 'w' ? 'b' : 'w'
  const target = enPassant !== '-' ? mirrorSquare(enPassant) : '-'
  return `${board} ${turn} ${swapCastling(castling)} ${target} ${halfmove} ${fullmove}`
}

/**
 * Maps a move from the model's rotated frame back to the real board. Promotions keep
 * their piece, because a rotation does not change what a pawn becomes.
 */
export const mirrorMove = (move: string): string =>
  mirrorSquare(move.slice(0, 2)) + mirrorSquare(move.slice(2, 4)) + move.slice(4)

/**
 * Fills a 64x12 board: one channel per piece type, one-hot per square. Row 0 is rank
 * 8, so the layout reads like a picture of the board from White's side.
 */
function boardToTokens(fen: string): Float32Array {
  const tokens = new Float32Array(MAIA_BOARD_PLANES)
  const ranks = fen.split(' ')[0].split('/')

  for (let rank = 0; rank < 8; rank += 1) {
    const row = 7 - rank
    let file = 0
    for (const char of ranks[rank]) {
      if (Number.isNaN(parseInt(char, 10))) {
        const channel = PIECE_ORDER.indexOf(char)
        if (channel >= 0) tokens[(row * 8 + file) * 12 + channel] = 1
        file += 1
      } else {
        // A digit is a run of empty squares, not a piece.
        file += parseInt(char, 10)
      }
    }
  }
  return tokens
}

export interface MaiaPosition {
  /** 64 squares by 12 piece channels, always from the side to move's perspective. */
  board: Float32Array
  /** One slot per possible move; 1 where the move is legal in the real position. */
  legalMoves: Float32Array
  /** Whether the board had to be rotated, i.e. whether Black was to move. */
  rotated: boolean
}

/**
 * Encodes a position for the model.
 *
 * Both outputs are in the model's frame, not the real board's. The legal move mask is
 * therefore built from the rotated position, so a slot the model can predict is also
 * a slot that is legal *in that frame*. Masking against the real board instead would
 * quietly accept every move the model rejects and reject the ones it wants, which
 * shows up as the bot playing a reflected move that does not exist.
 *
 * Masking is what keeps the bot inside the rules at all: the network's output covers
 * every move it has ever seen and the overwhelming majority are illegal anywhere.
 */
export function preprocessMaiaPosition(fen: string): MaiaPosition {
  const chess = new Chess(fen)
  const rotated = chess.turn() === 'b'
  const modelFen = rotated ? mirrorFen(chess.fen()) : chess.fen()
  const board = boardToTokens(modelFen)

  const legalMoves = new Float32Array(MAIA_MOVE_SLOTS)
  for (const move of new Chess(modelFen).moves({ verbose: true }) as Move[]) {
    const slot = MOVE_TABLE[move.from + move.to + (move.promotion ?? '')]
    if (slot !== undefined) legalMoves[slot] = 1
  }

  return { board, legalMoves, rotated }
}

/** Reverse lookup, so a slot index chosen by the model can be named as a move. */
export const MOVE_SLOT_TO_UCI: string[] = (() => {
  const slots: string[] = new Array(MAIA_MOVE_SLOTS)
  for (const [uci, slot] of Object.entries(MOVE_TABLE)) slots[slot] = uci
  return slots
})()
