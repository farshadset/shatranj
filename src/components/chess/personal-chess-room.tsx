'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chess, Square } from 'chess.js'
import { ChessBoard } from './chess-board'
import { MoveList } from './move-list'
import { MoveNavButton, MoveNavIcon, RematchIcon } from './move-nav'
import { PlayerStrip, type PlayerStripResult } from './player-strip'
import { materialByColour } from '@/lib/chess/captured'
import { MoveHistoryEntry, PieceCode, PlayerColor, RoomSnapshot } from '@/lib/chess/types'
import { bothKingSquares, kingState } from '@/lib/chess/check-square'
import { GameSettingsPanel } from '@/components/chess/game-settings-panel'
import { useBoardSkin } from '@/lib/chess/board-skin-preference'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'
import { useReviewDepth } from '@/hooks/use-review-depth'
import { usePlanEntitlements } from '@/hooks/use-plan-entitlements'
import { BOARD_SKINS, DEFAULT_BOARD_SKIN_ID } from '@/lib/chess/board-skins'
import { usePremovePreference } from '@/lib/chess/premove-preference'
import { useVoicePreference } from '@/lib/chess/voice-preference'
import { useAnnouncePreference } from '@/lib/chess/announce-preference'
import { useSpeechLanguages } from '@/lib/chess/speech-language'
import { isSpeechRecognitionSupported } from '@/lib/chess/speech-recognition'
import { isSpeechSynthesisSupported } from '@/lib/chess/speech-synthesis'
import { useBoardRotationPreference } from '@/lib/chess/board-rotation-preference'
import {
  playHistoryMoveSound,
  playMoveSound,
  playResultSound,
  playSound,
} from '@/lib/sound/sound-effects'
import {
  readAnyStoredPersonalGame,
  readStoredPersonalGame,
  writeStoredPersonalGame,
} from '@/lib/chess/personal-game-storage'
import { PageRail } from "@/components/home/page-rail";

const PERSONAL_ROOM_ID = 'PERSONAL'
/** 10 دقیقه برای هر مهره، همان پیش‌فرضی که یک بازی واقعی را بازی می‌کند. */
const PERSONAL_TIME_CONTROL_MS = 10 * 60_000
type PromotionPiece = 'q' | 'r' | 'b' | 'n'

interface PersonalTimeControl {
  timeControlMs: number
  incrementMs: number
}

interface PendingPromotion {
  from: Square
  to: Square
  options: PromotionPiece[]
}

const PROMOTION_LABELS: Record<PromotionPiece, string> = {
  q: 'Queen',
  r: 'Rook',
  b: 'Bishop',
  n: 'Knight',
}

const PROMOTION_ICON_BY_COLOR: Record<'white' | 'black', Record<PromotionPiece, string>> = {
  white: {
    q: '/chess/pieces/cburnett/wQ.svg',
    r: '/chess/pieces/cburnett/wR.svg',
    b: '/chess/pieces/cburnett/wB.svg',
    n: '/chess/pieces/cburnett/wN.svg',
  },
  black: {
    q: '/chess/pieces/cburnett/bQ.svg',
    r: '/chess/pieces/cburnett/bR.svg',
    b: '/chess/pieces/cburnett/bB.svg',
    n: '/chess/pieces/cburnett/bN.svg',
  },
}

function describeDraw(chess: Chess): string {
  if (chess.isStalemate()) return 'Stalemate'
  if (chess.isThreefoldRepetition()) return 'Threefold repetition'
  if (chess.isInsufficientMaterial()) return 'Insufficient material'
  if (chess.isDrawByFiftyMoves()) return 'Fifty-move rule'
  return 'Draw'
}

/**
 * ساعتی که استریپ‌ها نشان می‌دهند.
 *
 * `activeSince` لنگرِ زمانِ واقعی است — همان قرارداد اتاق آنلاین: LiveClock الان را از
 * همین لحظه کم می‌کند، پس عدد مانده باید همراه با انقضای نوبت از پیش کم شده باشد.
 */
interface PersonalClock {
  whiteTimeMs: number
  blackTimeMs: number
  activeSince: number | null
}

function formatSnapshot(
  chess: Chess,
  lastMove: RoomSnapshot['lastMove'],
  moves: MoveHistoryEntry[],
  clock?: PersonalClock,
  timeControl: PersonalTimeControl = {
    timeControlMs: PERSONAL_TIME_CONTROL_MS,
    incrementMs: 0,
  }
): RoomSnapshot {
  const now = Date.now()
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

  return {
    roomId: PERSONAL_ROOM_ID,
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
      white: { id: 'personal-white', name: 'بازیکن سفید', color: 'white' },
      black: { id: 'personal-black', name: 'بازیکن سیاه', color: 'black' },
    },
    spectatorCount: 0,
    timeControlMs: timeControl.timeControlMs,
    incrementMs: timeControl.incrementMs,
    whiteTimeMs: clock?.whiteTimeMs ?? timeControl.timeControlMs,
    blackTimeMs: clock?.blackTimeMs ?? timeControl.timeControlMs,
    // بازی که تمام شده ساعتش هم ایستاده است؛ نوبت‌دار از همین لحظه می‌سوزد.
    activeSince: status === 'active' ? (clock?.activeSince ?? now) : null,
    createdAt: now,
    updatedAt: now,
  }
}

