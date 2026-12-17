import { expect, test } from '@playwright/test'
import { Chess } from 'chess.js'

import type { AnalysisMove, GameAnalysis } from '@/lib/chess/analysis/types'
import type { GameForAnalysis } from '@/lib/chess/anti-cheat/types'
import {
  generatePuzzlesFromAnalysis,
  normalizeMyPuzzleDraft,
  playerPuzzleId,
} from '@/lib/chess/my-puzzles'
import { selectPersonalPuzzle } from '@/lib/chess/puzzle-selection'

const WHITE_BLUNDER: AnalysisMove = {
  ply: 3,
  san: 'Nf3',
  from: 'g1',
  to: 'f3',
  piece: 'n',
  color: 'white',
  class: 'blunder',
  expectedPointsLost: 0.4,
  cpLoss: 300,
  isBestMove: false,
  bestMoveSan: 'Bc4',
  bestMoveFrom: 'f1',
  bestMoveTo: 'c4',
  note: null,
  evalBeforeCp: 20,
  evalAfterCp: -280,
  thinkMs: 1200,
}

const game: GameForAnalysis = {
  roomId: 'test-room',
  startFen: new Chess().fen(),
  moves: ['e4', 'e5', 'Nf3', 'Nc6'].map((san, index) => ({
    ply: index + 1,
    san,
    fromSquare: '',
    toSquare: '',
    createdAt: new Date('2026-12-15T10:00:00Z'),
    whiteTimeMs: 180_000 - index * 1000,
    blackTimeMs: 180_000 - index * 1000,
  })),
  whiteKey: 'u:white',
  blackKey: 'g:black',
  whiteName: 'White',
  blackName: 'Black',
  opponentIsBot: false,
  timeControlMs: 180_000,
  incrementMs: 0,
}

const analysis: GameAnalysis = {
  roomId: 'test-room',
  status: 'checkmate',
  white: {} as GameAnalysis['white'],
  black: {} as GameAnalysis['black'],
  result: { score: 1, label: 'سفید برد' },
  available: true,
  unavailableReason: null,
  reviewedPlies: 4,
  totalPlies: 4,
  whiteMoves: [WHITE_BLUNDER],
  blackMoves: [],
  arc: [],
}

test.describe('personal puzzle generation', () => {
  test('cuts a one-move puzzle from the position before the setup move', () => {
    const drafts = generatePuzzlesFromAnalysis({
      analysis,
      game,
      playerKey: 'u:white',
      playerColor: 'white',
      source: 'site',
      sourceGameId: 'test-room',
      gameUrl: null,
    })

    expect(drafts).toHaveLength(1)
    const [puzzle] = drafts
    expect(puzzle.id).toBe(
      playerPuzzleId({
        playerKey: 'u:white',
        source: 'site',
        sourceGameId: 'test-room',
        sourcePly: 3,
      })
    )
    expect(puzzle.id).toMatch(/^mp-[0-9a-f]{24}$/)
    expect(puzzle.moves).toEqual(['e7e5', 'f1c4'])
    expect(puzzle.solverColor).toBe('w')
    expect(puzzle.sourcePly).toBe(3)
    expect(puzzle.gameUrl).toBeNull()

    const board = new Chess(puzzle.fen)
    expect(board.move(puzzle.moves[0])?.san).toBe('e5')
    expect(board.move(puzzle.moves[1])?.san).toBe('Bc4')
    expect(board.turn()).toBe('b')
  })

  test('rejects a solution that does not follow the stored position', () => {
    expect(
      normalizeMyPuzzleDraft({
        playerKey: 'u:white',
        source: 'site',
        sourceGameId: 'test-room',
        sourcePly: 3,
        fen: new Chess().fen(),
        moves: ['e2e4', 'e7e5'],
        solverColor: 'w',
        themes: ['advantage'],
        gameUrl: null,
      })
    ).toBeNull()
  })

  test('does not file puzzles under a room seat id', () => {
    const drafts = generatePuzzlesFromAnalysis({
      analysis,
      game,
      playerKey: '3f1c2b4a-0000-0000-0000-000000000000',
      playerColor: 'white',
      source: 'site',
      sourceGameId: 'test-room',
    })
    expect(drafts).toEqual([])
  })

  test('does not generate when the review has no usable moves', () => {
    const drafts = generatePuzzlesFromAnalysis({
      analysis: { ...analysis, available: false },
      game,
      playerKey: 'u:white',
      playerColor: 'white',
      source: 'site',
      sourceGameId: 'test-room',
    })
    expect(drafts).toEqual([])
  })
})

test.describe('personal puzzle selection', () => {
  const catalogue = [
    { id: 'a', rating: 1450 },
    { id: 'b', rating: 1550 },
    { id: 'c', rating: 1650 },
  ]

  test('never repeats an unplayed puzzle until the pool is exhausted', () => {
    const picked = selectPersonalPuzzle({
      catalogue,
      playedIds: new Set(['a']),
      rating: 1500,
      random: () => 0,
    })
    expect(picked.puzzle?.id).toBe('b')
    expect(picked.exhausted).toBe(false)
  })

  test('repeats once every puzzle in the pool has been seen', () => {
    const picked = selectPersonalPuzzle({
      catalogue,
      playedIds: new Set(['a', 'b', 'c']),
      rating: 1500,
      random: () => 0,
    })
    expect(picked.puzzle?.id).toBe('a')
    expect(picked.exhausted).toBe(true)
  })

  test('has nothing to serve for an empty personal pool', () => {
    const picked = selectPersonalPuzzle({
      catalogue: [],
      playedIds: new Set(),
      rating: 1500,
    })
    expect(picked.puzzle).toBeNull()
    expect(picked.available).toBe(0)
  })
})
