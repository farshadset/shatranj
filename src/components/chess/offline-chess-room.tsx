'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chess, Square } from 'chess.js'
import { ChessBoard } from './chess-board'
import { MoveList } from './move-list'
import { PlayerBar } from './player-bar'
import { MoveHistoryEntry, PieceCode, PlayerColor, RoomSnapshot } from '@/lib/chess/types'
import { BOT_LEVELS, BotLevel, DEFAULT_BOT_LEVEL_ID, getBotLevel } from '@/lib/chess/bot-levels'

const BOT_ROOM_ID = 'BOT'
const BOT_LEVEL_STORAGE_KEY = 'offline-chess-bot-level'
type PromotionPiece = 'q' | 'r' | 'b' | 'n'
type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k'
type BotStatus = RoomSnapshot['status'] | 'resigned'

interface PendingPromotion {
  from: Square
  to: Square
  color: 'w' | 'b'
  options: PromotionPiece[]
}

interface TimeControlOption {
  id: string
  label: string
  minutes: number
  incrementSeconds: number
}

const TIME_CONTROLS: TimeControlOption[] = [
  { id: 'blitz', label: '۲+۱', minutes: 2, incrementSeconds: 1 },
  { id: 'rapid', label: '۵+۲', minutes: 5, incrementSeconds: 2 },
  { id: 'classical', label: '۱۰+۵', minutes: 10, incrementSeconds: 5 },
]

const PIECE_VALUES: Record<PieceType, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
}

const PIECE_IMAGE: Record<`${'w' | 'b'}${PieceType}`, string> = {
  wp: '/chess/pieces/cburnett/wP.svg',
  wn: '/chess/pieces/cburnett/wN.svg',
  wb: '/chess/pieces/cburnett/wB.svg',
  wr: '/chess/pieces/cburnett/wR.svg',
  wq: '/chess/pieces/cburnett/wQ.svg',
  wk: '/chess/pieces/cburnett/wK.svg',
  bp: '/chess/pieces/cburnett/bP.svg',
  bn: '/chess/pieces/cburnett/bN.svg',
  bb: '/chess/pieces/cburnett/bB.svg',
  br: '/chess/pieces/cburnett/bR.svg',
  bq: '/chess/pieces/cburnett/bQ.svg',
  bk: '/chess/pieces/cburnett/bK.svg',
}

const PROMOTION_ICON_BY_COLOR: Record<'w' | 'b', Record<PromotionPiece, string>> = {
  w: {
    q: '/chess/pieces/cburnett/wQ.svg',
    r: '/chess/pieces/cburnett/wR.svg',
    b: '/chess/pieces/cburnett/wB.svg',
    n: '/chess/pieces/cburnett/wN.svg',
  },
  b: {
    q: '/chess/pieces/cburnett/bQ.svg',
    r: '/chess/pieces/cburnett/bR.svg',
    b: '/chess/pieces/cburnett/bB.svg',
    n: '/chess/pieces/cburnett/bN.svg',
  },
}

function evaluateMaterial(chess: Chess): number {
  let score = 0
  for (const rank of chess.board()) {
    for (const piece of rank) {
      if (!piece) continue
      const pieceValue = PIECE_VALUES[piece.type as PieceType] ?? 0
      score += piece.color === 'b' ? pieceValue : -pieceValue
    }
  }
  return score
}

function centerBonus(square: string): number {
  const file = square.charCodeAt(0) - 'a'.charCodeAt(0)
  const rank = Number(square[1]) - 1
  const distanceFromCenter = Math.abs(file - 3.5) + Math.abs(rank - 3.5)
  return Math.round((4 - distanceFromCenter) * 8)
}