function freshSnapshot(timeControl: PersonalTimeControl): RoomSnapshot {
  return formatSnapshot(new Chess(), null, [], undefined, timeControl)
}

export function PersonalChessRoom({
  timeControlMinutes,
  incrementSeconds = 0,
}: {
  /**
   * Minutes each side starts with. Undefined means the URL did not pin one, so the
   * room opens at its own 10 — and, importantly, arriving without a pinned control
   * counts as coming back for the game this browser already has.
   */
  timeControlMinutes?: number
  /** Seconds added to the mover's clock after each move. */
  incrementSeconds?: number
}) {
  /** True only when the URL pinned a time control: `?minutes=` was present and usable. */
  const timeControlPinned = timeControlMinutes !== undefined && timeControlMinutes > 0
  const timeControl: PersonalTimeControl = {
    timeControlMs: Math.max(
      0,
      Math.round((timeControlPinned ? timeControlMinutes : PERSONAL_TIME_CONTROL_MS / 60_000) * 60_000)
    ),
    incrementMs: Math.max(0, Math.round((incrementSeconds ?? 0) * 1000)),
  }
  /** The control the game on the board actually plays with.
   *
   * Usually the URL's own, but a `/personal` visit without parameters may land on
   * the stored game of another control — the seven-day game opened three days ago —
   * and every clock decision after that must follow the game's control, not the
   * URL's default, or the increment is granted by the wrong clock. */
  const [activeTimeControl, setActiveTimeControl] = useState<PersonalTimeControl>(timeControl)
  const [snapshot, setSnapshot] = useState<RoomSnapshot>(() => freshSnapshot(timeControl))
  const [storageReady, setStorageReady] = useState(false)
  /**
   * True while the game on the board is one that was never really played: a fresh
   * board put up by this visit, or by the rematch button.
   *
   * An untouched board is not a game yet, so it must not be written to the slot —
   * writing it would throw away the unfinished game the slot already holds, and a
   * player who came back tomorrow for that game would find only an empty start
   * position. The flag drops the moment a move is played or a resignation signed;
   * from then on the game on the board is the game that is kept.
   */
  const freshOriginRef = useRef(true)
  /** The status the last sound answered, so a finished game is announced once. */
  const soundedStatusRef = useRef<RoomSnapshot['status'] | null>(null)
  /** The sides already warned about their clock in this game. */
  const soundedLowTimeRef = useRef<Set<PlayerColor>>(new Set())
  /** The one start chime for the game the page opens on. */
  const startedGameSoundRef = useRef(false)
  /**
   * Put the stored game back after hydration, never during render: the server has no
   * `localStorage`, and reading it in the initializer would make the first client
   * paint disagree with the server's. The fresh board shows for a frame; the stored
   * position replaces it before anything can be clicked.
   */
  useEffect(() => {
    const nextTimeControl: PersonalTimeControl = {
      timeControlMs: Math.max(
        0,
        Math.round(
          (timeControlPinned ? timeControlMinutes : PERSONAL_TIME_CONTROL_MS / 60_000) * 60_000
        )
      ),
      incrementMs: Math.max(0, Math.round((incrementSeconds ?? 0) * 1000)),
    }
    let stored = readStoredPersonalGame(nextTimeControl)
    // A visit without a pinned control is coming back for the stored game, not
    // asking for a room at the default ten minutes. If the slot's control differs
    // — the browser last played a seven-day, or a one-minute — that game is the
    // one to hand back, unfinished games only: a finished one belongs to a control
    // the visitor can still name exactly.
    if (!stored && !timeControlPinned) {
      const any = readAnyStoredPersonalGame()
      if (any && any.status === 'active') stored = any
    }
    freshOriginRef.current = stored === null
    if (stored) {
      setActiveTimeControl({
        timeControlMs: stored.timeControlMs,
        incrementMs: stored.incrementMs,
      })
    } else {
      setActiveTimeControl(nextTimeControl)
    }
    setSnapshot(stored ?? freshSnapshot(nextTimeControl))
    soundedStatusRef.current = null
    soundedLowTimeRef.current = new Set()
    setStorageReady(true)
    // A new time control is a new game, so the restore repeats with its own slot.
  }, [timeControlMinutes, incrementSeconds, timeControlPinned])

  /**
   * Save every change of the snapshot: a move, a flag, a resignation, a reset. The
   * clocks keep ticking inside `LiveClock` rather than the snapshot, and `activeSince`
   * is the anchor, so a reload can subtract the time that passed without a write per
   * tick.
   */
  useEffect(() => {
    if (!storageReady) return
    // A board that was never played is not worth a slot: writing it would replace
    // the unfinished game the slot holds with an empty start position. Until a move
    // is played or a resignation signed, the board exists only for this visit.
    if (freshOriginRef.current) return
    // While a time-control change is being restored, the snapshot still belongs to
    // the previous game. Writing it now would overwrite the slot the restore is about
    // to read.
    if (
      snapshot.timeControlMs !== activeTimeControl.timeControlMs ||
      snapshot.incrementMs !== activeTimeControl.incrementMs
    ) {
      return
    }
    writeStoredPersonalGame(snapshot)
  }, [
    snapshot,
    storageReady,
    activeTimeControl.timeControlMs,
    activeTimeControl.incrementMs,
  ])

  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null)
  const [moveTargets, setMoveTargets] = useState<Square[]>([])
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null)
  const [error, setError] = useState<string | null>(null)
  /**
   * Which move the board is showing, counted from zero, or null while live.
   *
   * The room is played by one person on both sides, so there is no opponent to keep
   * the game moving underneath a reader who has stepped back into it — but the walk
   * itself is the same one the online room offers, for the same reason: a move played
   * a moment ago is the one a player wants to look at again.
   */
  const [reviewMoveIndex, setReviewMoveIndex] = useState<number | null>(null)
  const [isAutoPlaying, setIsAutoPlaying] = useState(false)
  const [sidebarTab, setSidebarTab] = useState<'history' | 'settings'>('history')
  const [resignConfirmOpen, setResignConfirmOpen] = useState(false)

  const { skinId: boardSkinId, setSkinId: setBoardSkinId } = useBoardSkin()
  const { skinId: pieceSkinId, setSkinId: setPieceSkinId } = usePieceSkin()
  const { enabled: boardRotationEnabled, setEnabled: setBoardRotationEnabled } =
    useBoardRotationPreference()
  const { entitlements: planEntitlements } = usePlanEntitlements()
  const maxReviewDepth = planEntitlements?.maxReviewDepth ?? 19
  const { depth: reviewDepth, setDepth: setReviewDepth } =
    useReviewDepth(maxReviewDepth)
  const activeBoardSkin =
    BOARD_SKINS.find((skin) => skin.id === boardSkinId) ??
    BOARD_SKINS.find((skin) => skin.id === DEFAULT_BOARD_SKIN_ID) ??
    BOARD_SKINS[0]!
  const { enabled: premoveEnabled, setEnabled: setPremoveEnabled } = usePremovePreference()
  const { enabled: voiceEnabled, setEnabled: setVoiceEnabled } = useVoicePreference()
  const { enabled: announceEnabled, setEnabled: setAnnounceEnabled } = useAnnouncePreference()
  const {
    input: voiceLanguage,
    setInput: setVoiceLanguage,
    output: announceLanguage,
    setOutput: setAnnounceLanguage,
  } = useSpeechLanguages()
  const voiceSupported = useMemo(() => isSpeechRecognitionSupported(), [])
  const announceSupported = useMemo(() => isSpeechSynthesisSupported(), [])

  const chessState = useMemo(() => new Chess(snapshot.fen), [snapshot.fen])
  const moveCount = snapshot.moves.length

  /**
   * The position the board draws.
   *
   * While live it is the snapshot's own; while a past move is reviewed it is replayed
   * from the start, because only the SANs are stored and a FEN for every move never
   * was.
   */
  const reviewBoardFen = useMemo(() => {
    if (reviewMoveIndex === null) return snapshot.fen
    const chess = new Chess()
    snapshot.moves.slice(0, reviewMoveIndex).forEach((move) => {
      chess.move(move.san)
    })
    return chess.fen()
  }, [snapshot, reviewMoveIndex])

  // Read off the FEN rather than through chess.js: the position on the board decides
  // the viewpoint, and this room's viewpoint follows the seat to move — played live
  // or walked back to. Rotation is a choice, though: turned off, the board keeps
  // white at the bottom and stops following the move.
  const displayedTurn = reviewBoardFen.split(' ')[1] === 'b' ? 'b' : 'w'
  const perspective: PlayerColor = boardRotationEnabled
    ? displayedTurn === 'w'
      ? 'white'
      : 'black'
    : 'white'
  const topColor: PlayerColor = perspective === 'white' ? 'black' : 'white'

  /** This seat's material lead, the one figure the room draws before stripping the
   *  other side's tally off the board again. Reviewed positions draw the live count;
   *  a personal game is short enough that the difference is past caring. */
  const materialLead = useMemo(() => {
    const points = materialByColour(snapshot.fen, snapshot.moves)
    return {
      white: points.white - points.black,
      black: points.black - points.white,
    }
  }, [snapshot])

  /** Result word beside a seat's name, the room's own three: بردها به برنده، باخت به
   *  بازنده، و مساوی به هر دو. A resigned game ends as مات with a reason, so the
   *  winner's seat still gets برد. */
  const seatResult = (seatColor: PlayerColor): PlayerStripResult | null => {
    if (snapshot.status === 'draw') return { label: 'مساوی', tone: 'draw' }
    if (
      (snapshot.status === 'checkmate' || snapshot.status === 'timeout') &&
      snapshot.winner
    ) {
      return snapshot.winner === seatColor
        ? { label: 'برد', tone: 'win' }
        : { label: 'باخت', tone: 'loss' }
    }
    return null
  }

  const seatRemainingMs = (seatColor: PlayerColor): number =>
    reviewedEntry
      ? seatColor === 'white'
        ? reviewedEntry.whiteTimeMs
        : reviewedEntry.blackTimeMs
      : seatColor === 'white'
        ? snapshot.whiteTimeMs
        : snapshot.blackTimeMs

  const renderSeatStrip = (seatColor: PlayerColor, testIdPrefix: 'own' | 'opponent') => (
    <PlayerStrip
      color={seatColor}
      name={snapshot.players[seatColor]?.name ?? ''}
      playerId={snapshot.players[seatColor]?.id ?? null}
      rating={null}
      deviation={null}
      isBot={false}
      fen={snapshot.fen}
      moves={snapshot.moves}
      lead={materialLead[seatColor]}
      remainingMs={seatRemainingMs(seatColor)}
      // زمان واقعی فقط تا وقتی زنده است لنگر دارد؛ مرور گذشته از ذخیره‌ی ورودیه‌ها
      // می‌خواند، همان ساعتی که لنگرش ایستاده.
      activeSince={reviewMoveIndex === null ? snapshot.activeSince : null}
      running={
        reviewMoveIndex === null &&
        snapshot.status === 'active' &&
        snapshot.turn === seatColor
      }
      result={seatResult(seatColor)}
      testIdPrefix={testIdPrefix}
      showClock
    />
  )
  const king = kingState(reviewBoardFen)
  const checkSquare = king && !king.checkmate ? king.square : null
  const checkmateSquare =
    king?.checkmate && reviewMoveIndex === null ? king.square : null
  // A draw is badged on both kings at once: neither side lost. Withheld while a past
  // move is reviewed, for the same reason the mate's is.
  const drawnKings =
    snapshot.status === 'draw' && reviewMoveIndex === null
      ? bothKingSquares(snapshot.fen)
      : null
  const currentTurn = snapshot.turn
  const turnColor = currentTurn === 'white' ? 'w' : 'b'

  /**
   * The last move the board is showing, which belongs to the position it shows and
   * not to the game's real last move: stepped back one, the move before the reviewed
   * one is what lights up; stepped back to the start, nothing does.
   */
  const displayedLastMove = useMemo(() => {
    if (reviewMoveIndex === null) return snapshot.lastMove
    if (reviewMoveIndex === 0) return null
    const move = snapshot.moves[reviewMoveIndex - 1]
    return { from: move.from, to: move.to, san: move.san }
  }, [snapshot, reviewMoveIndex])

  /** Which move in the list the board is currently showing, or -1 when none match. */
  const boardMoveIndex = reviewMoveIndex === null ? moveCount - 1 : reviewMoveIndex - 1

  /** The history entry the reviewed position belongs to: its stored clocks are what
   *  the strips show while the past is on the board, since the live snapshot's have
   *  kept burning since. */
  const reviewedEntry =
    reviewMoveIndex !== null && reviewMoveIndex > 0 ? snapshot.moves[reviewMoveIndex - 1] : null

  const clearSelection = () => {
    setSelectedSquare(null)
    setMoveTargets([])
  }

  const applyMove = (move: { from: Square; to: Square; promotion?: PromotionPiece }) => {
    const moveResult = chessState.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion,
    })
    if (!moveResult) {
      setError('Move failed.')
      clearSelection()
      setPendingPromotion(null)
      return
    }
    playMoveSound(moveResult.san)
    const now = Date.now()
    // نوبتی که تمام شده از ساعت مهره‌اش کم شده است؛ انقضای نوبت قبل از این حرکت به
    // حساب می‌آید، و ساعت بعدی از لحظه‌ی ثبت این حرکت دوباره می‌سوزد.
    const elapsedSinceTurnStart = snapshot.activeSince ? now - snapshot.activeSince : 0
    const moverIsWhite = snapshot.turn === 'white'
    // افزایش از بازیِ روی صفحه می‌آید نه از URL: بازی جای‌گزین‌شده ممکن است با
    // کنترلی غیر از همین بازدید باز شده باشد.
    const moverRemaining = Math.max(
      0,
      (moverIsWhite ? snapshot.whiteTimeMs : snapshot.blackTimeMs) -
        elapsedSinceTurnStart
    ) + activeTimeControl.incrementMs
    const nextClock: PersonalClock = {
      whiteTimeMs: moverIsWhite ? moverRemaining : snapshot.whiteTimeMs,
      blackTimeMs: moverIsWhite ? snapshot.blackTimeMs : moverRemaining,
      activeSince: now,
    }
    const nextMoves = [
      ...snapshot.moves,
      {
        from: moveResult.from,
        to: moveResult.to,
        san: moveResult.san,
        piece: `${moveResult.color}${moveResult.piece}` as PieceCode,
        createdAt: now,
        whiteTimeMs: nextClock.whiteTimeMs,
        blackTimeMs: nextClock.blackTimeMs,
      },
    ]
    const nextSnapshot = formatSnapshot(
      chessState,
      { from: moveResult.from, to: moveResult.to, san: moveResult.san },
      nextMoves,
      nextClock,
      activeTimeControl
    )
    setSnapshot(nextSnapshot)
    // A move makes the board a game: from here on it belongs in the slot.
    freshOriginRef.current = false
    // A move played while the past was being read returns the reader to live,
    // and the walk's autoplay does not ride over a game that changed under it.
    stopAutoPlay()
    setReviewMoveIndex(null)
    setError(null)
    clearSelection()
    setPendingPromotion(null)
  }

  const handleSquareClick = (square: Square) => {
    // The past is read-only: a board stepped back shows a position that had already
    // been played, and the live `chessState` underneath it holds none of it. Playing
    // from there would not touch the reviewed position — it would mutate the live
    // game invisibly instead — so the walk is the only thing that answers clicks
    // while it is away from the end of the line.
    if (reviewMoveIndex !== null) return
    if (snapshot.status !== 'active' || pendingPromotion) return

    if (!selectedSquare) {
      const piece = chessState.get(square)
      if (!piece || piece.color !== turnColor) return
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
      if (piece && piece.color === turnColor) {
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
        options: uniquePromotionOptions,
      })
      return
    }

    applyMove({ from: selectedSquare, to: square })
  }

  const handlePromotionChoice = (promotion: PromotionPiece) => {
    if (!pendingPromotion) return
    applyMove({
      from: pendingPromotion.from,
      to: pendingPromotion.to,
      promotion,
    })
  }

