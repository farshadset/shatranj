'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chess, Square } from 'chess.js'
import { chessFromStoredGame } from '@/lib/chess/stored-position'
import { ChessBoard } from './chess-board'
import { MoveList } from './move-list'
import { PlayerBar } from './player-bar'
import { MoveHistoryEntry, PieceCode, PlayerColor, RoomSnapshot } from '@/lib/chess/types'
import {
  BOT_LEVELS,
  DEFAULT_BOT_LEVEL_ID,
  getBotLevel,
  OFFLINE_BOT_LEVEL_STORAGE_KEY,
  OFFLINE_NEW_GAME_STORAGE_KEY,
} from '@/lib/chess/bot-levels'
import { getBotTierByRating, type BotTier } from '@/lib/chess/bot-ladder'
import { chooseScriptedBotMove, scriptedProfileFor } from '@/lib/chess/scripted-bot'
import { bothKingSquares, kingState } from '@/lib/chess/check-square'
import { capturedBy } from '@/lib/chess/captured'
import { playMoveSound, playResultSound, playSound } from '@/lib/sound/sound-effects'
import { SoundToggle } from '@/components/sound/sound-toggle'
import { MobileTabBar } from "@/components/home/mobile-tab-bar";

const BOT_ROOM_ID = 'BOT'
const OFFLINE_BOT_OPPONENT_RATING = 1500

/**
 * The bot's move for a level, played by the same engine the online ladder uses
 * for that rating: scripted at 400, Maia for 800–1600, Stockfish at 2000.
 */
async function chooseOfflineBotMove(position: string, tier: BotTier): Promise<string | null> {
  if (tier.engine === 'scripted') {
    return chooseScriptedBotMove(position, scriptedProfileFor(tier.rating))
  }
  if (tier.engine === 'maia') {
    const { suggestMaiaMove } = await import('@/lib/chess/maia/engine')
    return suggestMaiaMove({
      position,
      rating: tier.rating,
      opponentRating: OFFLINE_BOT_OPPONENT_RATING,
    })
  }
  const [{ suggestEngineMoveBrowser }, { engineOptionsForRating }] = await Promise.all([
    import('@/lib/chess/browser-engine'),
    import('@/lib/chess/anti-cheat/engine-protocol'),
  ])
  return suggestEngineMoveBrowser(position, engineOptionsForRating(tier.rating))
}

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

const OFFLINE_GAME_STORAGE_KEY = 'offline-chess-game-v1'
const OFFLINE_GAME_VERSION = 1
const ROOM_STATUSES: RoomSnapshot['status'][] = [
  'waiting',
  'active',
  'checkmate',
  'draw',
  'timeout',
]

interface SavedOfflineGame {
  version: number
  snapshot: RoomSnapshot
  botLevelId: string
  timeControlId: string
  didResign: boolean
  savedAt: number
}

/**
 * The offline game survives a reload because nothing else holds it.
 *
 * A server room is resumed from its room id; this one has no server, so the whole
 * snapshot (position, move list, both clocks) is the save file. The FEN is parsed on
 * read: a corrupt or half-written entry must fall back to a fresh game, never to a
 * board that throws on the first render.
 */
function readSavedOfflineGame(): SavedOfflineGame | null {
  try {
    const raw = window.localStorage.getItem(OFFLINE_GAME_STORAGE_KEY)
    if (!raw) return null
    const saved = JSON.parse(raw) as SavedOfflineGame
    if (saved?.version !== OFFLINE_GAME_VERSION) return null
    if (!saved.snapshot || typeof saved.snapshot.fen !== 'string') return null
    if (!Array.isArray(saved.snapshot.moves)) return null
    if (!ROOM_STATUSES.includes(saved.snapshot.status)) return null
    if (!TIME_CONTROLS.some((option) => option.id === saved.timeControlId)) return null
    if (!BOT_LEVELS.some((level) => level.id === saved.botLevelId)) return null
    new Chess(saved.snapshot.fen)
    return saved
  } catch {
    return null
  }
}

function writeSavedOfflineGame(game: SavedOfflineGame): void {
  try {
    window.localStorage.setItem(OFFLINE_GAME_STORAGE_KEY, JSON.stringify(game))
  } catch {
    // A full or disabled store must not stop the game in progress.
  }
}

