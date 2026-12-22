import { expect, test } from '@playwright/test'
import { Chess } from 'chess.js'

import { assessCalibration, MIN_ANALYSED_GAMES } from '@/lib/chess/anti-cheat/calibration'
import type { EngineMove } from '@/lib/chess/anti-cheat/engine-protocol'
import {
  analyseGameWith,
  type EngineAnswerProvider,
} from '@/lib/chess/anti-cheat/replay-core'
import {
  decide,
  scoreSignals,
  signalCount,
  verdictFor,
  type SignalSet,
} from '@/lib/chess/anti-cheat/scoring'
import type { GameForAnalysis, StoredMove } from '@/lib/chess/anti-cheat/types'

const SANS = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']

function buildGame(): { game: GameForAnalysis; beforeFens: string[] } {
  const chess = new Chess()
  const moves: StoredMove[] = []
  const beforeFens: string[] = []
  SANS.forEach((san, ply) => {
    beforeFens.push(chess.fen())
    const move = chess.move(san)
    moves.push({
      ply: ply + 1,
      san,
      fromSquare: move.from,
      toSquare: move.to,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, ply * 5)),
      whiteTimeMs: 60_000 - ply * 500,
      blackTimeMs: 60_000 - ply * 500,
    })
  })
  return {
    game: {
      roomId: 'test-room',
      startFen: new Chess().fen(),
      moves,
      whiteKey: 'u:white',
      blackKey: 'u:black',
      whiteName: 'White',
      blackName: 'Black',
      opponentIsBot: false,
      timeControlMs: 180_000,
      incrementMs: 0,
    },
    beforeFens,
  }
}

function answer(cp: number, topMoves: Array<{ uci: string; cp: number }>): EngineMove {
  return { uci: topMoves[0].uci, cp, topMoves }
}

function listed(cp: number, playedUci: string): EngineMove {
  return answer(cp, [
    { uci: playedUci, cp },
    { uci: 'a2a3', cp: cp - 10 },
    { uci: 'h2h3', cp: cp - 20 },
    { uci: 'a2a4', cp: cp - 30 },
  ])
}

class FakeProvider implements EngineAnswerProvider {
  constructor(private readonly answers: Map<string, EngineMove | null>) {}
  async read(): Promise<Map<string, EngineMove>> {
    return new Map()
  }
  async search(fens: string[]): Promise<Array<EngineMove | null>> {
    return fens.map((fen) => this.answers.get(fen) ?? null)
  }
  failure(): string | null {
    return null
  }
}

const OPTIONS = {
  engineDepth: 8,
  skipOpeningPlies: 0,
  minPlies: 1,
  engineElo: 2200,
  multipvWidth: 4,
}

test.describe('anti-cheat replay scoring', () => {
  test('a move outside every reported line is charged what the after-position shows', async () => {
    const { game, beforeFens } = buildGame()
    const answers = new Map<string, EngineMove | null>()
    beforeFens.forEach((fen, index) => {
      answers.set(fen, listed(20, `${game.moves[index].fromSquare}${game.moves[index].toSquare}`))
    })
    // Ply index 4 is Bc4 (f1c4). The engine reports four other moves, best 40cp.
    answers.set(
      beforeFens[4],
      answer(40, [
        { uci: 'd2d4', cp: 40 },
        { uci: 'b1c3', cp: 20 },
        { uci: 'c2c3', cp: 10 },
        { uci: 'd2d3', cp: 0 },
      ])
    )
    // The position after Bc4 is evaluated with Black to move at -30cp, so White
    // gave up 30cp relative to the +40 best line: cpLoss = 40 - 30 = 10.
    answers.set(beforeFens[5], listed(-30, 'f8c5'))

    const analysis = await analyseGameWith(game, OPTIONS, new FakeProvider(answers))
    expect(analysis.usable).toBe(true)
    const bc4 = analysis.white.plies[2]
    expect(bc4.fromSquareUci).toBe('f1')
    expect(bc4.toSquareUci).toBe('c4')
    expect(bc4.isTopMove).toBe(false)
    expect(bc4.evalBeforeCp).toBe(40)
    expect(bc4.evalAfterCp).toBe(30)
    expect(bc4.cpLoss).toBe(10)
  })

  test('with no after-position answer, an unlisted move falls back to the worst reported line', async () => {
    const { game, beforeFens } = buildGame()
    const answers = new Map<string, EngineMove | null>()
    beforeFens.forEach((fen, index) => {
      answers.set(fen, listed(20, `${game.moves[index].fromSquare}${game.moves[index].toSquare}`))
    })
    answers.set(
      beforeFens[4],
      answer(40, [
        { uci: 'd2d4', cp: 40 },
        { uci: 'b1c3', cp: 20 },
        { uci: 'c2c3', cp: 10 },
        { uci: 'd2d3', cp: 0 },
      ])
    )
    answers.set(beforeFens[5], null)

    const analysis = await analyseGameWith(game, OPTIONS, new FakeProvider(answers))
    expect(analysis.usable).toBe(true)
    const bc4 = analysis.white.plies[2]
    expect(bc4.isTopMove).toBe(false)
    expect(bc4.evalAfterCp).toBeNull()
    expect(bc4.cpLoss).toBe(40)
  })

  test('think time adds the increment back after the stored clock gain', async () => {
    const chess = new Chess()
    const clocks = [
      [59_000, 60_000],
      [59_000, 57_000],
      [57_000, 57_000],
      [57_000, 56_000],
      [57_500, 56_000],
      [57_500, 55_500],
    ]
    const moves: StoredMove[] = ['e4', 'e6', 'Nf3', 'Nc6', 'Bb5', 'a6'].map(
      (san, index) => {
        const move = chess.move(san)
        return {
          ply: index + 1,
          san,
          fromSquare: move.from,
          toSquare: move.to,
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index * 5)),
          whiteTimeMs: clocks[index][0],
          blackTimeMs: clocks[index][1],
        }
      }
    )
    const game: GameForAnalysis = {
      roomId: 'increment-test',
      startFen: new Chess().fen(),
      moves,
      whiteKey: 'u:white',
      blackKey: 'u:black',
      whiteName: 'White',
      blackName: 'Black',
      opponentIsBot: false,
      timeControlMs: 60_000,
      incrementMs: 1_000,
    }

    const analysis = await analyseGameWith(
      game,
      OPTIONS,
      new FakeProvider(new Map<string, EngineMove | null>())
    )
    expect(analysis.white.plies.map((ply) => ply.thinkMs)).toEqual([0, 3_000, 500])
    expect(analysis.black.plies.map((ply) => ply.thinkMs)).toEqual([4_000, 2_000, 1_500])
  })
})