/**
 * The five steps of the walk, offered on the same tiles the room walks a game with.
 *
 * This room's review index counts the moves shown, so it runs from zero — the empty
 * board — to `moveCount`; live is null. Stepping down stops the autoplay first, the
 * way a tap into the line stops the tape it was riding.
 */
const stopAutoPlay = useCallback(() => {
  setIsAutoPlaying(false)
}, [])

const goToFirstMove = useCallback(() => {
  stopAutoPlay()
  setReviewMoveIndex(0)
}, [stopAutoPlay])

const goToPreviousMove = useCallback(() => {
  stopAutoPlay()
  const start = reviewMoveIndex === null ? moveCount : reviewMoveIndex
  const target = Math.max(0, start - 1)
  if (target !== start) playHistoryMoveSound(snapshot.moves, target)
  setReviewMoveIndex(target)
}, [moveCount, reviewMoveIndex, snapshot.moves, stopAutoPlay])

const goToNextMove = useCallback(() => {
  stopAutoPlay()
  if (reviewMoveIndex === null) return
  const next = reviewMoveIndex + 1
  const target = next >= moveCount ? null : next
  playHistoryMoveSound(snapshot.moves, target)
  setReviewMoveIndex(target)
}, [moveCount, reviewMoveIndex, snapshot.moves, stopAutoPlay])

