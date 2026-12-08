'use client'

import { useMemo, useState } from 'react'

import { CoachPanel } from '@/components/analysis/coach-panel'
import { coachLine } from '@/lib/coach/commentary'
import { COACHES, type CoachId } from '@/lib/coach/personas'
import { situationAt } from '@/lib/coach/situation'
import { openingAt } from '@/lib/coach/openings'
import type { AnalysisMove } from '@/lib/chess/analysis/types'

/**
 * A no-auth window into the coach bubble.
 *
 * The review page it normally lives on needs a finished game and a signed-in
 * reader, which is exactly what a local checkout cannot offer when the only
 * sign-in it has configured is Google. This page renders the same component with
 * the same generator over a handful of fixed moves, so the three voices can be
 * compared without a database, an engine or an account.
 */
const SAMPLE_MOVES: AnalysisMove[] = [
  {
    ply: 1,
    san: 'e4',
    from: 'e2',
    to: 'e4',
    piece: 'p',
    color: 'white',
    class: 'book',
    expectedPointsLost: 0,
    cpLoss: 0,
    isBestMove: true,
    bestMoveSan: null,
    bestMoveFrom: null,
    bestMoveTo: null,
    note: null,
    evalBeforeCp: 20,
    evalAfterCp: 25,
    thinkMs: 1100,
  },
  {
    ply: 2,
    san: 'Nf6',
    from: 'g8',
    to: 'f6',
    piece: 'n',
    color: 'black',
    class: 'best',
    expectedPointsLost: 0,
    cpLoss: 0,
    isBestMove: true,
    bestMoveSan: null,
    bestMoveFrom: null,
    bestMoveTo: null,
    note: null,
    evalBeforeCp: 25,
    evalAfterCp: 20,
    thinkMs: 2400,
  },
  {
    ply: 3,
    san: 'Qh5',
    from: 'd1',
    to: 'h5',
    piece: 'q',
    color: 'white',
    class: 'blunder',
    expectedPointsLost: 0.3,
    cpLoss: 340,
    isBestMove: false,
    bestMoveSan: 'Nc3',
    bestMoveFrom: 'b1',
    bestMoveTo: 'c3',
    note: null,
    evalBeforeCp: 20,
    evalAfterCp: -300,
    thinkMs: 800,
  },
  {
    ply: 4,
    san: 'Nxh5',
    from: 'f6',
    to: 'h5',
    piece: 'n',
    color: 'black',
    class: 'brilliant',
    expectedPointsLost: 0,
    cpLoss: 0,
    isBestMove: true,
    bestMoveSan: null,
    bestMoveFrom: null,
    bestMoveTo: null,
    note: null,
    evalBeforeCp: -300,
    evalAfterCp: -350,
    thinkMs: 5000,
  },
  {
    ply: 5,
    san: 'Bc4',
    from: 'f1',
    to: 'c4',
    piece: 'b',
    color: 'white',
    class: 'inaccuracy',
    expectedPointsLost: 0.06,
    cpLoss: 75,
    isBestMove: false,
    bestMoveSan: 'Nf3',
    bestMoveFrom: 'g1',
    bestMoveTo: 'f3',
    note: null,
    evalBeforeCp: -350,
    evalAfterCp: -430,
    thinkMs: 3100,
  },
  {
    ply: 6,
    san: 'd5',
    from: 'd7',
    to: 'd5',
    piece: 'p',
    color: 'black',
    class: 'mistake',
    expectedPointsLost: 0.16,
    cpLoss: 180,
    isBestMove: false,
    bestMoveSan: 'exd5',
    bestMoveFrom: 'e4',
    bestMoveTo: 'd5',
    note: null,
    evalBeforeCp: -430,
    evalAfterCp: -250,
    thinkMs: 900,
  },
]


