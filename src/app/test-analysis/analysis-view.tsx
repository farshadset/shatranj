'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
} from 'react'
import { Chess, type Square } from 'chess.js'

import { AccuracyOverview, AnalysisTakeaways, describePly } from '@/components/analysis/analysis-summary'
import { AnalysisMoveList } from '@/components/analysis/analysis-move-list'
import { GameArcChart, toArcData } from '@/components/analysis/game-arc-chart'
import { EvaluationBar, formatEval } from '@/components/analysis/evaluation-bar'
import {
  MoveClassIcon,
  classColor,
  classLabel,
} from '@/components/analysis/move-class-icon'
import { ChessBoard } from '@/components/chess/chess-board'
import { PlayerStrip } from '@/components/chess/player-strip'
import type { MoveClass } from '@/lib/chess/anti-cheat/classes'
import type { GameAnalysis } from '@/lib/chess/analysis/types'
import { kingState, winningKingSquare } from '@/lib/chess/check-square'
import type { PlayerColor } from '@/lib/chess/types'

export interface AnalysisTestPayload {
  meta: {
    source: string
    gameId: string
    url: string
    analysedAt: string
    elapsedMs: number
    engineVariant: string
    engineDepth: number
    timeControl: string
    timeClass: string
    rated: boolean
    eco: string | null
    opening: string | null
    result: string
    termination: string
    white: { name: string; rating: number | null }
    black: { name: string; rating: number | null }
    moveCount: number
    finalFen: string
  }
  game: {
    startFen: string
    result: string
    moves: Array<{
      ply: number
      san: string
      fromSquare: string
      toSquare: string
      color: PlayerColor
      whiteTimeMs: number
      blackTimeMs: number
    }>
  }
  analysis: GameAnalysis
}

const PANEL_WIDTH: CSSProperties = {
  maxWidth: 'min(100%, calc(100dvh - 280px))',
}

const NAV_BUTTON =
  'flex h-10 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-[6px] bg-gradient-to-b from-[#403d39] to-[#2c2a27] px-2 text-xs font-semibold text-[#d7d3cc] shadow-[0_2px_8px_-2px_rgba(0,0,0,0.7)] transition-colors hover:from-[#4a4744] hover:to-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:from-[#38352f] disabled:to-[#2c2a27] disabled:text-[#7e766f]'