const goToLastMove = useCallback(() => {
  stopAutoPlay()
  if (reviewMoveIndex === null) return
  playHistoryMoveSound(snapshot.moves, null)
  setReviewMoveIndex(null)
}, [reviewMoveIndex, snapshot.moves, stopAutoPlay])

// Stepping back is reading, not playing: anything agreed on the live board — a
// selection, its targets, a promotion question — leaves the past position empty.
useEffect(() => {
  if (reviewMoveIndex === null) return
  setSelectedSquare(null)
  setMoveTargets([])
  setPendingPromotion(null)
}, [reviewMoveIndex])

/**
 * The arrow keys walk the line, the way they walk a game on every video player.
 *
 * The same keys the online room answers to, and the same guards: no modifier (the
 * browser's own chords stay the browser's), and no field in focus (an arrow typed
 * into a form belongs to the field). In this room the keys can read a game only —
 * they never play one.
 */
useEffect(() => {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return
    const target = event.target as HTMLElement | null
    if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      goToPreviousMove()
      return
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      goToNextMove()
    }
  }
  window.addEventListener('keydown', onKeyDown)
  return () => window.removeEventListener('keydown', onKeyDown)
}, [goToNextMove, goToPreviousMove])

const canGoFirstOrPrevious = moveCount > 0 && (reviewMoveIndex === null || reviewMoveIndex > 0)
const canGoNextOrLast = moveCount > 0 && reviewMoveIndex !== null && reviewMoveIndex < moveCount
const canAutoPlay = canGoNextOrLast