function clearSavedOfflineGame(): void {
  try {
    window.localStorage.removeItem(OFFLINE_GAME_STORAGE_KEY)
  } catch {
    // Same as above: nothing to recover here.
  }
}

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

function freshSnapshot(botLevelId: string, timeControlId: string): RoomSnapshot {
  const control = TIME_CONTROLS.find((option) => option.id === timeControlId) ?? TIME_CONTROLS[1]
  return buildSnapshot({
    chess: new Chess(),
    lastMove: null,
    moves: [],
    botName: getBotLevel(botLevelId).label,
    timeControlMs: control.minutes * 60000,
    incrementMs: control.incrementSeconds * 1000,
    whiteTimeMs: control.minutes * 60000,
    blackTimeMs: control.minutes * 60000,
  })
}

/**
 * The icons one side has taken, read off the position.
 *
 * This used to count the opponent's pieces that were still standing, which is the
 * opposite of what a captured-material row shows: it drew a full army beside each
 * name at the start of every game. Counting what is missing from the opponent's
 * starting complement is the same arithmetic `capturedBy` does for the online
 * room, so both rooms count material the one way.
 */
function collectCapturedPieces(chess: Chess, capturer: 'w' | 'b'): string[] {
  return capturedBy(chess.fen(), capturer === 'w' ? 'white' : 'black').pieces.map(
    (piece) => PIECE_IMAGE[`${piece.color}${piece.type}` as 'wp'],
  )
}

