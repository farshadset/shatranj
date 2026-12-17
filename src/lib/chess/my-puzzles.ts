import { Chess } from 'chess.js'

import type { AnalysisMove, GameAnalysis } from './analysis/types'
import type { GameForAnalysis } from './anti-cheat/types'
import type { PlayableGame } from '@/lib/history/game-loader'

/**
 * Personal puzzles, cut from the reader's own reviewed games.
 *
 * The generator runs in both places a review is built: on the server after the
 * analysis route, and in the browser after a browser-built review. It is kept
 * pure and free of database code so the two paths cannot disagree about what a
 * puzzle from a move is.
 */

export const MIN_PLAYER_PUZZLES = 20

export type PlayerPuzzleSource = 'site' | 'lichess' | 'chesscom'

/** The classes worth asking a player to find again. */
export const PLAYER_PUZZLE_CLASSES: ReadonlySet<string> = new Set([
  'mistake',
  'blunder',
  'miss',
])

export interface MyPuzzleDraft {
  id: string
  playerKey: string
  source: PlayerPuzzleSource
  sourceGameId: string
  sourcePly: number
  /** The position before the opponent's setup move. */
  fen: string
  /** UCI: setup move first, then the solution. */
  moves: [string, string]
  solverColor: 'w' | 'b'
  rating: number
  ratingDeviation: number
  themes: string[]
  setupSan: string
  solutionSan: string
  gameUrl: string | null
}

export interface GeneratePlayerPuzzlesInput {
  analysis: GameAnalysis
  game: GameForAnalysis
  playerKey: string
  playerColor: 'white' | 'black'
  source: PlayerPuzzleSource
  sourceGameId: string
  gameUrl?: string | null
  playerRating?: number | null
  playerRatingDeviation?: number | null
  classes?: ReadonlySet<string>
}

const UCI_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/
const SOURCES = new Set<PlayerPuzzleSource>(['site', 'lichess', 'chesscom'])

/**
 * Personal puzzles are filed under a rating identity, never a room seat id: the
 * room falls back to its seat id when the session row has already gone, and a
 * puzzle under that id would be invisible to the player it came from.
 */
export function isPlayerPuzzleKey(value: string): boolean {
  return value.startsWith('u:') || value.startsWith('g:')
}

/** A stable 24-hex-character id, derived from what identifies the puzzle. */
export function playerPuzzleId(input: {
  playerKey: string
  source: PlayerPuzzleSource
  sourceGameId: string
  sourcePly: number
}): string {
  const text = `${input.playerKey}|${input.source}|${input.sourceGameId}|${input.sourcePly}`
  return `mp-${[1, 2, 3].map((seed) => fnv1a(text, seed)).join('')}`
}

function fnv1a(text: string, seed: number): string {
  let hash = (2166136261 ^ seed) >>> 0
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

function integerInRange(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

function textInRange(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length >= min && text.length <= max ? text : null
}

function themesOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const unique = new Set<string>()
  for (const entry of value) {
    const theme = textInRange(entry, 1, 40)
    if (theme) unique.add(theme)
    if (unique.size >= 8) break
  }
  return [...unique]
}

/**
 * Validates and canonicalises a puzzle draft from either the generator or the
 * route. The id, SAN and the two moves' legality are recomputed here so a client
 * cannot write a position and a solution that do not belong together.
 */
export function normalizeMyPuzzleDraft(value: unknown): MyPuzzleDraft | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>

  const playerKey = textInRange(candidate.playerKey, 3, 100)
  const source = typeof candidate.source === 'string' ? candidate.source : ''
  const sourceGameId = textInRange(candidate.sourceGameId, 1, 120)
  const sourcePly = integerInRange(candidate.sourcePly, 1, 2000, 0)
  const fen = textInRange(candidate.fen, 10, 120)
  const rawMoves = candidate.moves
  const solverColor = candidate.solverColor === 'w' || candidate.solverColor === 'b'
    ? candidate.solverColor
    : null
  const gameUrl = candidate.gameUrl === null || candidate.gameUrl === undefined || candidate.gameUrl === ''
    ? null
    : textInRange(candidate.gameUrl, 1, 500)

  if (!playerKey || !isPlayerPuzzleKey(playerKey)) return null
  if (!sourceGameId || sourcePly < 1 || !fen || !solverColor) return null
  if (!SOURCES.has(source as PlayerPuzzleSource)) return null
  if (!Array.isArray(rawMoves) || rawMoves.length !== 2) return null
  if (typeof rawMoves[0] !== 'string' || typeof rawMoves[1] !== 'string') return null
  if (!UCI_PATTERN.test(rawMoves[0]) || !UCI_PATTERN.test(rawMoves[1])) return null

  const setupUci = rawMoves[0]
  const solutionUci = rawMoves[1]

  let setup
  let solution
  try {
    const board = new Chess(fen)
    setup = board.move({
      from: setupUci.slice(0, 2),
      to: setupUci.slice(2, 4),
      promotion: setupUci.slice(4, 5) || undefined,
    })
    if (!setup) return null
    if (board.turn() !== solverColor) return null
    solution = board.move({
      from: solutionUci.slice(0, 2),
      to: solutionUci.slice(2, 4),
      promotion: solutionUci.slice(4, 5) || undefined,
    })
    if (!solution) return null
  } catch {
    return null
  }

  const normalizedSource = source as PlayerPuzzleSource
  return {
    id: playerPuzzleId({
      playerKey,
      source: normalizedSource,
      sourceGameId,
      sourcePly,
    }),
    playerKey,
    source: normalizedSource,
    sourceGameId,
    sourcePly,
    fen,
    moves: [setupUci, solutionUci],
    solverColor,
    rating: integerInRange(candidate.rating, 100, 4000, 1500),
    ratingDeviation: integerInRange(candidate.ratingDeviation, 1, 350, 150),
    themes: themesOf(candidate.themes),
    setupSan: setup.san,
    solutionSan: solution.san,
    gameUrl,
  }
}

