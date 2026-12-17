import { Chess } from 'chess.js'
import { expect, test } from '@playwright/test'

import {
  finishMatch,
  matchOrientationForViewer,
  matchOutcome,
  matchRemainingMs,
  sanitizeMatch,
  settleMatchTimeout,
} from '@/lib/classroom/match'
import {
  EMPTY_DRAWING,
  START_FEN,
  type ClassroomMatch,
  type ClassroomState,
} from '@/lib/classroom/types'

function state(match: ClassroomMatch | null): ClassroomState {
  return {
    startFen: START_FEN,
    moves: [],
    ply: 0,
    fen: START_FEN,
    pgn: '',
    orientation: 'white',
    onlyCoach: true,
    shareAnalysis: false,
    analysis: null,
    drawing: EMPTY_DRAWING,
    studentDrawing: false,
    drawingEpoch: 0,
    match,
    updatedAt: 0,
  }
}

function match(overrides: Partial<ClassroomMatch> = {}): ClassroomMatch {
  return {
    id: 'match-1',
    whiteId: 'white-id',
    blackId: 'black-id',
    whiteName: 'سارا',
    blackName: 'علی',
    timeControlMs: 300_000,
    incrementMs: 3_000,
    whiteTimeMs: 300_000,
    blackTimeMs: 300_000,
    turnStartedAt: 1_000,
    status: 'active',
    winner: null,
    endReason: null,
    startedAt: 1_000,
    finishedAt: null,
    ...overrides,
  }
}

test.describe('classroom match clocks', () => {
  test('only the side to move loses time', () => {
    const live = match()
    expect(matchRemainingMs(live, 'white', 'white', 6_000)).toBe(295_000)
    expect(matchRemainingMs(live, 'black', 'white', 6_000)).toBe(300_000)
    expect(matchRemainingMs(live, 'white', 'black', 6_000)).toBe(300_000)
  })

  test('a finished clock stays where it stopped', () => {
    const finished = finishMatch(match(), 'white', 'checkmate', 9_000)
    expect(matchRemainingMs(finished, 'white', 'black', 60_000)).toBe(300_000)
    expect(matchRemainingMs(finished, 'black', 'white', 60_000)).toBe(300_000)
  })

  test('a fallen flag ends the game and zeroes that clock', () => {
    const settled = settleMatchTimeout(
      state(match({ whiteTimeMs: 5_000, turnStartedAt: 1_000 })),
      6_000,
    )
    expect(settled?.match?.status).toBe('finished')
    expect(settled?.match?.winner).toBe('black')
    expect(settled?.match?.endReason).toBe('timeout')
    expect(settled?.match?.whiteTimeMs).toBe(0)
    expect(settled?.match?.turnStartedAt).toBeNull()
  })

  test('a live flag is left alone', () => {
    const live = state(match({ whiteTimeMs: 5_000, turnStartedAt: 1_000 }))
    expect(settleMatchTimeout(live, 4_000)).toBeNull()
    expect(settleMatchTimeout(state(null), 10_000)).toBeNull()
  })
})

test.describe('classroom match orientation', () => {
  test('each player sees their own colour at the bottom', () => {
    const live = match()
    expect(matchOrientationForViewer('white', live, 'white-id')).toBe('white')
    expect(matchOrientationForViewer('white', live, 'black-id')).toBe('black')
  })

  test('the coach and spectators keep the room orientation', () => {
    const live = match()
    expect(matchOrientationForViewer('black', live, 'host-id')).toBe('black')
    expect(matchOrientationForViewer('white', null, 'white-id')).toBe('white')
  })

  test('a finished match returns to the room orientation', () => {
    const finished = match({ status: 'finished' })
    expect(matchOrientationForViewer('white', finished, 'black-id')).toBe('white')
  })
})

test.describe('classroom match outcome', () => {
  test('checkmate gives the game to the mover', () => {
    const chess = new Chess()
    for (const san of ['f3', 'e5', 'g4', 'Qh4#']) chess.move(san)
    expect(matchOutcome(chess, 'black')).toEqual({
      winner: 'black',
      endReason: 'checkmate',
    })
  })

  test('stalemate is a draw', () => {
    const chess = new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')
    expect(matchOutcome(chess, 'white')).toEqual({
      winner: null,
      endReason: 'stalemate',
    })
  })

  test('bare kings are a draw', () => {
    const chess = new Chess('8/8/8/8/8/8/5k2/6K1 w - - 0 1')
    expect(matchOutcome(chess, 'white')).toEqual({
      winner: null,
      endReason: 'material',
    })
  })

  test('threefold repetition is a draw', () => {
    const chess = new Chess()
    for (const san of ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']) {
      chess.move(san)
    }
    expect(matchOutcome(chess, 'black')).toEqual({
      winner: null,
      endReason: 'repetition',
    })
  })

  test('a running game has no outcome', () => {
    expect(matchOutcome(new Chess(), 'white')).toBeNull()
  })
})

test.describe('classroom match sanitizing', () => {
  test('keeps a well formed match', () => {
    expect(sanitizeMatch(match())).toEqual(match())
  })

  test('drops malformed records', () => {
    expect(sanitizeMatch(null)).toBeNull()
    expect(sanitizeMatch({ id: 'x' })).toBeNull()
    expect(sanitizeMatch({ ...match(), timeControlMs: 0 })).toBeNull()
    expect(sanitizeMatch({ ...match(), status: 'paused' })).toBeNull()
  })

  test('an active record cannot smuggle a winner', () => {
    const sanitized = sanitizeMatch({ ...match(), winner: 'white', endReason: 'checkmate' })
    expect(sanitized?.winner).toBeNull()
    expect(sanitized?.endReason).toBeNull()
  })
})