test.describe('anti-cheat signals and verdict', () => {
  const signals: SignalSet = {
    bimodalPlay: false,
    steadyThinking: false,
    timeIgnoresComplexity: false,
    engineLikeAccuracy: false,
    playedAboveLevel: true,
    newAccount: false,
    qualityDeviation: 1.5,
  }

  test('qualityDeviation is not counted as a second agreeing signal', () => {
    expect(signalCount(signals)).toBe(1)
    expect(scoreSignals(signals)).toBe(0.6)
  })

  test('one signal at 0.6 is watched, never flagged', () => {
    expect(verdictFor([{ score: scoreSignals(signals), signals }])).toBe('watch')
  })

  test('unvalidated signals are recorded but do not add score or agreement', () => {
    const unvalidated: SignalSet = {
      ...signals,
      timeIgnoresComplexity: true,
      newAccount: true,
    }
    expect(signalCount(unvalidated)).toBe(1)
    expect(scoreSignals(unvalidated)).toBe(0.6)
    expect(verdictFor([{ score: scoreSignals(unvalidated), signals: unvalidated }])).toBe(
      'watch'
    )
  })

  test('an unvalidated account signal alone does not enter the queue', () => {
    const low: SignalSet = { ...signals, playedAboveLevel: false, newAccount: true }
    expect(signalCount(low)).toBe(0)
    expect(scoreSignals(low)).toBe(0)
    expect(verdictFor([{ score: scoreSignals(low), signals: low }])).toBe('clean')
  })

  test('the warning path stays closed while only one signal is validated', () => {
    const everySignal: SignalSet = {
      bimodalPlay: true,
      steadyThinking: true,
      timeIgnoresComplexity: true,
      engineLikeAccuracy: true,
      playedAboveLevel: true,
      newAccount: true,
      qualityDeviation: 9,
    }
    const decision = decide({
      history: {
        baselineElo: 1500,
        baselineSamples: 50,
        flaggedPlays: 50,
        reportsReceived: 0,
        baselineTrusted: true,
      },
      signals: everySignal,
      minGamesFlagged: 1,
    })
    expect(decision.action).toBe('record')
    expect(decision.agreeingSignals).toBe(1)
    expect(decision.score).toBe(0.6)
  })
})

test.describe('anti-cheat calibration gate', () => {
  const quiet = {
    bimodalPlay: 0,
    steadyThinking: 0,
    playedAboveLevel: 0,
    timeIgnoresComplexity: 0,
    engineLikeAccuracy: 0,
    newAccount: 0,
  }

  test('signal rates divide by measured seats, not games', () => {
    const report = assessCalibration({
      measuredGames: 500,
      measuredSeats: 1000,
      signalCounts: { ...quiet, playedAboveLevel: 50 },
      armed: true,
    })
    expect(report.signalRates?.playedAboveLevel).toBe(0.05)
    expect(report.highestSignalRate).toBe(0.05)
    expect(report.ready).toBe(true)
  })

  test('a signal firing above 7% of measured seats blocks calibration', () => {
    const report = assessCalibration({
      measuredGames: 500,
      measuredSeats: 1000,
      signalCounts: { ...quiet, timeIgnoresComplexity: 71 },
      armed: true,
    })
    expect(report.highestSignalRate).toBe(0.071)
    expect(report.ready).toBe(false)
    expect(report.blockers.some((blocker) => blocker.includes('7.10% of measured seats'))).toBe(
      true
    )
  })

  test('games with no signal detail cannot pass the gate', () => {
    const report = assessCalibration({
      measuredGames: 100,
      measuredSeats: 200,
      signalCounts: null,
      armed: true,
    })
    expect(report.ready).toBe(false)
    expect(report.blockers.some((blocker) => blocker.includes('No signal'))).toBe(true)
  })

  test('fewer than thirty measured games is not calibrated', () => {
    const report = assessCalibration({
      measuredGames: MIN_ANALYSED_GAMES - 1,
      measuredSeats: (MIN_ANALYSED_GAMES - 1) * 2,
      signalCounts: quiet,
      armed: true,
    })
    expect(report.ready).toBe(false)
    expect(report.gamesNeeded).toBe(1)
  })

  test('an armed detector without a consistent seat sample is blocked', () => {
    const report = assessCalibration({
      measuredGames: 100,
      measuredSeats: 100,
      signalCounts: quiet,
      armed: true,
    })
    expect(report.ready).toBe(false)
    expect(report.blockers.some((blocker) => blocker.includes('inconsistent'))).toBe(true)
  })
})