const handleToggleAutoPlay = useCallback(() => {
  if (isAutoPlaying) {
    stopAutoPlay()
    return
  }
  if (!canAutoPlay) return
  goToNextMove()
  setIsAutoPlaying(true)
}, [canAutoPlay, goToNextMove, isAutoPlaying, stopAutoPlay])

useEffect(() => {
  if (!isAutoPlaying || reviewMoveIndex === null) return
  const timer = window.setTimeout(() => {
    const next = reviewMoveIndex + 1
    const target = next >= moveCount ? null : next
    playHistoryMoveSound(snapshot.moves, target)
    if (target === null) setIsAutoPlaying(false)
    setReviewMoveIndex(target)
  }, 2000)
  return () => window.clearTimeout(timer)
}, [isAutoPlaying, moveCount, reviewMoveIndex, snapshot.moves])

/**
 * پرچم افتاده است و بازی تمام است.
 *
 * ساعتِ هیچ‌کس بلاتکلیف نمی‌ماند: ساعتی که به صفر رسیده، نوبت دارش را می‌بازد، همان
 * `status: 'timeout'` با برنده‌ی طرف دیگر که اتاق آنلاین می‌نویسد. تایمر تا لحظه‌ی
 * پرچم برنامه‌ریزی می‌شود چون هیچ تیک دیگری نیست که آن لحظه را ببیند — و گارد
 * `updatedAt` جای خالی‌ای است که با یک اسنپ‌شات تازه‌تر رقابت نکند.
 *
 * بازی‌های چندروزه از سقفِ `setTimeout` (حدود ۲۴٫۸ روز) فراتر نمی‌روند، ولی اگر
 * کنترلی عمداً بیشتر از آن تنظیم شود، تایمر زنجیر می‌شود تا پرچم بیفتد و موتور
 * مرورگر آن را زودتر از موعد نپراند.
 */