function scoreMove(chess: Chess, move: ReturnType<Chess['moves']>[number], level: BotLevel): number {
  const candidate = new Chess(chess.fen())
  const result = candidate.move({
    from: move.from,
    to: move.to,
    promotion: move.promotion,
  })
  if (!result) {
    return Number.NEGATIVE_INFINITY
  }

  if (candidate.isCheckmate()) {
    return 100000
  }

  let score = evaluateMaterial(candidate)
  score += centerBonus(result.to)
  if (candidate.isCheck()) {
    score += 35
  }
  if (result.captured) {
    score += PIECE_VALUES[result.captured as PieceType] ?? 0
  }
  if (result.promotion) {
    score += 80
  }

  score += (Math.random() * 2 - 1) * level.randomNoise
  return score
}

function chooseBotMove(chess: Chess, level: BotLevel) {
  const legalMoves = chess.moves({ verbose: true })
  if (legalMoves.length === 0) {
    return null
  }

  if (Math.random() < level.blunderChance) {
    return legalMoves[Math.floor(Math.random() * legalMoves.length)]
  }

  let bestMove = legalMoves[0]
  let bestScore = Number.NEGATIVE_INFINITY
  for (const legalMove of legalMoves) {
    const score = scoreMove(chess, legalMove, level)
    if (score > bestScore) {
      bestScore = score
      bestMove = legalMove
    }
  }
  return bestMove
}

function describeDraw(chess: Chess): string {
  if (chess.isStalemate()) return 'پات — حریف مهره‌ای برای حرکت ندارد'
  if (chess.isThreefoldRepetition()) return 'تکرار سه‌باره'
  if (chess.isInsufficientMaterial()) return 'مهره ناکافی'
  if (chess.isDrawByFiftyMoves()) return 'قانون ۵۰ حرکت'
  return 'مساوی'
}

function formatClock(ms: number): string {
  if (ms <= 0) return '۰۰:۰۰'
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  const pad = (value: number) => value.toString().padStart(2, '0')
  return `${pad(minutes)}:${pad(seconds)}`
}

function buildSnapshot(input: {
  chess: Chess
  lastMove: RoomSnapshot['lastMove']
  moves: MoveHistoryEntry[]
  botName: string
  timeControlMs: number
  incrementMs: number
  whiteTimeMs: number
  blackTimeMs: number
}): RoomSnapshot {
  const { chess, lastMove, moves, botName, timeControlMs, incrementMs, whiteTimeMs, blackTimeMs } = input
  let status: RoomSnapshot['status'] = 'active'
  let winner: RoomSnapshot['winner'] = null
  let drawReason: string | null = null

  if (chess.isCheckmate()) {
    status = 'checkmate'
    winner = chess.turn() === 'w' ? 'black' : 'white'
  } else if (chess.isDraw()) {
    status = 'draw'
    drawReason = describeDraw(chess)
  }

  const now = Date.now()
  return {
    roomId: BOT_ROOM_ID,
    status,
    fen: chess.fen(),
    pgn: chess.pgn(),
    turn: chess.turn() === 'w' ? 'white' : 'black',
    winner,
    drawReason,
    lastMove,
    chatMessages: [],
    moves,
    players: {
      white: { id: 'bot-local', name: 'شما', color: 'white' },
      black: { id: 'bot-opponent', name: botName, color: 'black' },
    },
    spectatorCount: 0,
    timeControlMs,
    incrementMs,
    whiteTimeMs,
    blackTimeMs,
    activeSince: now,
    createdAt: now,
    updatedAt: now,
  }
}

function collectCapturedPieces(chess: Chess, capturedBy: 'w' | 'b'): string[] {
  const board = chess.board()
  const counts: Record<string, number> = {}
  for (const rank of board) {
    for (const piece of rank) {
      if (!piece) continue
      if (piece.color === capturedBy) continue
      const key = `${capturedBy === 'w' ? 'b' : 'w'}${piece.type}`
      counts[key] = (counts[key] ?? 0) + 1
    }
  }
  return Object.entries(counts).flatMap(([key, count]) => Array.from({ length: count }, () => PIECE_IMAGE[key as 'wp']))
}