/** One sample move, with only the fields a coach reads set by the caller. */
function sampleMove(
  ply: number,
  san: string,
  from: string,
  to: string,
  overrides: Partial<AnalysisMove> = {},
): AnalysisMove {
  return {
    ply,
    san,
    from,
    to,
    piece: san[0].toLowerCase(),
    color: ply % 2 === 1 ? 'white' : 'black',
    class: 'good',
    expectedPointsLost: 0.02,
    cpLoss: 30,
    isBestMove: false,
    bestMoveSan: null,
    bestMoveFrom: null,
    bestMoveTo: null,
    note: null,
    evalBeforeCp: 0,
    evalAfterCp: 0,
    thinkMs: 2000,
    ...overrides,
  }
}

/** Fool's mate, so the coach has a real checkmate to react to. */
const MATE_LINE: AnalysisMove[] = [
  sampleMove(1, 'f3', 'f2', 'f3', {
    class: 'mistake',
    cpLoss: 120,
    evalBeforeCp: 20,
    evalAfterCp: -60,
    expectedPointsLost: 0.08,
  }),
  sampleMove(2, 'e5', 'e7', 'e5', {
    class: 'best',
    isBestMove: true,
    cpLoss: 0,
    evalBeforeCp: -60,
    evalAfterCp: -40,
  }),
  sampleMove(3, 'g4', 'g2', 'g4', {
    class: 'blunder',
    cpLoss: 500,
    evalBeforeCp: -40,
    evalAfterCp: -900,
    expectedPointsLost: 0.4,
  }),
  sampleMove(4, 'Qh4#', 'd8', 'h4', {
    class: 'best',
    isBestMove: true,
    cpLoss: 0,
    evalBeforeCp: -900,
    evalAfterCp: -10000,
  }),
]

/** Knights out and back until the position repeats for the third time. */
const REPETITION_LINE: AnalysisMove[] = [
  sampleMove(1, 'Nf3', 'g1', 'f3', { class: 'book', cpLoss: 0, isBestMove: true }),
  sampleMove(2, 'Nf6', 'g8', 'f6', { class: 'book', cpLoss: 0, isBestMove: true }),
  sampleMove(3, 'Ng1', 'f3', 'g1', { class: 'best', cpLoss: 0, isBestMove: true }),
  sampleMove(4, 'Ng8', 'f6', 'g8', { class: 'best', cpLoss: 0, isBestMove: true }),
  sampleMove(5, 'Nf3', 'g1', 'f3', { class: 'best', cpLoss: 0, isBestMove: true }),
  sampleMove(6, 'Nf6', 'g8', 'f6', { class: 'best', cpLoss: 0, isBestMove: true }),
  sampleMove(7, 'Ng1', 'f3', 'g1', { class: 'best', cpLoss: 0, isBestMove: true }),
  sampleMove(8, 'Ng8', 'f6', 'g8', { class: 'best', cpLoss: 0, isBestMove: true }),
]

/** The Italian Game, as the lessons page teaches it, so the opening is named. */
const OPENING_LINE: AnalysisMove[] = [
  sampleMove(1, 'e4', 'e2', 'e4', { class: 'book', cpLoss: 0, isBestMove: true }),
  sampleMove(2, 'e5', 'e7', 'e5', { class: 'book', cpLoss: 0, isBestMove: true }),
  sampleMove(3, 'Nf3', 'g1', 'f3', { class: 'book', cpLoss: 0, isBestMove: true }),
  sampleMove(4, 'Nc6', 'b8', 'c6', { class: 'book', cpLoss: 0, isBestMove: true }),
  sampleMove(5, 'Bc4', 'f1', 'c4', { class: 'book', cpLoss: 0, isBestMove: true }),
  sampleMove(6, 'Bc5', 'f8', 'c5', { class: 'book', cpLoss: 0, isBestMove: true }),
  sampleMove(7, 'c3', 'c2', 'c3', { class: 'book', cpLoss: 0, isBestMove: true }),
  sampleMove(8, 'Nf6', 'g8', 'f6', { class: 'book', cpLoss: 0, isBestMove: true }),
]