useEffect(() => {
  if (snapshot.status !== 'active') return
  const remaining = snapshot.turn === 'white' ? snapshot.whiteTimeMs : snapshot.blackTimeMs
  const anchor = snapshot.activeSince
  const flagSnapshot = () => setSnapshot((current) => {
    if (current.updatedAt !== snapshot.updatedAt) return current
    return {
      ...current,
      status: 'timeout',
      winner: current.turn === 'white' ? 'black' : 'white',
      drawReason: 'Flag fell',
      activeSince: null,
      updatedAt: Date.now(),
    }
  })
  const MAX_TIMEOUT_MS = 2_147_000_000
  let timer = 0
  // A move (a new snapshot) restarts this effect with the new clock; a chain still
  // pending from the old one must not re-arm itself. Each ring checks this and the
  // cancelled chain dies on the spot.
  let cancelled = false
  const checkFlag = () => {
    if (cancelled) return
    const elapsed = anchor ? Date.now() - anchor : 0
    const msLeft = remaining - elapsed
    if (msLeft <= 0) {
      flagSnapshot()
      return
    }
    // بالای سقفِ تایمر مرورگر، زنجیر می‌شود: هر حلقه تا سقف می‌سوزد و ادامه‌ی
    // زمان را دوباره برنامه‌ریزی می‌کند.
    timer = window.setTimeout(checkFlag, Math.min(msLeft, MAX_TIMEOUT_MS))
  }
  checkFlag()
  return () => {
    cancelled = true
    window.clearTimeout(timer)
  }
}, [snapshot])

/**
 * The sounds of a finished local game.
 *
 * A mate's sound already played with the mating move, and the game-over card landing a
 * moment later is that same event. A resignation and a flag fall arrive without a move
 * of their own, so they are the endings this effect answers.
 */
useEffect(() => {
  const previous = soundedStatusRef.current
  soundedStatusRef.current = snapshot.status
  if (previous === null || previous === snapshot.status || previous !== 'active') return
  if (snapshot.status === 'draw') {
    playResultSound('drawn')
    return
  }
  if (snapshot.status === 'timeout') {
    playResultSound('lost')
    return
  }
  if (snapshot.status === 'checkmate' && snapshot.drawReason?.includes('resigned')) {
    playResultSound('lost')
  }
}, [snapshot.status, snapshot.drawReason])

/**
 * One warning per side as its clock enters the last half minute.
 *
 * Both seats are played from the same screen, so both deserve the warning; each side
 * gets one per game rather than one per turn, because a clock that keeps crossing the
 * same line is not news. Multi-day games are left out: half a minute is not a meaningful
 * warning on a clock measured in days.
 */
useEffect(() => {
  if (snapshot.status !== 'active') return
  if (snapshot.timeControlMs > 3_600_000) return
  if (!snapshot.activeSince) return
  const side = snapshot.turn
  if (soundedLowTimeRef.current.has(side)) return
  const remaining = side === 'white' ? snapshot.whiteTimeMs : snapshot.blackTimeMs
  const msLeft = remaining - Math.max(0, Date.now() - snapshot.activeSince)
  const warnAtMs = 30_000
  if (msLeft <= warnAtMs) {
    soundedLowTimeRef.current.add(side)
    playSound('low-time')
    return
  }
  const delay = msLeft - warnAtMs
  if (delay > 2_147_000_000) return
  const timer = window.setTimeout(() => {
    soundedLowTimeRef.current.add(side)
    playSound('low-time')
  }, delay)
  return () => window.clearTimeout(timer)
}, [snapshot])

/**
 * The chime of the game the page opens on.
 *
 * The stored game is put back a frame after mount, so this waits for that and stays
 * quiet for a game that was already under way. A reset or a new time control has its
 * own start path.
 */
useEffect(() => {
  if (!storageReady || startedGameSoundRef.current) return
  if (snapshot.status !== 'active' || snapshot.moves.length > 0) return
  startedGameSoundRef.current = true
  playSound('game-start')
}, [storageReady, snapshot.status, snapshot.moves.length])