export function OfflineChessRoom() {
  const botTimerRef = useRef<number | null>(null)
  /** Invalidates a bot move whose timer fired and whose engine is still thinking. */
  const botRequestRef = useRef(0)
  const clockTimerRef = useRef<number | null>(null)
  const lastTickRef = useRef<number | null>(null)
  /** The status the last sound answered, so a finished game is announced once. */
  const soundedStatusRef = useRef<BotStatus | null>(null)
  /** The player's clock is warned about once per game. */
  const soundedLowTimeRef = useRef(false)
  /** The one start chime for the game the page opens on. */
  const startedGameSoundRef = useRef(false)
  const snapshotRef = useRef<RoomSnapshot | null>(null)
  const restoredRef = useRef(false)
  const resumeBotRef = useRef(false)
  const [hydrated, setHydrated] = useState(false)
  const [botLevelId, setBotLevelId] = useState(DEFAULT_BOT_LEVEL_ID)
  const [timeControlId, setTimeControlId] = useState(TIME_CONTROLS[1].id)
  const [snapshot, setSnapshot] = useState<RoomSnapshot>(() =>
    freshSnapshot(DEFAULT_BOT_LEVEL_ID, TIME_CONTROLS[1].id)
  )
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null)
  const [moveTargets, setMoveTargets] = useState<Square[]>([])
  const [error, setError] = useState<string | null>(null)
  const [isBotThinking, setIsBotThinking] = useState(false)
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null)
  const [didResign, setDidResign] = useState(false)
  const [showSettings, setShowSettings] = useState(false)

  const botLevel = useMemo(() => getBotLevel(botLevelId), [botLevelId])
  const botTier = useMemo(() => getBotTierByRating(botLevel.rating), [botLevel.rating])
  const chessState = useMemo(() => chessFromStoredGame(snapshot, snapshot.moves), [snapshot.fen, snapshot.pgn])
  const king = kingState(snapshot.fen)
  const checkSquare = king?.square ?? null
  const checkmateSquare = king?.checkmate ? king.square : null
  // A draw is badged on both kings at once: neither side lost, and a mark on one of
  // them would say somebody did.
  const drawnKings = snapshot.status === 'draw' ? bothKingSquares(snapshot.fen) : null
  const isGameActive = snapshot.status === 'active' && !didResign
  const isPlayerTurn = isGameActive && snapshot.turn === 'white'

  const clearSelection = () => {
    setSelectedSquare(null)
    setMoveTargets([])
  }

  const clearTimers = useCallback(() => {
    botRequestRef.current += 1
    if (botTimerRef.current) {
      window.clearTimeout(botTimerRef.current)
      botTimerRef.current = null
    }
  }, [])

  const persistGame = useCallback(() => {
    const current = snapshotRef.current
    if (!current) return
    writeSavedOfflineGame({
      version: OFFLINE_GAME_VERSION,
      snapshot: current,
      botLevelId,
      timeControlId,
      didResign,
      savedAt: Date.now(),
    })
  }, [botLevelId, timeControlId, didResign])

  /**
   * The save is read after hydration, not in the state initializers: the server
   * renders this page without a localStorage, and reading it during the first render
   * would hydrate a different board than the HTML.
   */
  useEffect(() => {
    // StrictMode mounts effects twice in development; the second run would see the
    // one-shot new-game key already consumed and resume the old save over it.
    if (restoredRef.current) return
    restoredRef.current = true
    let requestedLevel: string | null = null
    try {
      requestedLevel = localStorage.getItem(OFFLINE_NEW_GAME_STORAGE_KEY)
      if (requestedLevel) localStorage.removeItem(OFFLINE_NEW_GAME_STORAGE_KEY)
    } catch {
      requestedLevel = null
    }

    if (requestedLevel && BOT_LEVELS.some((level) => level.id === requestedLevel)) {
      const fresh = freshSnapshot(requestedLevel, TIME_CONTROLS[1].id)
      clearSavedOfflineGame()
      try {
        localStorage.setItem(OFFLINE_BOT_LEVEL_STORAGE_KEY, requestedLevel)
      } catch {
        // The level is still applied to this session below.
      }
      snapshotRef.current = fresh
      setBotLevelId(requestedLevel)
      setTimeControlId(TIME_CONTROLS[1].id)
      setSnapshot(fresh)
      setDidResign(false)
      setHydrated(true)
      return
    }

    const saved = readSavedOfflineGame()
    if (saved) {
      localStorage.setItem(OFFLINE_BOT_LEVEL_STORAGE_KEY, saved.botLevelId)
      snapshotRef.current = saved.snapshot
      setBotLevelId(saved.botLevelId)
      setTimeControlId(saved.timeControlId)
      setSnapshot(saved.snapshot)
      setDidResign(saved.didResign)
      // A reload while the bot was thinking leaves black to move and no timer.
      resumeBotRef.current =
        saved.snapshot.status === 'active' &&
        !saved.didResign &&
        saved.snapshot.turn === 'black'
    }
    setHydrated(true)
  }, [])

  useEffect(() => {
    snapshotRef.current = snapshot
  }, [snapshot])

  /**
   * Written on moves and results, not on every clock tick. The clocks in the save are
   * the ones from the last move; `pagehide` writes the ticked-down values.
   */
  useEffect(() => {
    if (!hydrated) return
    persistGame()
  }, [hydrated, persistGame, snapshot.moves.length, snapshot.status])

  useEffect(() => {
    if (!hydrated) return
    const save = () => persistGame()
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') save()
    }
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [hydrated, persistGame])

  useEffect(() => {
    const saved = localStorage.getItem(OFFLINE_BOT_LEVEL_STORAGE_KEY)?.trim()
    if (saved && BOT_LEVELS.some((level) => level.id === saved)) {
      setBotLevelId(saved)
    }
  }, [])

  useEffect(() => {
    if (!hydrated) return
    localStorage.setItem(OFFLINE_BOT_LEVEL_STORAGE_KEY, botLevelId)
  }, [botLevelId, hydrated])

  useEffect(() => {
    return () => {
      botRequestRef.current += 1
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

  /**
   * The player's own clock gets one warning as it enters the last half minute.
   *
   * The snapshot ticks here, so no timer is needed: the interval that drains the clock
   * re-renders with the new value and this notices the crossing. The bot's clock is not
   * warned about — it is not the player's to spend.
   */
  useEffect(() => {
    if (!isGameActive) return
    if (snapshot.whiteTimeMs > 30_000) return
    if (soundedLowTimeRef.current) return
    soundedLowTimeRef.current = true
    playSound('low-time')
  }, [isGameActive, snapshot.whiteTimeMs])

  /** The board appears on a fresh game; a rematch and a reset have their own path. */
  useEffect(() => {
    if (startedGameSoundRef.current) return
    if (!isGameActive || snapshot.moves.length > 0) return
    startedGameSoundRef.current = true
    playSound('game-start')
  }, [isGameActive, snapshot.moves.length])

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

      const requestId = ++botRequestRef.current
      setIsBotThinking(true)
      const position = chessAfterPlayer.fen()
      const delayMs = botLevel.thinkTimeMs + Math.floor(Math.random() * 180)
      botTimerRef.current = window.setTimeout(() => {
        botTimerRef.current = null
        void (async () => {
          let botMove: string | null
          try {
            botMove = await chooseOfflineBotMove(position, botTier)
          } catch (cause: unknown) {
            if (requestId !== botRequestRef.current) return
            console.warn('[offline] the bot could not pick a move', cause)
            setError('ربات نتوانست حرکت کند. «بازی جدید» را بزن یا سطح دیگری انتخاب کن.')
            setIsBotThinking(false)
            return
          }
          if (requestId !== botRequestRef.current) return
          if (!botMove) {
            setIsBotThinking(false)
            return
          }
          const result = chessAfterPlayer.move({
            from: botMove.slice(0, 2),
            to: botMove.slice(2, 4),
            promotion: (botMove.slice(4, 5) || undefined) as PromotionPiece,
          })
          if (!result) {
            setIsBotThinking(false)
            return
          }
          playMoveSound(result.san)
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
        })()
      }, delayMs)
    },
    [botLevel.label, botLevel.thinkTimeMs, botTier]
  )

  /**
   * A game saved while the bot was thinking comes back with black to move and no
   * pending timer. Without this the board would sit on the bot's turn forever.
   */
  useEffect(() => {
    if (!hydrated || !resumeBotRef.current) return
    if (snapshot.status !== 'active' || didResign || snapshot.turn !== 'black') {
      resumeBotRef.current = false
      return
    }
    resumeBotRef.current = false
    applyBotMove(chessFromStoredGame(snapshot, snapshot.moves), snapshot.moves)
  }, [applyBotMove, didResign, hydrated, snapshot.fen, snapshot.moves, snapshot.status, snapshot.turn])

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
    playMoveSound(moveResult.san)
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
    clearSavedOfflineGame()
    setSnapshot(freshSnapshot(botLevelId, timeControlId))
    setError(null)
    clearSelection()
    setPendingPromotion(null)
    setIsBotThinking(false)
    setDidResign(false)
    soundedStatusRef.current = 'active'
    soundedLowTimeRef.current = false
    playSound('game-start')
  }

  const handleResign = () => {
    clearTimers()
    setDidResign(true)
    setIsBotThinking(false)
  }

  const gameStatus: BotStatus = didResign ? 'resigned' : snapshot.status
  const isGameOver = gameStatus !== 'active'

  /**
   * The sounds of a finished game.
   *
   * A mate's sound already played with the mating move; the result bar appearing a
   * moment later is the same event. Resigning or flagging has no move of its own, and
   * those are what this effect answers.
   */
  useEffect(() => {
    const previous = soundedStatusRef.current
    soundedStatusRef.current = gameStatus
    if (previous === null || previous === gameStatus || previous !== 'active') return
    if (gameStatus === 'resigned') {
      playResultSound('lost')
      return
    }
    if (gameStatus === 'draw') {
      playResultSound('drawn')
      return
    }
    if (gameStatus === 'timeout') {
      playResultSound(snapshot.winner === 'white' ? 'won' : 'lost')
    }
  }, [gameStatus, snapshot.winner])

  const statusLine = useMemo(() => {
    if (gameStatus === 'checkmate') {
      return snapshot.winner === 'white' ? 'مات شدی — برنده شدی!' : 'مات شدی — ربات برنده شد.'
    }
    if (gameStatus === 'resigned') return 'تسلیم شدی — ربات برنده شد.'
    if (gameStatus === 'timeout') {
      return snapshot.winner === 'white' ? 'زمان تمام شد — برنده شدی!' : 'زمان تمام شد — ربات برنده شد.'
    }
    if (gameStatus === 'draw') return snapshot.drawReason ?? 'بازی مساوی شد.'
    if (isBotThinking) return 'ربات در حال فکر کردن است…'
    return isPlayerTurn ? 'نوبت شماست.' : 'نوبت ربات است.'
  }, [gameStatus, isBotThinking, isPlayerTurn, snapshot.drawReason, snapshot.winner])

  const boardDisabled = isGameOver || !isPlayerTurn || isBotThinking

  return (
    <main className="flex min-h-screen flex-col bg-[#302e2c] py-4 text-[#f0f0f0] sm:py-5">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-2 sm:px-4">
        <header className="flex flex-col gap-3 rounded-[4px] bg-[#262421] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#283233] text-lg">
              ♟
            </span>
            <div className="space-y-1">
              <p className="text-xs uppercase tracking-[0.24em] text-[#7e766f]">بازی با ربات</p>
              <h2 className="text-lg font-black tracking-tight text-[#f0f0f0]" data-testid="offline-status-label">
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
              className="rounded-[4px] bg-[#403d39] px-3 py-2 text-xs font-semibold text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
            >
              تنظیمات
            </button>
            <button
              type="button"
              onClick={resetGame}
              data-testid="offline-reset-btn"
              className="rounded-[4px] bg-[#81b64c] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#95cf5b]"
            >
              بازی جدید
            </button>
            {isGameActive ? (
              <button
                type="button"
                onClick={handleResign}
                data-testid="offline-resign-btn"
                className="rounded-[4px] bg-[#403d39] px-3 py-2 text-xs font-semibold text-red-200 transition-colors hover:bg-[#4a4744]"
              >
                تسلیم
              </button>
            ) : null}
          </div>
        </header>

        {showSettings ? (
          <section
            className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-[4px] bg-[#262421] p-4 sm:grid-cols-2"
            data-testid="offline-settings-panel"
          >
            <div>
              <p className="mb-2 text-xs font-semibold text-[#7e766f]">سطح ربات</p>
              <div className="flex flex-wrap gap-1.5">
                {BOT_LEVELS.map((level) => (
                  <button
                    key={level.id}
                    type="button"
                    onClick={() => setBotLevelId(level.id)}
                    data-testid={`offline-level-${level.id}`}
                    className={[
                      'rounded-[4px] px-3 py-1.5 text-xs font-semibold transition-colors',
                      botLevelId === level.id
                        ? 'bg-[#81b64c] text-white'
                        : 'bg-[#403d39] text-[#b9b5ae] hover:bg-[#4a4744]',
                    ].join(' ')}
                  >
                    {level.label}
                    <span className="ml-1.5 text-xs opacity-70">{level.rating}</span>
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold text-[#7e766f]">کنترل زمان</p>
              <div className="flex flex-wrap gap-1.5">
                {TIME_CONTROLS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setTimeControlId(option.id)}
                    data-testid={`offline-time-${option.id}`}
                    className={[
                      'rounded-[4px] px-3 py-1.5 text-xs font-semibold transition-colors',
                      timeControlId === option.id
                        ? 'bg-[#4a4744] text-[#f0f0f0]'
                        : 'bg-[#403d39] text-[#b9b5ae] hover:bg-[#4a4744]',
                    ].join(' ')}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="sm:col-span-2">
              <SoundToggle />
            </div>
          </section>
        ) : null}

        {error ? <p className="rounded-[4px] bg-[#b91b1b]/40 px-4 py-3 text-sm text-red-100">{error}</p> : null}

        <section className="grid grid-cols-[minmax(0,1fr)] gap-x-5 gap-y-0 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-y-5">
          <div className="flex flex-col items-center gap-3">
            {/* As wide as the column allows, bounded by the window's height
                rather than by a number of pixels. The 660px cap it replaces left
                the board floating in the middle of a wide screen with empty space
                down one side, and every panel under it — the promotion picker, the
                controls, the move list — a different width from the thing they
                belong to. One width for the whole column now. */}
            <div
              className="relative w-full"
              style={{ maxWidth: 'min(100%, calc(100dvh - 140px))' }}
            >
              <PlayerBar
                tone="opponent"
                name={botLevel.label}
                subtitle={`رتبه ${botLevel.rating}`}
                timeLabel={formatClock(snapshot.blackTimeMs)}
                isActive={isGameActive && snapshot.turn === 'black'}
                isThinking={isBotThinking}
                capturedPieces={blackCaptured}
              />
              {/* No frame around the board: on chess.com the two player rows and the
                  grid are a single stack, and a border between them would break it. */}
              <div>
                <ChessBoard
                  fen={snapshot.fen}
                  lastMove={snapshot.lastMove}
                  perspective={'white' as PlayerColor}
                  selectedSquare={selectedSquare}
                  highlightedMoves={moveTargets}
                  onSquareClick={handleSquareClick}
                  disabled={boardDisabled}
                  checkSquare={checkSquare}
                  checkmate={
                    checkmateSquare ? { square: checkmateSquare, color: king?.color ?? 'w' } : null
                  }
                  drawKings={drawnKings}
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
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/50 text-sm font-semibold text-[#f0f0f0]">
                  ربات در حال فکر کردن…
                </div>
              ) : null}
            </div>

            <p className="text-sm text-[#b9b5ae]" data-testid="offline-turn-hint">
              {statusLine}
            </p>

            {pendingPromotion ? (
              <section className="w-full rounded-[4px] bg-[#262421] p-3">
                <p className="mb-3 text-sm font-semibold text-[#f0f0f0]" data-testid="offline-promotion-picker-title">
                  مهرهٔ ارتقا را انتخاب کن
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {pendingPromotion.options.map((promotion) => (
                    <button
                      key={promotion}
                      type="button"
                      onClick={() => handlePromotionChoice(promotion)}
                      data-testid={`offline-promotion-option-${promotion}`}
                      className="flex items-center justify-center rounded-[4px] bg-[#403d39] px-3 py-2 transition-colors hover:bg-[#4a4744]"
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
                  className="mt-3 rounded-[4px] bg-[#403d39] px-3 py-1.5 text-xs font-semibold text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
                >
                  لغو
                </button>
              </section>
            ) : null}
          </div>

          {/* The same bound and the same centring as the board column, or the panel is
              a different width from the board it belongs to and sits beside it. */}
          <aside
            className="mx-auto flex w-full flex-col overflow-hidden bg-[#262421] pt-4 lg:pt-0"
            style={{ maxWidth: 'min(100%, calc(100dvh - 140px))' }}
          >
            {/* One panel: the controls above and the move list below are the
                same subject, and the page background between them drew a seam the
                page had not drawn. */}
            <section className="overflow-hidden">
              <div className="border-b border-[#3a3734] px-3 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-base leading-none">🤖</span>
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold text-[#f0f0f0]">حریف شما</span>
                      <span className="block truncate text-xs text-[#7e766f]">
                        {botLevel.label} · رتبه {botLevel.rating}
                      </span>
                    </span>
                  </div>
                  <span
                    className={[
                      'shrink-0 rounded-md border px-2 py-1 text-xs font-semibold',
                      isGameActive
                        ? snapshot.turn === 'black'
                          ? 'bg-[#4a4744] text-[#f0f0f0]'
                          : 'bg-[#403d39] text-[#7e766f]'
                        : 'bg-[#403d39] text-[#7e766f]',
                    ].join(' ')}
                    data-testid="offline-bot-state"
                  >
                    {isGameActive ? (snapshot.turn === 'black' ? 'نوبت ربات' : 'نوبت شما') : 'بازی تمام'}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 p-3">
                <div className="rounded-[4px] bg-[#1e1e1e] px-3 py-2">
                  <p className="text-xs text-[#7e766f]">حرکات شما</p>
                  <p className="text-base font-bold tabular-nums text-[#f0f0f0]">
                    {Math.ceil(snapshot.moves.filter((move) => move.piece.startsWith('w')).length)}
                  </p>
                </div>
                <div className="rounded-[4px] bg-[#1e1e1e] px-3 py-2">
                  <p className="text-xs text-[#7e766f]">حرکات ربات</p>
                  <p className="text-base font-bold tabular-nums text-[#f0f0f0]">
                    {Math.ceil(snapshot.moves.filter((move) => move.piece.startsWith('b')).length)}
                  </p>
                </div>
              </div>
            </section>

            <MoveList moves={snapshot.moves} surface="#262421" />

            <section className="rounded-[4px] bg-[#1e1e1e] p-3">
              <p className="mb-2 text-xs font-semibold text-[#7e766f]">تنظیم سریع</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={resetGame}
                  className="rounded-[4px] bg-[#81b64c] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#95cf5b]"
                >
                  بازی جدید
                </button>
                <button
                  type="button"
                  onClick={() => setShowSettings((prev) => !prev)}
                  className="rounded-[4px] bg-[#403d39] px-3 py-2 text-xs font-semibold text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
                >
                  تغییر سطح
                </button>
              </div>
            </section>
          </aside>
        </section>
      </div>
      <MobileTabBar />
    </main>
  )
}