const SCENARIOS = [
  { label: 'نمونهٔ ترکیبی', moves: SAMPLE_MOVES },
  { label: 'مات احمقانه', moves: MATE_LINE },
  { label: 'تکرار و مساوی', moves: REPETITION_LINE },
  { label: 'افتتاحیه', moves: OPENING_LINE },
]

export default function CoachPreviewPage() {
  const [coachId, setCoachId] = useState<CoachId>('ostad')
  const [scenarioIndex, setScenarioIndex] = useState(0)
  const [moveIndex, setMoveIndex] = useState(2)

  const moves = SCENARIOS[scenarioIndex].moves
  const boundedIndex = Math.min(moveIndex, moves.length - 1)
  const selected = moves[boundedIndex]
  const mover = selected.color === 'white' ? 'سفید' : 'مشکی'
  const situation = useMemo(
    () => situationAt(moves, boundedIndex),
    [moves, boundedIndex],
  )
  const opening = useMemo(
    () => openingAt(moves.slice(0, boundedIndex + 1).map((move) => move.san)),
    [moves, boundedIndex],
  )
  const lineFor = (id: CoachId) =>
    coachLine(id, {
      move: selected,
      mover,
      gameKey: 'coach-preview',
      history: moves.slice(0, boundedIndex),
      situation,
      opening,
    })
  const line = useMemo(
    () => lineFor(coachId),
    // lineFor is derived from these values and nothing else.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [coachId, boundedIndex, scenarioIndex],
  )

  return (
    <main
      dir="rtl"
      className="min-h-screen bg-[#1e1e1e] px-4 py-10 text-[#f0f0f0]"
    >
      <div className="mx-auto flex max-w-md flex-col gap-4">
        <header>
          <h1 className="text-lg font-bold">پیش‌نمایش کوچ تحلیل</h1>
          <p className="mt-1 text-sm leading-6 text-[#b9b5ae]">
            همان کامپوننت و همان جمله‌ساز صفحهٔ تحلیل، بدون نیاز به حساب یا بازی.
            یک حرکت را انتخاب کن و کوچ را عوض کن.
          </p>
        </header>

        <div className="flex flex-wrap gap-1.5" role="list" aria-label="سناریوها">
          {SCENARIOS.map((scenario, index) => (
            <button
              key={scenario.label}
              type="button"
              onClick={() => {
                setScenarioIndex(index)
                setMoveIndex(scenario.moves.length - 1)
              }}
              className={[
                'rounded-[4px] border px-2 py-1 text-xs font-semibold transition-colors',
                index === scenarioIndex
                  ? 'border-[#81b64c] bg-[#33302c] text-[#f0f0f0]'
                  : 'border-[#3a3734] bg-[#1f1d1b] text-[#b9b5ae] hover:text-[#f0f0f0]',
              ].join(' ')}
            >
              {scenario.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-1.5" role="list" aria-label="حرکت‌های نمونه">
          {moves.map((move, index) => (
            <button
              key={move.ply}
              type="button"
              onClick={() => setMoveIndex(index)}
              className={[
                'rounded-[4px] border px-2 py-1 font-mono text-xs transition-colors',
                index === boundedIndex
                  ? 'border-[#81b64c] bg-[#33302c] text-[#f0f0f0]'
                  : 'border-[#3a3734] bg-[#1f1d1b] text-[#b9b5ae] hover:text-[#f0f0f0]',
              ].join(' ')}
            >
              {Math.ceil(move.ply / 2)}.{move.san}
            </button>
          ))}
        </div>

        <CoachPanel coachId={coachId} onChange={setCoachId} line={line} />

        <section className="rounded-[6px] border border-[#3a3734] bg-[#262421] p-3">
          <h2 className="text-xs font-semibold text-[#b9b5ae]">
            همان حرکت، سه لحن
          </h2>
          <ul className="mt-2 flex flex-col gap-2">
            {COACHES.map((coach) => (
              <li key={coach.id} className="text-sm leading-6">
                <span className="font-semibold" style={{ color: coach.color }}>
                  {coach.name}:
                </span>{' '}
                <span className="text-[#d8d4ce]">{lineFor(coach.id)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  )
}