/**
 * Cuts one-move puzzles out of a review.
 *
 * A puzzle is the position before the player's own setup move, that setup move,
 * and the engine's answer to the position it created. The setup is the preceding
 * move rather than the mistake itself because the solver has to see the position
 * the mistake was made from, and the puzzle's turn begins after the opponent has
 * committed to it.
 */
export function generatePuzzlesFromAnalysis(
  input: GeneratePlayerPuzzlesInput
): MyPuzzleDraft[] {
  if (!input.analysis.available || !isPlayerPuzzleKey(input.playerKey)) return []

  const positions: string[] = []
  try {
    const board = new Chess(input.game.startFen)
    positions.push(board.fen())
    for (const move of input.game.moves) {
      const applied = board.move(move.san)
      if (!applied) return []
      positions.push(board.fen())
    }
  } catch {
    return []
  }

  const classes = input.classes ?? PLAYER_PUZZLE_CLASSES
  const moves: AnalysisMove[] = [
    ...input.analysis.whiteMoves,
    ...input.analysis.blackMoves,
  ]
    .filter(
      (move) =>
        move.color === input.playerColor &&
        classes.has(move.class) &&
        move.bestMoveSan !== null
    )
    .sort((left, right) => left.ply - right.ply)

  const rating = integerInRange(input.playerRating, 100, 4000, 1500)
  const ratingDeviation = integerInRange(input.playerRatingDeviation, 1, 350, 150)
  const seenPlies = new Set<number>()
  const drafts: MyPuzzleDraft[] = []

  for (const move of moves) {
    const playedIndex = move.ply - 1
    const setupIndex = playedIndex - 1
    if (playedIndex < 1 || playedIndex >= input.game.moves.length) continue
    if (setupIndex < 0 || setupIndex >= positions.length) continue
    if (seenPlies.has(move.ply)) continue

    const setupSan = input.game.moves[setupIndex].san
    const bestSan = move.bestMoveSan
    if (!bestSan || bestSan === input.game.moves[playedIndex].san) continue

    const fen = positions[setupIndex]
    let setupUci: string
    let solutionUci: string
    let promotionTheme = false
    try {
      const board = new Chess(fen)
      const setup = board.move(setupSan)
      if (!setup) continue
      if ((board.turn() === 'w' ? 'white' : 'black') !== move.color) continue
      const solution = board.move(bestSan)
      if (!solution) continue
      setupUci = `${setup.from}${setup.to}${setup.promotion ?? ''}`
      solutionUci = `${solution.from}${solution.to}${solution.promotion ?? ''}`
      promotionTheme = Boolean(solution.promotion)
    } catch {
      continue
    }

    const themes = new Set<string>(['advantage'])
    if (move.bestMoveSan?.includes('#')) themes.add('mate')
    if (promotionTheme) themes.add('promotion')
    if (move.ply >= 40) themes.add('endgame')
    else themes.add('middlegame')

    const draft = normalizeMyPuzzleDraft({
      playerKey: input.playerKey,
      source: input.source,
      sourceGameId: input.sourceGameId,
      sourcePly: move.ply,
      fen,
      moves: [setupUci, solutionUci],
      solverColor: move.color === 'white' ? 'w' : 'b',
      rating,
      ratingDeviation,
      themes: [...themes],
      gameUrl: input.gameUrl ?? null,
    })
    if (!draft) continue

    seenPlies.add(move.ply)
    drafts.push(draft)
  }

  return drafts
}

/** A provider or site game, shaped for the analyser without trusting the loader's squares. */
export function gameForPlayableGame(game: PlayableGame, roomId: string): GameForAnalysis {
  const playedAt = game.header.date ? new Date(game.header.date) : new Date()
  return {
    roomId,
    startFen: game.startFen,
    moves: game.moves.map((move, index) => ({
      ply: index + 1,
      san: move.san,
      fromSquare: '',
      toSquare: '',
      createdAt: playedAt,
      whiteTimeMs: move.whiteTimeMs ?? 0,
      blackTimeMs: move.blackTimeMs ?? 0,
    })),
    whiteKey: null,
    blackKey: null,
    whiteName: game.header.white,
    blackName: game.header.black,
    opponentIsBot: false,
    timeControlMs: 0,
    incrementMs: 0,
  }
}