function Stat({
  label,
  value,
  ltr = false,
}: {
  label: string
  value: string
  ltr?: boolean
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-[#8f8a84]">{label}</dt>
      <dd
        dir={ltr ? 'ltr' : undefined}
        className="mt-0.5 break-words font-mono text-[13px] leading-5 text-[#f0f0f0]"
      >
        {value}
      </dd>
    </div>
  )
}

export function AnalysisTestView({
  payload,
}: {
  payload: AnalysisTestPayload
}) {
  const { meta, game, analysis } = payload

  const allMoves = useMemo(
    () =>
      [...analysis.whiteMoves, ...analysis.blackMoves].sort(
        (a, b) => a.ply - b.ply,
      ),
    [analysis.blackMoves, analysis.whiteMoves],
  )

  const moveByPly = useMemo(() => {
    const map = new Map<number, (typeof allMoves)[number]>()
    for (const move of allMoves) map.set(move.ply, move)
    return map
  }, [allMoves])

  const fens = useMemo(() => {
    const positions: string[] = [game.startFen]
    const chess = new Chess(game.startFen)
    for (const move of game.moves) {
      try {
        chess.move(move.san)
      } catch {
        break
      }
      positions.push(chess.fen())
    }
    return positions
  }, [game.moves, game.startFen])

  const maxPly = Math.max(0, allMoves.length, fens.length - 1)

  const [ply, setPly] = useState(0)
  const [perspective, setPerspective] = useState<PlayerColor>('black')

  const goTo = useCallback(
    (next: number) => {
      setPly(Math.max(0, Math.min(maxPly, next)))
    },
    [maxPly],
  )

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault()
        setPly((value) => Math.min(maxPly, value + 1))
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault()
        setPly((value) => Math.max(0, value - 1))
      } else if (event.key === 'Home') {
        event.preventDefault()
        setPly(0)
      } else if (event.key === 'End') {
        event.preventDefault()
        setPly(maxPly)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [maxPly])

  const boardFen = fens[ply] ?? game.startFen
  const currentMove = ply > 0 ? (moveByPly.get(ply) ?? null) : null

  const evalCp =
    (ply === 0
      ? (moveByPly.get(1)?.evalBeforeCp ?? null)
      : (currentMove?.evalAfterCp ?? null)) ?? null

  const lastMove = currentMove
    ? {
        from: currentMove.from as Square,
        to: currentMove.to as Square,
        san: currentMove.san,
      }
    : null

  const boardMoveBadge = currentMove
    ? {
        square: currentMove.to as Square,
        moveClass: currentMove.class as MoveClass,
      }
    : null

  const kingStateHere = useMemo(() => kingState(boardFen), [boardFen])
  const checkSquare = kingStateHere?.square ?? null
  const matedKing = kingStateHere?.checkmate
    ? {
        square: kingStateHere.square,
        color: kingStateHere.color,
      }
    : null
  const winningKing = winningKingSquare(boardFen)

  const whiteSeat = analysis.white
  const blackSeat = analysis.black
  const topSeat = perspective === 'white' ? blackSeat : whiteSeat
  const bottomSeat = perspective === 'white' ? whiteSeat : blackSeat

  const resultLabel = analysis.result.label || meta.result
  const arcData = useMemo(
    () => toArcData(analysis.whiteMoves, analysis.blackMoves),
    [analysis.blackMoves, analysis.whiteMoves],
  )

  const activePly = ply === 0 ? null : ply

  const renderStrip = (seat: typeof whiteSeat) => (
    <PlayerStrip
      color={seat.color}
      name={seat.name}
      playerId={seat.playerId}
      rating={seat.rating}
      deviation={null}
      isBot={seat.isBot}
      botRating={seat.botRating}
      fen={boardFen}
      remainingMs={0}
      activeSince={null}
      running={false}
      result={null}
      testIdPrefix={seat.color === perspective ? 'own' : 'opponent'}
      showClock={false}
    />
  )

  return (
    <main className="flex h-[100dvh] flex-col overflow-x-hidden overflow-y-auto bg-[#1E1E1E] text-[#f0f0f0] lg:h-screen lg:flex-row lg:overflow-hidden lg:bg-[#262626] lg:pb-2">
      <div className="mx-auto flex w-full min-w-0 flex-1 flex-col gap-3 lg:min-h-0 lg:overflow-hidden">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#3f3b38] bg-[#1E1E1E] px-3 py-2 lg:px-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="text-sm font-bold text-[#f0f0f0]">
              آزمایش تحلیل بازی
            </h1>
            <span className="rounded-[3px] bg-[#403d39] px-1.5 py-0.5 text-[11px] text-[#b9b5ae]">
              chess.com
            </span>
            <span className="text-xs text-[#b9b5ae]">
              {resultLabel} · <span dir="ltr">{meta.result}</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#b9b5ae]">
            <span dir="ltr" className="font-mono">
              {meta.engineVariant} · depth {meta.engineDepth}
            </span>
            <span>{(meta.elapsedMs / 1000).toFixed(1)} ثانیه</span>
            <a
              href={meta.url}
              target="_blank"
              rel="noreferrer"
              className="rounded-[3px] bg-[#403d39] px-1.5 py-0.5 text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
            >
              بازی در chess.com
            </a>
            <button
              type="button"
              onClick={() =>
                setPerspective((value) =>
                  value === 'white' ? 'black' : 'white',
                )
              }
              className="cursor-pointer rounded-[3px] bg-[#403d39] px-1.5 py-0.5 text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
            >
              چرخش صفحه
            </button>
          </div>
        </header>

        <section className="grid flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] gap-x-4 gap-y-0 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[minmax(0,1fr)] lg:gap-y-4">
          <div className="flex flex-col items-center gap-3 bg-[#1E1E1E] pb-4 pt-4 lg:self-start">
            <div className="relative mx-auto flex w-full flex-col" style={PANEL_WIDTH}>
              <div className="overflow-hidden rounded-t-[4px]">
                {renderStrip(topSeat)}
              </div>
              <div className="flex items-stretch">
                <div className="min-w-0 flex-1">
                  <ChessBoard
                    fen={boardFen}
                    lastMove={lastMove}
                    perspective={perspective}
                    selectedSquare={null}
                    highlightedMoves={[]}
                    onSquareClick={() => undefined}
                    disabled
                    moveClassBadge={boardMoveBadge}
                    checkSquare={checkSquare}
                    checkmate={matedKing}
                    winningKing={winningKing}
                  />
                </div>
                <EvaluationBar cp={evalCp} perspective={perspective} className="w-[20px]" />
              </div>
              <div className="overflow-hidden rounded-b-[4px]">
                {renderStrip(bottomSeat)}
              </div>
            </div>

            <div className="mx-auto w-full" style={PANEL_WIDTH}>
              <div className="flex items-stretch gap-1">
                <button
                  type="button"
                  className={NAV_BUTTON}
                  disabled={ply <= 0}
                  onClick={() => goTo(0)}
                >
                  ابتدا
                </button>
                <button
                  type="button"
                  className={NAV_BUTTON}
                  disabled={ply <= 0}
                  onClick={() => goTo(ply - 1)}
                >
                  حرکت قبل
                </button>
                <button
                  type="button"
                  className={NAV_BUTTON}
                  disabled={ply >= maxPly}
                  onClick={() => goTo(ply + 1)}
                >
                  حرکت بعد
                </button>
                <button
                  type="button"
                  className={NAV_BUTTON}
                  disabled={ply >= maxPly}
                  onClick={() => goTo(maxPly)}
                >
                  انتها
                </button>
              </div>
              <input
                type="range"
                min={0}
                max={maxPly}
                step={1}
                value={ply}
                dir="ltr"
                aria-label="جابه‌جایی بین حرکت‌ها"
                onChange={(event) => goTo(Number(event.target.value))}
                className="mt-2 w-full cursor-pointer accent-[#81b64c]"
              />
              <div className="mt-1 flex items-center justify-between text-[11px] text-[#b9b5ae]">
                <span>
                  {currentMove
                    ? `${describePly(currentMove)}${currentMove.color === 'white' ? '' : ''}`
                    : 'موقعیت شروع'}
                </span>
                <span dir="ltr" className="font-mono">
                  {ply} / {maxPly}
                </span>
              </div>
            </div>

            <div className="mx-auto w-full" style={PANEL_WIDTH}>
              <div className="rounded-[4px] border border-[#3f3b38] bg-[#262626] p-3">
                {currentMove ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#f0f0f0]">
                        {describePly(currentMove)}
                      </span>
                      <span
                        dir="ltr"
                        className="rounded-[3px] bg-[#403d39] px-1.5 py-0.5 font-mono text-sm font-bold text-[#f0f0f0]"
                      >
                        {currentMove.san}
                      </span>
                      <span
                        className="inline-flex items-center gap-1.5 text-sm font-semibold"
                        style={{ color: classColor(currentMove.class) }}
                      >
                        <MoveClassIcon
                          moveClass={currentMove.class as MoveClass}
                          size={22}
                        />
                        {classLabel(currentMove.class)}
                      </span>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                      <Stat
                        label="ارزیابی پس از حرکت"
                        value={formatEval(currentMove.evalAfterCp)}
                        ltr
                      />
                      <Stat
                        label="ارزیابی قبل ← بعد"
                        value={`${formatEval(currentMove.evalBeforeCp)} → ${formatEval(currentMove.evalAfterCp)}`}
                        ltr
                      />
                      <Stat
                        label="افت شانس برد"
                        value={`${(currentMove.expectedPointsLost * 100).toFixed(1)}٪`}
                      />
                      <Stat
                        label="وقت فکر"
                        value={
                          currentMove.thinkMs > 0
                            ? `${(currentMove.thinkMs / 1000).toFixed(1)} ثانیه`
                            : '—'
                        }
                      />
                      <Stat
                        label="بهترین حرکت"
                        value={
                          currentMove.bestMoveSan ??
                          (currentMove.isBestMove ? 'خودِ حرکت' : '—')
                        }
                        ltr={currentMove.bestMoveSan !== null}
                      />
                      <Stat
                        label="امتیاز موتور"
                        value={`${currentMove.isBestMove ? 'بهترین حرکت' : 'بهتر بود'}`}
                      />
                    </dl>
                    {currentMove.note ? (
                      <p className="mt-3 text-xs leading-6 text-[#b9b5ae]">
                        {currentMove.note}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-xs leading-6 text-[#b9b5ae]">
                    موقعیت شروع بازی. با دکمه‌ها، اسلایدر یا کلیدهای جهت‌نما
                    حرکت‌ها را مرور کنید.
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="flex w-full flex-col gap-3 overflow-hidden bg-[#1E1E1E] pt-4 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pt-0">
            <section className="rounded-[4px] bg-[#1E1E1E] p-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-sm font-bold text-[#f0f0f0]">خلاصه بازی</h2>
                <span className="text-xs text-[#b9b5ae]">
                  {resultLabel} · <span dir="ltr">{meta.result}</span>
                </span>
              </div>
              <p className="mt-1 text-[11px] text-[#8f8a84]">
                {meta.termination}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="min-w-0 rounded-[3px] border border-[#3f3b38] p-2">
                  <p className="truncate text-[#b9b5ae]" title={meta.white.name}>
                    سفید · {meta.white.name}
                  </p>
                  <p className="mt-1 text-[#f0f0f0]">
                    ریتینگ chess.com:{' '}
                    <span dir="ltr">{meta.white.rating ?? '—'}</span>
                  </p>
                  <p className="text-[#f0f0f0]">
                    دقت:{' '}
                    {analysis.white.accuracy === null
                      ? '—'
                      : analysis.white.accuracy.toFixed(1)}
                  </p>
                  <p className="text-[#f0f0f0]">
                    Elo برآوردی:{' '}
                    {analysis.white.estimatedElo === null
                      ? '—'
                      : analysis.white.estimatedElo}
                  </p>
                </div>
                <div className="min-w-0 rounded-[3px] border border-[#3f3b38] p-2">
                  <p className="truncate text-[#b9b5ae]" title={meta.black.name}>
                    مشکی · {meta.black.name}
                  </p>
                  <p className="mt-1 text-[#f0f0f0]">
                    ریتینگ chess.com:{' '}
                    <span dir="ltr">{meta.black.rating ?? '—'}</span>
                  </p>
                  <p className="text-[#f0f0f0]">
                    دقت:{' '}
                    {analysis.black.accuracy === null
                      ? '—'
                      : analysis.black.accuracy.toFixed(1)}
                  </p>
                  <p className="text-[#f0f0f0]">
                    Elo برآوردی:{' '}
                    {analysis.black.estimatedElo === null
                      ? '—'
                      : analysis.black.estimatedElo}
                  </p>
                </div>
              </div>
              <p className="mt-2 text-[11px] leading-5 text-[#8f8a84]">
                کنترل زمان: <span dir="ltr">{meta.timeControl}</span> ثانیه ·{' '}
                {meta.rated ? 'رتبه‌بندی‌شده' : 'دوستانه'} ·{' '}
                {meta.moveCount} نیم‌حرکت · بررسی‌شده {analysis.reviewedPlies}{' '}
                از {analysis.totalPlies}
              </p>
              {meta.eco ? (
                <p className="mt-1 text-[11px]">
                  <a
                    href={meta.eco}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#9bbf6b] hover:underline"
                  >
                    گشایش در chess.com
                  </a>
                </p>
              ) : null}
            </section>

            <GameArcChart
              data={arcData}
              totalPlies={analysis.totalPlies}
              activePly={activePly}
              onSelectPly={goTo}
            />

            {analysis.available ? (
              <AccuracyOverview
                white={whiteSeat}
                black={blackSeat}
                perspective={perspective}
              />
            ) : (
              <section className="rounded-[4px] bg-[#1E1E1E] p-3.5">
                <p className="text-sm leading-6 text-[#b9b5ae]">
                  {analysis.unavailableReason ?? 'تحلیل در دسترس نیست.'}
                </p>
              </section>
            )}

            <AnalysisTakeaways
              whiteMoves={analysis.whiteMoves}
              blackMoves={analysis.blackMoves}
              white={whiteSeat}
              black={blackSeat}
              perspective={perspective}
              onSelectPly={goTo}
            />

            <div className="shrink-0">
              <AnalysisMoveList
                moves={allMoves}
                activePly={activePly}
                onSelectPly={goTo}
              />
            </div>
          </div>
        </section>
      </div>
    </main>
  )
}