export function OfflineChessRoom() {
  const botTimerRef = useRef<number | null>(null)
  const clockTimerRef = useRef<number | null>(null)
  const lastTickRef = useRef<number | null>(null)
  const [botLevelId, setBotLevelId] = useState(DEFAULT_BOT_LEVEL_ID)
  const [timeControlId, setTimeControlId] = useState(TIME_CONTROLS[1].id)
  const [snapshot, setSnapshot] = useState<RoomSnapshot>(() => {
    const chess = new Chess()
    const control = TIME_CONTROLS[1]
    return buildSnapshot({
      chess,
      lastMove: null,
      moves: [],
      botName: getBotLevel(DEFAULT_BOT_LEVEL_ID).label,
      timeControlMs: control.minutes * 60000,
      incrementMs: control.incrementSeconds * 1000,
      whiteTimeMs: control.minutes * 60000,
      blackTimeMs: control.minutes * 60000,
    })
  })
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null)
  const [moveTargets, setMoveTargets] = useState<Square[]>([])
  const [error, setError] = useState<string | null>(null)
  const [isBotThinking, setIsBotThinking] = useState(false)
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null)
  const [didResign, setDidResign] = useState(false)
  const [showSettings, setShowSettings] = useState(false)

  const botLevel = useMemo(() => getBotLevel(botLevelId), [botLevelId])
  const timeControl = useMemo(
    () => TIME_CONTROLS.find((option) => option.id === timeControlId) ?? TIME_CONTROLS[1],
    [timeControlId]
  )
  const chessState = useMemo(() => new Chess(snapshot.fen), [snapshot.fen])
  const isGameActive = snapshot.status === 'active' && !didResign
  const isPlayerTurn = isGameActive && snapshot.turn === 'white'

  const clearSelection = () => {
    setSelectedSquare(null)
    setMoveTargets([])
  }

  const clearTimers = useCallback(() => {
    if (botTimerRef.current) {
      window.clearTimeout(botTimerRef.current)
      botTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    const saved = localStorage.getItem(BOT_LEVEL_STORAGE_KEY)?.trim()
    if (saved && BOT_LEVELS.some((level) => level.id === saved)) {
      setBotLevelId(saved)
    }
  }, [])

  useEffect(() => {
    localStorage.setItem(BOT_LEVEL_STORAGE_KEY, botLevelId)
  }, [botLevelId])

  useEffect(() => {
    return () => {
      if (botTimerRef.current) {
        window.clearTimeout(botTimerRef.current)
        botTimerRef.current = null
      }
      if (clockTimerRef.current) {
        window.clearInterval(clockTimerRef.current)
        clockTimerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (!isGameActive) {
      if (clockTimerRef.current) {
        window.clearInterval(clockTimerRef.current)
        clockTimerRef.current = null
      }
      return
    }

    lastTickRef.current = Date.now()
    clockTimerRef.current = window.setInterval(() => {
      const now = Date.now()
      const previous = lastTickRef.current ?? now
      const elapsed = now - previous
      lastTickRef.current = now

      setSnapshot((current) => {
        if (current.status !== 'active') return current
        const activeIsWhite = current.turn === 'white'
        const remaining = activeIsWhite ? current.whiteTimeMs : current.blackTimeMs
        const next = Math.max(0, remaining - elapsed)
        if (next === 0) {
          if (clockTimerRef.current) {
            window.clearInterval(clockTimerRef.current)
            clockTimerRef.current = null
          }
          return {
            ...current,
            status: 'timeout',
            winner: activeIsWhite ? 'black' : 'white',
            whiteTimeMs: activeIsWhite ? 0 : current.whiteTimeMs,
            blackTimeMs: activeIsWhite ? current.blackTimeMs : 0,
          }
        }
        return activeIsWhite
          ? { ...current, whiteTimeMs: next }
          : { ...current, blackTimeMs: next }
      })
    }, 200)

    return () => {
      if (clockTimerRef.current) {
        window.clearInterval(clockTimerRef.current)
        clockTimerRef.current = null
      }
    }
  }, [isGameActive])

  const whiteCaptured = useMemo(() => collectCapturedPieces(chessState, 'w'), [chessState])
  const blackCaptured = useMemo(() => collectCapturedPieces(chessState, 'b'), [chessState])

  const applyBotMove = useCallback(
    (chessAfterPlayer: Chess, baseMoves: MoveHistoryEntry[]) => {
      if (chessAfterPlayer.isGameOver()) {
        const latestMoveSan = baseMoves[baseMoves.length - 1]?.san ?? ''
        setSnapshot((current) =>
          buildSnapshot({
            chess: chessAfterPlayer,
            lastMove: current.lastMove?.san === latestMoveSan ? current.lastMove : null,
            moves: baseMoves,
            botName: botLevel.label,
            timeControlMs: current.timeControlMs,
            incrementMs: current.incrementMs,
            whiteTimeMs: current.whiteTimeMs,
            blackTimeMs: current.blackTimeMs,
          })
        )
        return
      }

      setIsBotThinking(true)
      const delayMs = botLevel.thinkTimeMs + Math.floor(Math.random() * botLevel.randomDelayMs)
      botTimerRef.current = window.setTimeout(() => {
        const botMove = chooseBotMove(chessAfterPlayer, botLevel)
        if (!botMove) {
          setIsBotThinking(false)
          botTimerRef.current = null
          return
        }
        const result = chessAfterPlayer.move({
          from: botMove.from,
          to: botMove.to,
          promotion: botMove.promotion,
        })
        if (!result) {
          setIsBotThinking(false)
          botTimerRef.current = null
          return
        }
        setSnapshot((current) => {
          const nextMoves: MoveHistoryEntry[] = [
            ...baseMoves,
            {
              from: result.from,
              to: result.to,
              san: result.san,
              piece: `${result.color}${result.piece}` as PieceCode,
              createdAt: Date.now(),
              whiteTimeMs: current.whiteTimeMs,
              blackTimeMs: current.blackTimeMs,
            },
          ]
          return buildSnapshot({
            chess: chessAfterPlayer,
            lastMove: { from: result.from, to: result.to, san: result.san },
            moves: nextMoves,
            botName: botLevel.label,
            timeControlMs: current.timeControlMs,
            incrementMs: current.incrementMs,
            whiteTimeMs: current.whiteTimeMs + current.incrementMs,
            blackTimeMs: current.blackTimeMs,
          })
        })
        setIsBotThinking(false)
        botTimerRef.current = null
      }, delayMs)
    },
    [botLevel]
  )

  const commitPlayerMove = (
    move: { from: Square; to: Square; promotion?: PromotionPiece }
  ): MoveHistoryEntry[] | null => {
    const moveResult = chessState.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion,
    })
    if (!moveResult) {
      setError('حرکت نامعتبر بود.')
      clearSelection()
      setPendingPromotion(null)
      return null
    }
    const entry: MoveHistoryEntry = {
      from: moveResult.from,
      to: moveResult.to,
      san: moveResult.san,
      piece: `${moveResult.color}${moveResult.piece}` as PieceCode,
      createdAt: Date.now(),
      whiteTimeMs: snapshot.whiteTimeMs,
      blackTimeMs: snapshot.blackTimeMs,
    }
    const nextMoves = [...snapshot.moves, entry]
    setSnapshot((current) =>
      buildSnapshot({
        chess: chessState,
        lastMove: { from: moveResult.from, to: moveResult.to, san: moveResult.san },
        moves: nextMoves,
        botName: botLevel.label,
        timeControlMs: current.timeControlMs,
        incrementMs: current.incrementMs,
        whiteTimeMs: current.whiteTimeMs + current.incrementMs,
        blackTimeMs: current.blackTimeMs,
      })
    )
    setError(null)
    clearSelection()
    setPendingPromotion(null)
    return nextMoves
  }

  const handleSquareClick = (square: Square) => {
    if (!isPlayerTurn || isBotThinking || pendingPromotion) return

    if (!selectedSquare) {
      const piece = chessState.get(square)
      if (!piece || piece.color !== 'w') return
      setSelectedSquare(square)
      setMoveTargets(chessState.moves({ square, verbose: true }).map((move) => move.to as Square))
      return
    }

    if (square === selectedSquare) {
      clearSelection()
      return
    }

    if (!moveTargets.includes(square)) {
      const piece = chessState.get(square)
      if (piece && piece.color === 'w') {
        setSelectedSquare(square)
        setMoveTargets(chessState.moves({ square, verbose: true }).map((move) => move.to as Square))
      } else {
        clearSelection()
      }
      return
    }

    const legalMoves = chessState
      .moves({ square: selectedSquare, verbose: true })
      .filter((move) => move.to === square)
    const promotionOptions = legalMoves
      .map((move) => move.promotion as PromotionPiece | undefined)
      .filter((promotion): promotion is PromotionPiece => Boolean(promotion))
    const uniquePromotionOptions = Array.from(new Set(promotionOptions))
    if (uniquePromotionOptions.length > 0) {
      setPendingPromotion({
        from: selectedSquare,
        to: square,
        color: chessState.turn(),
        options: uniquePromotionOptions,
      })
      return
    }

    const nextMoves = commitPlayerMove({ from: selectedSquare, to: square })
    if (nextMoves && !chessState.isGameOver()) {
      applyBotMove(chessState, nextMoves)
    }
  }

  const handlePromotionChoice = (promotion: PromotionPiece) => {
    if (!pendingPromotion || isBotThinking) return
    const from = pendingPromotion.from
    const to = pendingPromotion.to
    const nextMoves = commitPlayerMove({ from, to, promotion })
    if (nextMoves && !chessState.isGameOver()) {
      applyBotMove(chessState, nextMoves)
    }
  }

  const resetGame = () => {
    clearTimers()
    const chess = new Chess()
    const fresh = timeControl
    setSnapshot(
      buildSnapshot({
        chess,
        lastMove: null,
        moves: [],
        botName: botLevel.label,
        timeControlMs: fresh.minutes * 60000,
        incrementMs: fresh.incrementSeconds * 1000,
        whiteTimeMs: fresh.minutes * 60000,
        blackTimeMs: fresh.minutes * 60000,
      })
    )
    setError(null)
    clearSelection()
    setPendingPromotion(null)
    setIsBotThinking(false)
    setDidResign(false)
  }

  const handleResign = () => {
    clearTimers()
    setDidResign(true)
    setIsBotThinking(false)
  }

  const gameStatus: BotStatus = didResign ? 'resigned' : snapshot.status
  const isGameOver = gameStatus !== 'active'

  const statusLine = useMemo(() => {
    if (gameStatus === 'checkmate') {
      return snapshot.winner === 'white' ? 'مات شدی — برنده شدی!' : 'مات شدی — بات برنده شد.'
    }
    if (gameStatus === 'resigned') return 'تسلیم شدی — بات برنده شد.'
    if (gameStatus === 'timeout') {
      return snapshot.winner === 'white' ? 'وقت تمام شد — برنده شدی!' : 'وقت تمام شد — بات برنده شد.'
    }
    if (gameStatus === 'draw') return snapshot.drawReason ?? 'بازی مساوی شد.'
    if (isBotThinking) return 'بات در حال فکر کردن است...'
    return isPlayerTurn ? 'نوبت شماست.' : 'نوبت بات است.'
  }, [gameStatus, isBotThinking, isPlayerTurn, snapshot.drawReason, snapshot.winner])

  const boardDisabled = isGameOver || !isPlayerTurn || isBotThinking

  return (
    <main className="min-h-screen bg-[#1f1d1b] px-2 py-5 text-slate-100 sm:px-5 sm:py-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <header className="flex flex-col gap-3 rounded-md border border-[#3a3734] bg-[#262421] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-emerald-400/40 bg-emerald-500/10 text-lg">
              ♟
            </span>
            <div className="space-y-1">
              <p className="text-[10px] uppercase tracking-[0.24em] text-[#9f9a93]">بازی با بات</p>
              <h2 className="text-lg font-black tracking-tight text-[#f3efe8]" data-testid="offline-status-label">
                {statusLine}
              </h2>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowSettings((prev) => !prev)}
              data-testid="offline-settings-btn"
              aria-expanded={showSettings}
              className="rounded-lg border border-slate-600 bg-slate-800/70 px-3 py-2 text-xs font-semibold text-slate-100 transition hover:bg-slate-700"
            >
              تنظیمات
            </button>
            <button
              type="button"
              onClick={resetGame}
              data-testid="offline-reset-btn"
              className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/20"
            >
              بازی جدید
            </button>
            {isGameActive ? (
              <button
                type="button"
                onClick={handleResign}
                data-testid="offline-resign-btn"
                className="rounded-lg border border-red-500/45 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-100 transition hover:bg-red-500/20"
              >
                تسلیم
              </button>
            ) : null}
          </div>
        </header>

        {showSettings ? (
          <section
            className="grid gap-3 rounded-md border border-[#3a3734] bg-[#262421] p-4 sm:grid-cols-2"
            data-testid="offline-settings-panel"
          >
            <div>
              <p className="mb-2 text-xs font-semibold text-[#9f9a93]">سطح بات</p>
              <div className="flex flex-wrap gap-1.5">
                {BOT_LEVELS.map((level) => (
                  <button
                    key={level.id}
                    type="button"
                    onClick={() => setBotLevelId(level.id)}
                    data-testid={`offline-level-${level.id}`}
                    className={[
                      'rounded-lg border px-3 py-1.5 text-xs font-semibold transition',
                      botLevelId === level.id
                        ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100'
                        : 'border-[#4a4540] bg-[#2f2c29] text-[#c3bdb5] hover:bg-[#39352f]',
                    ].join(' ')}
                  >
                    {level.label}
                    <span className="ml-1.5 text-[10px] opacity-70">{level.rating}</span>
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold text-[#9f9a93]">کنترل زمان</p>
              <div className="flex flex-wrap gap-1.5">
                {TIME_CONTROLS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setTimeControlId(option.id)}
                    data-testid={`offline-time-${option.id}`}
                    className={[
                      'rounded-lg border px-3 py-1.5 text-xs font-semibold transition',
                      timeControlId === option.id
                        ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-100'
                        : 'border-[#4a4540] bg-[#2f2c29] text-[#c3bdb5] hover:bg-[#39352f]',
                    ].join(' ')}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </section>
        ) : null}

        {error ? <p className="rounded-lg bg-red-500/15 px-4 py-3 text-sm text-red-200">{error}</p> : null}

        <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex flex-col items-center gap-3">
            <div className="relative w-full max-w-[min(96vw,680px)]">
              <PlayerBar
                tone="opponent"
                name={botLevel.label}
                subtitle={`رتبه ${botLevel.rating}`}
                timeLabel={formatClock(snapshot.blackTimeMs)}
                isActive={isGameActive && snapshot.turn === 'black'}
                isThinking={isBotThinking}
                capturedPieces={blackCaptured}
              />
              <div className="border-x border-[#3a3734]">
                <ChessBoard
                  fen={snapshot.fen}
                  lastMove={snapshot.lastMove}
                  perspective={'white' as PlayerColor}
                  selectedSquare={selectedSquare}
                  highlightedMoves={moveTargets}
                  onSquareClick={handleSquareClick}
                  disabled={boardDisabled}
                />
              </div>
              <PlayerBar
                tone="self"
                name="شما"
                subtitle="سفید"
                timeLabel={formatClock(snapshot.whiteTimeMs)}
                isActive={isGameActive && snapshot.turn === 'white'}
                capturedPieces={whiteCaptured}
              />
              {isBotThinking ? (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-md bg-black/45 text-sm font-semibold text-cyan-100">
                  بات در حال فکر کردن...
                </div>
              ) : null}
            </div>

            <p className="text-sm text-[#bfb9b1]" data-testid="offline-turn-hint">
              {statusLine}
            </p>

            {pendingPromotion ? (
              <section className="w-full max-w-[min(96vw,680px)] rounded-md border border-[#3a3734] bg-[#262421] p-3">
                <p className="mb-3 text-sm font-semibold text-[#f3efe8]" data-testid="offline-promotion-picker-title">
                  مهره ارتقا را انتخاب کن:
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {pendingPromotion.options.map((promotion) => (
                    <button
                      key={promotion}
                      type="button"
                      onClick={() => handlePromotionChoice(promotion)}
                      data-testid={`offline-promotion-option-${promotion}`}
                      className="flex items-center justify-center rounded-md border border-cyan-400/40 bg-cyan-500/10 px-3 py-2 transition hover:bg-cyan-500/20"
                    >
                      <img
                        src={PROMOTION_ICON_BY_COLOR[pendingPromotion.color][promotion]}
                        alt=""
                        aria-hidden="true"
                        className="h-11 w-11"
                        draggable={false}
                      />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setPendingPromotion(null)}
                  className="mt-3 rounded-md border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800"
                >
                  انصراف
                </button>
              </section>
            ) : null}
          </div>

          <aside className="flex flex-col gap-4">
            <section className="overflow-hidden rounded-xl border border-[#3a3734] bg-gradient-to-b from-[#2c2926] to-[#24211e] shadow-[0_18px_45px_-28px_rgba(15,23,42,0.85)]">
              <div className="border-b border-[#3a3734] px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-base leading-none">🤖</span>
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-[#f3efe8]">حریف شما</span>
                      <span className="block truncate text-[11px] text-[#9f9a93]">
                        {botLevel.label} · رتبه {botLevel.rating}
                      </span>
                    </span>
                  </div>
                  <span
                    className={[
                      'shrink-0 rounded-md border px-2 py-1 text-[10px] font-semibold',
                      isGameActive
                        ? snapshot.turn === 'black'
                          ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100'
                          : 'border-[#4a4540] bg-[#2f2c29] text-[#a9a49c]'
                        : 'border-[#4a4540] bg-[#2f2c29] text-[#a9a49c]',
                    ].join(' ')}
                    data-testid="offline-bot-state"
                  >
                    {isGameActive ? (snapshot.turn === 'black' ? 'نوبت بات' : 'نوبت شما') : 'بازی تمام'}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 p-3">
                <div className="rounded-lg border border-[#3a3734] bg-[#262421] px-3 py-2">
                  <p className="text-[10px] text-[#9f9a93]">حرکات شما</p>
                  <p className="text-base font-bold tabular-nums text-[#f3efe8]">
                    {Math.ceil(snapshot.moves.filter((move) => move.piece.startsWith('w')).length)}
                  </p>
                </div>
                <div className="rounded-lg border border-[#3a3734] bg-[#262421] px-3 py-2">
                  <p className="text-[10px] text-[#9f9a93]">حرکات بات</p>
                  <p className="text-base font-bold tabular-nums text-[#f3efe8]">
                    {Math.ceil(snapshot.moves.filter((move) => move.piece.startsWith('b')).length)}
                  </p>
                </div>
              </div>
            </section>

            <MoveList moves={snapshot.moves} />

            <section className="rounded-xl border border-[#3a3734] bg-[#262421] p-3">
              <p className="mb-2 text-xs font-semibold text-[#9f9a93]">تنظیم سریع</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={resetGame}
                  className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/20"
                >
                  بازی جدید
                </button>
                <button
                  type="button"
                  onClick={() => setShowSettings((prev) => !prev)}
                  className="rounded-lg border border-slate-600 bg-slate-800/70 px-3 py-2 text-xs font-semibold text-slate-100 transition hover:bg-slate-700"
                >
                  تغییر سطح
                </button>
              </div>
            </section>
          </aside>
        </section>
      </div>
    </main>
  )
}