const resetGame = () => {
  stopAutoPlay()
  // موارد تازه دوباره «بازیِ اجرانشده»اند: تا اولین حرکت‌شان نوشته نمی‌شوند.
  freshOriginRef.current = true
  // بازی مجدد با کنترل خودِ بازی روی صفحه ادامه می‌یابد، نه کنترل URL: بازیِ
  // هفت‌روزه‌ای که بدون پارامتر بازگشته، دوباره هفت‌روزه باز می‌شود.
  setSnapshot(freshSnapshot(activeTimeControl))
  soundedLowTimeRef.current = new Set()
  playSound('game-start')
  setReviewMoveIndex(null)
  setError(null)
  clearSelection()
  setPendingPromotion(null)
}

  /**
   * Ends the game the way the online room's own resign does: the seat to move lays
   * its king down, the other side wins and the reason names who resigned — the same
   * status, winner pair and English reason string the room store writes, so anything
   * that reads a result later reads both games the same way.
   */
  const handleResign = () => {
    if (snapshot.status !== 'active') return
    const resigning = snapshot.turn
    // انصراف تصمیم صریح بازیکن است: نتیجه‌اش مثل یک حرکت، بازیِ روی صفحه را
    // «اجراشده» می‌کند و حق نوشتن به اسلات می‌دهد.
    freshOriginRef.current = false
    setSnapshot({
      ...snapshot,
      status: 'checkmate',
      winner: resigning === 'white' ? 'black' : 'white',
      drawReason: `${snapshot.players[resigning]?.name ?? resigning} resigned`,
      activeSince: null,
      updatedAt: Date.now(),
    })
    clearSelection()
    setPendingPromotion(null)
  }

  return (
    <main className="flex min-h-screen flex-col bg-[#1E1E1E] text-[#f0f0f0] lg:flex-row lg:bg-[#262626]">
      <PageRail activeDestinationId="game" />
      {/* بالا بدون فاصله: نوار بازیکن از امتداد خود صفحه شروع می‌شود و تهیِ
          بین نوار و لبه‌ی بالای سایت نمی‌ماند — حاشیه‌ها فقط پایین و کناره‌ها
          نفس می‌گیرند. */}
      <div className="mx-auto flex w-full flex-1 flex-col gap-5 px-0.5 pb-4 sm:px-4 sm:pb-5 lg:px-0 lg:pb-0 lg:min-w-0">
        {error ? <p className="rounded-[4px] bg-[#b91b1b]/40 px-4 py-3 text-sm text-red-100">{error}</p> : null}

        {/* `flex-1` on a `min-h-screen` column is what gives the sidebar its full
            height: the page's own room does the same, and without a definite height
            the row is only as tall as the board, so the list stops short of the page's
            end. The `1fr` row is what hands that height to the aside rather than
            leaving it stacked at the top of a taller grid box. */}
        <section className="grid flex-1 grid-rows-[auto_1fr] gap-x-5 gap-y-0 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[minmax(0,1fr)] lg:gap-y-5">
          <div className="flex min-h-0 flex-col items-center gap-4">
            {/* نوارهای بازیکن هم‌عرض تخته‌اند و به آن چسبیده‌اند: هر سه در یک جعبه
                با همان سقف عرضِ ارتفاع صفحه‌اند، همان قابی که اتاق آنلاین به کار
                می‌برد و نوار و تخته و پنل‌های زیرش را روی یک لبه نگه می‌دارد. */}
            <div
              className="relative mx-auto w-full"
              style={{ maxWidth: 'min(100%, calc(100dvh - 140px))' }}
            >
              {renderSeatStrip(topColor, 'opponent')}
              <ChessBoard
                fen={reviewBoardFen}
                lastMove={displayedLastMove}
                perspective={perspective}
                selectedSquare={selectedSquare}
                highlightedMoves={moveTargets}
                onSquareClick={handleSquareClick}
                checkSquare={checkSquare}
                checkmate={
                  checkmateSquare ? { square: checkmateSquare, color: king?.color ?? 'w' } : null
                }
                drawKings={drawnKings}
              />
              {renderSeatStrip(perspective, 'own')}
            </div>
            {pendingPromotion ? (
              <section className="w-full rounded-[4px] bg-[#262421] p-3">
                <p className="mb-3 text-sm font-semibold text-[#f0f0f0]" data-testid="personal-promotion-picker-title">
                  انتخاب مهره ارتقای سرباز
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {pendingPromotion.options.map((promotion) => {
                    return (
                      <button
                        key={promotion}
                        type="button"
                        onClick={() => handlePromotionChoice(promotion)}
                        data-testid={`personal-promotion-option-${promotion}`}
                        className="flex items-center justify-center rounded-[4px] bg-[#403d39] px-3 py-2 text-sm font-semibold text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
                        aria-label={PROMOTION_LABELS[promotion]}
                      >
                        <img
                          src={PROMOTION_ICON_BY_COLOR[snapshot.turn][promotion]}
                          alt={PROMOTION_LABELS[promotion]}
                          className="h-10 w-10"
                        />
                      </button>
                    )
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => setPendingPromotion(null)}
                  className="mt-3 rounded-[4px] bg-[#403d39] px-3 py-1.5 text-xs font-semibold text-[#f0f0f0] transition-colors hover:bg-[#4a4744]"
                >
                  انصراف
                </button>
              </section>
            ) : null}
          </div>

          <aside className="flex w-full flex-col overflow-hidden bg-[#1e1e1e] pt-4 lg:pt-0">
            <section className="border-b border-[#3f3b38] px-3 pb-4 pt-2">
              <div className="flex w-full items-center justify-center gap-2" dir="ltr">
                <MoveNavButton
                  onClick={goToFirstMove}
                  disabled={!canGoFirstOrPrevious}
                  title="حرکت اول"
                  icon={<MoveNavIcon name="first" />}
                  testId="game-first"
                />
                <MoveNavButton
                  onClick={goToPreviousMove}
                  disabled={!canGoFirstOrPrevious}
                  title="حرکت قبلی"
                  icon={<MoveNavIcon name="prev" />}
                  testId="game-prev"
                />
                <MoveNavButton
                  onClick={handleToggleAutoPlay}
                  disabled={!canAutoPlay}
                  title={isAutoPlaying ? 'توقف پخش خودکار' : 'پخش خودکار تا آخر'}
                  icon={<MoveNavIcon name={isAutoPlaying ? 'pause' : 'play'} />}
                  active={isAutoPlaying}
                  testId="game-autoplay"
                />
                <MoveNavButton
                  onClick={goToNextMove}
                  disabled={!canGoNextOrLast}
                  title="حرکت بعدی"
                  icon={<MoveNavIcon name="next" />}
                  testId="game-next"
                />
                <MoveNavButton
                  onClick={goToLastMove}
                  disabled={!canGoNextOrLast}
                  title="حرکت آخر"
                  icon={<MoveNavIcon name="last" />}
                  testId="game-last"
                />
              </div>
              <div className="mt-3 flex items-center gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSidebarTab((current) => (current === 'settings' ? 'history' : 'settings'))}
                    aria-pressed={sidebarTab === 'settings'}
                    aria-expanded={sidebarTab === 'settings'}
                    aria-label="تنظیمات بازی"
                    data-testid="game-settings-btn"
                    className={[
                      'rounded-[4px] p-2 text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]',
                      sidebarTab === 'settings' ? 'bg-[#403d39] text-[#f0f0f0]' : '',
                    ].join(' ')}
                    title="تنظیمات بازی"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.8}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      className="h-5 w-5"
                    >
                      <circle cx="12" cy="12" r="3" />
                      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6h.09A1.65 1.65 0 0 0 10 3.09V3a2 2 0 0 1 4 0v.09A1.65 1.65 0 0 0 15 4.6a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                    </svg>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setSidebarTab('history')}
                  aria-pressed={sidebarTab === 'history'}
                  title="تاریخچه بازی"
                  aria-label="تاریخچه بازی"
                  data-testid="history-toggle-btn"
                  className={[
                    'rounded-[4px] p-2 text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]',
                    sidebarTab === 'history' ? 'bg-[#403d39] text-[#f0f0f0]' : '',
                  ].join(' ')}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.8}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="h-5 w-5"
                  >
                    <path d="M8 6h13M8 12h13M8 18h13" />
                    <path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
                  </svg>
                </button>
                {/* The retry of a game that has nobody to ask: one person sits both
                    sides, so the rematch is not an offer to another seat but a fresh
                    board for the same two. `mr-auto` stays on the resign beside it,
                    which is what pins the pair to the far end of the row together. */}
                <button
                  type="button"
                  onClick={resetGame}
                  data-testid="personal-rematch-btn"
                  className="rounded-[4px] px-2 py-2 text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40"
                  title="بازی مجدد"
                >
                  <RematchIcon />
                </button>
                <button
                  type="button"
                  disabled={snapshot.status !== 'active'}
                  onClick={() => setResignConfirmOpen(true)}
                  data-testid="chat-resign-btn"
                  className="mr-auto rounded-[4px] px-2 py-2 transition-colors hover:bg-[#403d39] disabled:cursor-not-allowed disabled:opacity-40"
                  title="انصراف"
                >
                  <img
                    src="/icons/enseraf.webp"
                    alt="resign"
                    width={20}
                    height={20}
                    className="h-5 w-5"
                  />
                </button>
              </div>
            </section>
            {sidebarTab === 'settings' ? (
              <GameSettingsPanel
                boardRotationEnabled={boardRotationEnabled}
                onBoardRotationChange={setBoardRotationEnabled}
                premoveEnabled={premoveEnabled}
                onPremoveChange={setPremoveEnabled}
                voiceEnabled={voiceEnabled}
                onVoiceChange={setVoiceEnabled}
                voiceSupported={voiceSupported}
                voiceLanguage={voiceLanguage}
                onVoiceLanguageChange={setVoiceLanguage}
                announceLanguage={announceLanguage}
                onAnnounceLanguageChange={setAnnounceLanguage}
                announceEnabled={announceEnabled}
                onAnnounceChange={setAnnounceEnabled}
                announceSupported={announceSupported}
                selectedSkinId={boardSkinId}
                onSelectSkin={setBoardSkinId}
                selectedPieceSkinId={pieceSkinId}
                onSelectPieceSkin={setPieceSkinId}
                boardLight={activeBoardSkin.light}
                boardDark={activeBoardSkin.dark}
                reviewDepth={reviewDepth}
                onReviewDepthChange={setReviewDepth}
                maxReviewDepth={maxReviewDepth}
              />
            ) : (
              <MoveList
                moves={snapshot.moves}
                fill
                activeIndex={boardMoveIndex}
                onSelectMove={(index) => {
                  stopAutoPlay()
                  playHistoryMoveSound(snapshot.moves, index + 1)
                  setReviewMoveIndex(index + 1)
                }}
              />
            )}
          </aside>
        </section>
      </div>
      {resignConfirmOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
          <div className="w-full max-w-sm rounded-[4px] bg-[#262421] p-6 shadow-2xl">
            <p className="mb-4 text-center text-sm font-semibold text-[#f3efe8]">
              مطمئنید میخواهید انصراف دهید؟
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setResignConfirmOpen(false)
                  handleResign()
                }}
                className="rounded-[4px] bg-[#df3c2c] px-5 py-2 text-sm font-semibold text-[#fff] transition-colors hover:bg-[#c53a2b]"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => setResignConfirmOpen(false)}
                className="rounded-[4px] bg-[#403d39] px-5 py-2 text-sm font-semibold text-[#e6e2da] transition hover:bg-[#3f3b38]"
              >
                لغو
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  )
}
