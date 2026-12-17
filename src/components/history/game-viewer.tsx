'use client'

import type { ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ChessBoard } from '@/components/chess/chess-board'
import { MoveList } from '@/components/chess/move-list'
import { PlayerStrip, type PlayerStripResult } from '@/components/chess/player-strip'
import {
  bothKingSquares,
  kingInCheckSquare,
  kingState,
  winningKingSquare,
} from '@/lib/chess/check-square'
import { materialByColour } from '@/lib/chess/captured'
import { getClientId, recordFeatureUsage } from '@/lib/chess/client'
import { findBoardSkin } from '@/lib/chess/board-skins'
import { useBoardSkin } from '@/lib/chess/board-skin-preference'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'
import { profileHrefForName } from '@/lib/profile/constants'
import { playHistoryMoveSound } from '@/lib/sound/sound-effects'
import { BoardSkinPicker } from '@/components/chess/board-skin-picker'
import { PieceSkinPicker } from '@/components/chess/piece-skin-picker'
import type { PlayerColor } from '@/lib/chess/types'
import type { PlayableGame } from '@/lib/history/game-loader'
import {
  buildTimeline,
  ownColorOf,
  readHistoryOwner,
  type HistoryOwner,
} from '@/lib/history/playback'
import type { HistorySource } from '@/lib/history/types'

/**
 * A finished game, opened on the room's own board.
 *
 * The page a history row opens into is drawn from the same parts the live room is —
 * the two player strips, the board with its badges, the sidebar's nav tiles and move
 * list — so a game of the past is read in the shape a game always has on this site.
 * What is different is only what a finished game needs differently: the clocks hold
 * at their last reading instead of ticking, the nav walks a record instead of a socket,
 * and the strip that the room fills with anchors prints the game's result in its place.
 *
 * Driven by moves rather than by a PGN, so the same component plays a game of ours and a
 * game from chess.com without knowing which. The moves arrive already reduced to standard
 * notation and a starting position by the server; what happens here is the part the server
 * has no reason to do — walking through them and holding a board per ply.
 *
 * Read-only by design. This is a record of a game that is over, and a board that let you
 * move in it would be a second game pretending to be the first.
 */

/** How often autoplay advances the walk, in the room's own reveal rhythm. */
const AUTOPLAY_STEP_MS = 1_200

/**
 * The loading face of the game viewer, drawn in the shape of the page it becomes.
 *
 * The two strips and the board in the room's own arrangement, with each strip's
 * parts in the positions the real strip puts them: the clock skeleton at the end
 * the clock occupies, the name, the rating and the avatar at the other. The boards
 * and bars are the site's blue-tinted charcoals rather than grays, and the board
 * itself is an alternating checker under a slow pulse — a plain slab reads as
 * "broken", a checker reads as "chess on its way".
 */
function GameViewerLoading() {
  const strip = (
    <div className="relative flex h-[58px] items-center gap-3 bg-[#22282f] px-3">
      {/* The clock's own box, first in the source like the room's strip, which
          lands it on the right-hand end of a right-to-left row. */}
      <div className="flex h-[40px] min-w-[90px] shrink-0 animate-pulse items-center justify-center rounded-[4px] bg-[#38414d]">
        <div className="h-3 w-12 rounded-full bg-[#4d5969]" />
      </div>
      {/* Same flex room the strip gives the identity: name, rating and avatar
          pushed to the far end of what the clock leaves. */}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-3">
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <div className="flex items-center gap-2">
            <div className="h-4 w-28 animate-pulse rounded-full bg-[#36404c]" />
            <div className="h-3 w-10 animate-pulse rounded-full bg-[#2f3844]" />
          </div>
        </div>
        <div className="h-10 w-10 shrink-0 animate-pulse rounded-[4px] bg-[#36404c]" />
      </div>
      {/* The strip's soft edge, retinted to the site's blues. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-[linear-gradient(to_bottom,transparent_0%,#1a2027_38%,#242b33_72%,#2b333d_88%,#171c22_100%)]"
      />
    </div>
  )
  return (
    <div
      className="flex min-h-[60dvh] w-full flex-col items-center justify-center gap-5 bg-[#1e1e1e] py-10"
      data-testid="game-viewer-loading"
    >
      <div className="w-full max-w-[min(100%,calc(100dvh-140px))]">
        <div className="overflow-hidden rounded-t-[4px]">{strip}</div>
        <div
          className="relative w-full animate-pulse pt-[100%]"
          style={{
            background:
              'repeating-conic-gradient(#262d35 0% 25%, #323b46 0% 50%) 0 0 / 24% 24%',
          }}
        />
        <div className="overflow-hidden rounded-b-[4px]">{strip}</div>
      </div>
      <div className="flex items-center gap-3">
        <div
          aria-hidden="true"
          className="h-5 w-5 animate-spin rounded-full border-2 border-[#749bbf] border-t-transparent"
        />
        <p className="text-sm font-semibold text-[#E8E2D4]">در حال بارگذاری بازی…</p>
      </div>
    </div>
  )
}

/**
 * The clock both seats started on, read from a provider's own time control.
 *
 * The PGN's first clock comment belongs to the first move, not to the empty board, so
 * before either seat has moved there is no reading to carry forward. A provider writes
 * its base time in seconds (`60`, `180+2`), unlike our own games, whose header spells the
 * same thing in minutes; this is only asked for provider games.
 */
function startingClockMs(timeControl: string | null): number | null {
  const match = /^(\d+)(?:\+\d+)?$/.exec((timeControl ?? '').trim())
  if (!match) return null
  const baseMs = Number(match[1]) * 1000
  return Number.isFinite(baseMs) && baseMs > 0 ? baseMs : null
}

/**
 * One seat's word for how the game ended.
 *
 * The badge the strip draws is the rating change while a game runs; a record has no
 * change to draw, so the strip takes the result word in its place — the same place,
 * beside the name, where the room prints what a seat walked away with.
 */
function seatResultOf(result: string | null, color: PlayerColor): PlayerStripResult | null {
  if (result === '1-0') {
    return color === 'white' ? { label: 'برد', tone: 'win' } : { label: 'باخت', tone: 'loss' }
  }
  if (result === '0-1') {
    return color === 'black' ? { label: 'برد', tone: 'win' } : { label: 'باخت', tone: 'loss' }
  }
  if (result === '1/2-1/2') {
    return { label: 'مساوی', tone: 'draw' }
  }
  return null
}

/**
 * One of the room's five nav tiles, drawn the tile the room draws: forty-seven
 * pixels, the two-tone gradient, the shadow under it. The room keeps this shape
 * inside its own file because the room has it twice already; a page of the past
 * walks the same records with the same hands.
 */
function NavButton({
  onClick,
  disabled,
  title,
  icon,
  active = false,
  testId,
}: {
  onClick: () => void
  disabled: boolean
  title: string
  icon: ReactNode
  active?: boolean
  testId?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      data-testid={testId}
      className={[
        'flex h-[47px] min-w-[47px] flex-1 items-center justify-center rounded-xl transition-colors',
        disabled
          ? 'cursor-not-allowed bg-gradient-to-b from-[#38352f] to-[#2c2a27] text-[#7e766f]'
          : active
            ? 'bg-gradient-to-b from-[#57544f] to-[#403d39] text-[#f0f0f0] shadow-[0_2px_8px_-2px_rgba(0,0,0,0.7)]'
            : 'bg-gradient-to-b from-[#403d39] to-[#2c2a27] text-[#c8c4bd] shadow-[0_2px_8px_-2px_rgba(0,0,0,0.7)] hover:from-[#4a4744] hover:to-[#403d39] hover:text-[#f0f0f0]',
      ].join(' ')}
    >
      {icon}
    </button>
  )
}

/** The five steps of the walk, as one shape each — the room's own icons. */
function MoveNavIcon({
  name,
}: {
  name: 'first' | 'prev' | 'play' | 'pause' | 'next' | 'last'
}) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-7 w-7 fill-current">
      {name === 'first' ? (
        <path d="m6.07 22h-.13c-1.6 0-1.93-.33-1.93-1.93v-16.13c0-1.6.33-1.93 1.93-1.93h.13c1.6 0 1.93.33 1.93 1.93v16.13c0 1.6-.33 1.93-1.93 1.93zm13.86-.87-.07.07c-1.13 1.13-1.6 1.13-2.73 0l-6.4-6.37c-1.73-1.77-1.73-3.9 0-5.67l6.4-6.37c1.13 1.13 1.6 1.13 2.73 0l.07.07c1.13 1.13 1.13 1.6 0 2.73l-6.37 6.4 6.37 6.4c1.13 1.13 1.13 1.6 0 2.73zm0 0" />
      ) : null}
      {name === 'prev' ? (
        <path d="m16.27 21.13-.07.07c-1.13 1.13-1.6 1.13-2.73 0l-6.4-6.37c-1.73-1.77-1.73-3.9 0-5.67l6.4-6.37c1.13 1.13 1.6 1.13 2.73 0l.07.07c1.13 1.13 1.13 1.6 0 2.73l-6.37 6.4 6.37 6.4c1.13 1.13 1.13 1.6 0 2.73zm0 0" />
      ) : null}
      {name === 'play' ? (
        <path d="m20.5 12.8-12.73 8.73c-1.27.9-1.77.63-1.77-.93v-17.27c0-1.53.5-1.8 1.77-.9l12.73 8.77c.83.57.83 1.03 0 1.6zm0 0" />
      ) : null}
      {name === 'pause' ? (
        <path d="m8 5.5v13c0 1.1-.9 2-2 2s-2-.9-2-2v-13c0-1.1.9-2 2-2s2 .9 2 2zm12 0v13c0 1.1-.9 2-2 2s-2-.9-2-2v-13c0-1.1.9-2 2-2s2 .9 2 2z" />
      ) : null}
      {name === 'next' ? (
        <path d="m7.73 2.87.07-.07c1.13-1.13 1.6-1.13 2.73 0l6.4 6.37c1.73 1.77 1.73 3.9 0 5.67l-6.4 6.37c-1.13 1.13-1.6 1.13-2.73 0l-.07-.07c-1.13-1.13-1.13-1.6 0-2.73l6.37-6.4-6.37-6.4c-1.13-1.13-1.13-1.6 0-2.73zm0 0" />
      ) : null}
      {name === 'last' ? (
        <path d="m17.93 2h.13c1.6 0 1.93.33 1.93 1.93v16.13c0 1.6-.33 1.93-1.93 1.93h-.13c-1.6 0-1.93-.33-1.93-1.93v-16.13c0-1.6.33-1.93 1.93-1.93zm-13.86.87.07-.07c1.13-1.13 1.6-1.13 2.73 0l6.4 6.37c1.73 1.77 1.73 3.9 0 5.67l-6.4 6.37c-1.13 1.13-1.6 1.13-2.73 0l-.07-.07c-1.13-1.13-1.13-1.6 0-2.73l6.37-6.4-6.37-6.4c-1.13-1.13-1.13-1.6 0-2.73zm0 0" />
      ) : null}
    </svg>
  )
}

/** The room's list icon, for the tab key that marks which panel is open. */
function MoveHistoryIcon() {
  return (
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
  )
}

interface GameViewerProps {
  source: HistorySource
  gameId: string
  /** The row's own date, which is how chess.com's month archive is found. */
  playedAt: string | null
}

const MAX_AUTO_RETRIES = 2
const AUTO_RETRY_DELAY_MS = 1_500

export function GameViewer({ source, gameId, playedAt }: GameViewerProps) {
  const [owner, setOwner] = useState<HistoryOwner | null>(null)
  const [game, setGame] = useState<PlayableGame | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)
  const [isAutoRetrying, setIsAutoRetrying] = useState(false)
  const autoRetryCountRef = useRef(0)
  const autoRetryTimerRef = useRef<number | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  /** Which ply is on the board. `null` means the last one, which is where it opens. */
  const [ply, setPly] = useState<number | null>(null)
  /** The room's autoplay, walking a record that cannot go on its own. */
  const [isAutoPlaying, setIsAutoPlaying] = useState(false)
  /** Which tab the sidebar panel is holding, the room's own two. */
  const [sidebarTab, setSidebarTab] = useState<'history' | 'settings'>('history')
  /**
   * Which settings section is unfolded, when one is.
   *
   * The two pickers share one column, so both open at once would be a panel inside
   * a panel twice deep. An accordion answers that: opening one closes the other,
   * and the column carries one choice at a time.
   */
  const [settingsFold, setSettingsFold] = useState<'board' | 'piece' | null>(null)
  /**
   * Which way round the board is.
   *
   * Opens on the seat the reader sat at in the game, and can be turned from the
   * sidebar; the choice is the reader's, not the game's.
   */
  const [perspective, setPerspective] = useState<PlayerColor>('white')

  useEffect(() => {
    setOwner(readHistoryOwner())
  }, [])

  useEffect(() => {
    autoRetryCountRef.current = 0
    setIsAutoRetrying(false)
    if (autoRetryTimerRef.current !== null) {
      window.clearTimeout(autoRetryTimerRef.current)
      autoRetryTimerRef.current = null
    }
  }, [owner, source, gameId, playedAt])

  useEffect(() => {
    if (!owner) return
    let cancelled = false

    setIsLoading(true)
    setError(null)

    const query = new URLSearchParams({
      owner: owner.username,
      ownerKind: owner.kind,
      source,
      id: gameId,
    })
    // Only a guest is identified by this browser; an account is identified by its key.
    if (owner.kind === 'guest') query.set('clientId', getClientId())
    if (playedAt) query.set('playedAt', playedAt)

    fetch(`/api/history/game?${query.toString()}`, { cache: 'no-store' })
      .then(async (response) => {
        const payload = (await response.json().catch(() => ({}))) as {
          game?: PlayableGame
          ownerColor?: 'white' | 'black' | null
          error?: { message?: string }
        }
        if (cancelled) return
        if (!response.ok || !payload.game) {
          const failure = new Error(payload.error?.message ?? 'بازی بارگذاری نشد.')
          failure.name = 'HistoryGameRequestError'
          ;(failure as Error & { status?: number }).status = response.status
          throw failure
        }
        setGame(payload.game)
        setIsAutoRetrying(false)
        autoRetryCountRef.current = 0
        // The reader opens from the seat they sat at, the way the room opened. The
        // route answers the seat from the provider link, so a site username that
        // differs from the provider one cannot put the reader on the wrong side.
        setPerspective(payload.ownerColor ?? ownColorOf(payload.game, owner))
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        const status =
          cause && typeof cause === 'object' && 'status' in cause
            ? (cause as { status?: unknown }).status
            : null
        setError(cause instanceof Error ? cause.message : 'بازی بارگذاری نشد.')
        const transient =
          typeof status !== 'number' ||
          status === 408 ||
          status === 429 ||
          status >= 500
        if (transient && autoRetryCountRef.current < MAX_AUTO_RETRIES) {
          autoRetryCountRef.current += 1
          setIsAutoRetrying(true)
          autoRetryTimerRef.current = window.setTimeout(() => {
            autoRetryTimerRef.current = null
            setIsAutoRetrying(false)
            setRetryNonce((value) => value + 1)
          }, AUTO_RETRY_DELAY_MS)
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false)
      })

    return () => {
      cancelled = true
      if (autoRetryTimerRef.current !== null) {
        window.clearTimeout(autoRetryTimerRef.current)
        autoRetryTimerRef.current = null
      }
    }
  }, [owner, source, gameId, playedAt, retryNonce])

  const timeline = useMemo(
    () => (game ? buildTimeline(game.startFen, game.moves) : null),
    [game]
  )

  const endIndex = (timeline?.fens.length ?? 1) - 1
  const index = ply === null ? endIndex : Math.min(ply, endIndex)
  const fen = timeline?.fens[index] ?? null
  // Its own memo rather than read straight off the timeline: `moves` feeds a dependency
  // list below, and a fresh empty array on every render would make those dependants
  // rebuild on every render too.
  const moves = useMemo(() => timeline?.moves ?? [], [timeline])

  const lastMove = useMemo(() => {
    const move = moves[index - 1]
    return move ? { from: move.from, to: move.to, san: move.san } : null
  }, [moves, index])

  const goTo = useCallback(
    (next: number) => {
      const total = timeline?.fens.length ?? 1
      const target = Math.max(0, Math.min(total - 1, next))
      // Any hand on the walk cancels the recording: the reader has asked to be somewhere.
      setIsAutoPlaying(false)
      if (target !== index) playHistoryMoveSound(moves, target)
      setPly(target)
    },
    [timeline, index, moves]
  )

  const atEnd = index >= endIndex

  // Autoplay steps the walk the way the room's does, and stops when it runs out of
  // moves instead of sitting on the button pretending to run.
  useEffect(() => {
    if (!isAutoPlaying) return
    if (atEnd) {
      setIsAutoPlaying(false)
      return
    }
    const timer = window.setTimeout(() => {
      const target = Math.min(endIndex, index + 1)
      playHistoryMoveSound(moves, target)
      setPly(target)
      if (target >= endIndex) setIsAutoPlaying(false)
    }, AUTOPLAY_STEP_MS)
    return () => window.clearTimeout(timer)
  }, [isAutoPlaying, atEnd, endIndex, index, moves])

  /** Arrow keys walk the game, the way every board player expects them to. */
  useEffect(() => {
    if (!game) return
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        goTo(index + 1)
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        goTo(index - 1)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [goTo, index, game])

  // The board's end-of-game badges, read straight off the position shown. A mate
  // reads the same wherever the reader has walked to: the kings stand where they
  // stood, so the badges say what the position itself says.
  const kingUnderCheck = useMemo(() => (fen ? kingState(fen) : null), [fen])
  const checkSquare = kingUnderCheck?.checkmate ? null : (kingUnderCheck?.square ?? null)
  const checkmate =
    kingUnderCheck?.checkmate && kingUnderCheck.square
      ? { square: kingUnderCheck.square, color: kingUnderCheck.color }
      : null
  const winningKing = useMemo(() => (fen ? winningKingSquare(fen) : null), [fen])
  const drawKings = useMemo(
    () => (game?.header.result === '1/2-1/2' && fen ? bothKingSquares(fen) : null),
    [game, fen]
  )

  /** The pieces played so far, one per ply — for the captures and the list. */
  const playedSoFar = useMemo(() => moves.slice(0, index), [moves, index])

  const hasClock = useMemo(
    () => moves.some((move) => (move.whiteTimeMs ?? 0) > 0 || (move.blackTimeMs ?? 0) > 0),
    [moves]
  )

  // The clocks at the position shown, held still. A move of ours records both seats on
  // every row; a provider PGN comments only the mover's clock, and the replay has already
  // written zero for the seat that was not moving, so there the mover's colour advances
  // a clock. Assigning directly rather than with `||` keeps a clock that actually reached
  // zero on the flag instead of holding the previous second. A game whose source wrote no
  // times gets no clock at all, rather than a row of zeroes that reads as a flag fallen.
  const clockPair = useMemo(() => {
    if (source === 'site') {
      let whiteTimeMs: number | null = null
      let blackTimeMs: number | null = null
      playedSoFar.forEach((move) => {
        whiteTimeMs = move.whiteTimeMs
        blackTimeMs = move.blackTimeMs
      })
      return { whiteTimeMs, blackTimeMs }
    }

    const startClockMs = startingClockMs(game?.header.timeControl ?? null)
    let whiteTimeMs: number | null = startClockMs
    let blackTimeMs: number | null = startClockMs
    playedSoFar.forEach((move) => {
      if (move.piece.startsWith('w')) whiteTimeMs = move.whiteTimeMs
      else blackTimeMs = move.blackTimeMs
    })
    return { whiteTimeMs, blackTimeMs }
  }, [game, playedSoFar, source])

  // The room's own two appearance hooks, feeding the same pickers the settings tab
  // holds: the board here answers to whatever this browser plays with.
  const { skinId: boardSkinId, setSkinId: setBoardSkinId } = useBoardSkin()
  const activeBoard = findBoardSkin(boardSkinId)
  const { skinId: pieceSkinId, setSkinId: setPieceSkinId } = usePieceSkin()

  // The material each seat is holding over the other, for the strips' margin figure.
  const material = useMemo(
    () => (fen ? materialByColour(fen, playedSoFar) : { white: 0, black: 0 }),
    [fen, playedSoFar]
  )

  if (isLoading) {
    return <GameViewerLoading />
  }

  if (error || !game || !fen) {
    return (
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] bg-[#2F2C29] px-4 py-3 text-sm text-[#e6e3de] ring-1 ring-inset ring-[#3f3b38]"
        data-testid="game-viewer-error"
      >
        <p className="text-red-300">{error ?? 'بازی قابل نمایش نیست.'}</p>
        <div className="flex flex-wrap items-center gap-2">
          {isAutoRetrying ? (
            <span
              className="text-xs text-[#b9b5ae]"
              data-testid="game-viewer-auto-retry"
            >
              در حال تلاش دوباره…
            </span>
          ) : null}
          <Link
            href="/"
            className="rounded-[4px] bg-[#3a3633] px-3 py-1.5 text-sm font-semibold text-[#E8E2D4] transition hover:bg-[#4a4541]"
          >
            برگشت به بازی‌ها
          </Link>
        </div>
      </div>
    )
  }

  const ownColor = ownColorOf(game, owner)
  const opponentColor: PlayerColor = ownColor === 'white' ? 'black' : 'white'
  const whiteName = game.header.white ?? '؟'
  const blackName = game.header.black ?? '؟'
  const nameOf = (color: PlayerColor) => (color === 'white' ? whiteName : blackName)
  const ratingOf = (color: PlayerColor) =>
    (color === 'white' ? game.header.whiteElo : game.header.blackElo) ?? null
  // Only a game of ours names a site account. A lichess or chess.com name belongs to
  // that site, and pointing it at this site's profile would promise a page nobody has.
  const profileHrefOf = (color: PlayerColor) =>
    source === 'site' ? profileHrefForName(nameOf(color)) : null

  return (
    <div className="flex flex-1 flex-col gap-3" data-testid="game-viewer">
      {/* The room's own grid: the board in the first, wide column of a right-to-left
          page, the sidebar panel in the fixed 300px one beside it. */}
      {/* One definite height on the row itself is what makes the sidebar the
          board's own height — the room's arrangement: the list never pushes the
          panel past the board, it scrolls inside it. 16px of air plus the two
          58px strips sit around a board capped at (100dvh - 140px), which is a
          column of (100dvh - 8px) in all. */}
      <div className="grid flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] gap-x-4 gap-y-0 lg:h-[calc(100dvh-8px)] lg:flex-none lg:grid-cols-[minmax(0,1fr)_300px] lg:grid-rows-[auto] lg:gap-y-4">
        <div className="flex flex-col items-center bg-[#1e1e1e] pt-0.5 lg:order-first lg:self-start">
          {/* One width for the whole stack: the two strips and the board share the
              same edges, and height is what bounds it, exactly as in the room. */}
          <div
            className="relative mx-auto w-full"
            style={{ maxWidth: 'min(100%, calc(100dvh - 140px))' }}
          >
            <div className="overflow-hidden rounded-t-[4px]">
              <PlayerStrip
                color={opponentColor}
                name={nameOf(opponentColor)}
                playerId={nameOf(opponentColor)}
                rating={ratingOf(opponentColor)}
                deviation={null}
                isBot={false}
                fen={fen}
                moves={playedSoFar}
                lead={
                  opponentColor === 'white'
                    ? material.white - material.black
                    : material.black - material.white
                }
                remainingMs={
                  (opponentColor === 'white' ? clockPair.whiteTimeMs : clockPair.blackTimeMs) ?? 0
                }
                activeSince={null}
                running={false}
                result={seatResultOf(game.header.result, opponentColor)}
                testIdPrefix="opponent"
                profileHref={profileHrefOf(opponentColor)}
                showClock={
                  hasClock &&
                  (opponentColor === 'white' ? clockPair.whiteTimeMs : clockPair.blackTimeMs) !==
                    null
                }
              />
            </div>
            <ChessBoard
              fen={fen}
              lastMove={lastMove}
              perspective={perspective}
              selectedSquare={null}
              highlightedMoves={[]}
              onSquareClick={() => undefined}
              disabled
              checkSquare={checkSquare}
              checkmate={checkmate}
              winningKing={winningKing}
              drawKings={drawKings}
            />
            <div className="overflow-hidden rounded-b-[4px]">
              <PlayerStrip
                color={ownColor}
                name={nameOf(ownColor)}
                playerId={nameOf(ownColor)}
                rating={ratingOf(ownColor)}
                deviation={null}
                isBot={false}
                fen={fen}
                moves={playedSoFar}
                lead={
                  ownColor === 'white'
                    ? material.white - material.black
                    : material.black - material.white
                }
                remainingMs={
                  (ownColor === 'white' ? clockPair.whiteTimeMs : clockPair.blackTimeMs) ?? 0
                }
                activeSince={null}
                running={false}
                result={seatResultOf(game.header.result, ownColor)}
                testIdPrefix="own"
                profileHref={profileHrefOf(ownColor)}
                showClock={
                  hasClock &&
                  (ownColor === 'white' ? clockPair.whiteTimeMs : clockPair.blackTimeMs) !== null
                }
              />
            </div>
          </div>
        </div>

        {/* The sidebar, the room's own panel: one section of controls at the top,
            hairline under it, then the open tab filling what the panel has left —
            the same direct children the room's aside has, so on a tall column the
            list grows to the board's height instead of stopping short. */}
        <aside
          className="mx-auto flex w-full flex-col overflow-hidden bg-[#1E1E1E] pt-4 lg:order-last lg:min-h-0 lg:pt-0"
          style={{ maxWidth: 'min(100%, calc(100dvh - 140px))' }}
        >
          <section className="overflow-hidden">
            <div className="flex flex-col gap-6 border-b border-[#3f3b38] px-3 pb-4 pt-2">
              <div className="flex w-full items-center justify-center gap-2" dir="ltr">
                <NavButton
                  onClick={() => goTo(0)}
                  disabled={index === 0}
                  title="حرکت اول"
                  icon={<MoveNavIcon name="first" />}
                  testId="game-first"
                />
                <NavButton
                  onClick={() => goTo(index - 1)}
                  disabled={index === 0}
                  title="حرکت قبلی"
                  icon={<MoveNavIcon name="prev" />}
                  testId="game-prev"
                />
                <NavButton
                  onClick={() => setIsAutoPlaying((current) => !current)}
                  disabled={atEnd}
                  title={isAutoPlaying ? 'توقف پخش خودکار' : 'پخش خودکار تا آخر'}
                  icon={<MoveNavIcon name={isAutoPlaying ? 'pause' : 'play'} />}
                  active={isAutoPlaying}
                  testId="game-autoplay"
                />
                <NavButton
                  onClick={() => goTo(index + 1)}
                  disabled={atEnd}
                  title="حرکت بعدی"
                  icon={<MoveNavIcon name="next" />}
                  testId="game-next"
                />
                <NavButton
                  onClick={() => goTo(endIndex)}
                  disabled={atEnd}
                  title="حرکت آخر"
                  icon={<MoveNavIcon name="last" />}
                  testId="game-last"
                />
              </div>
              <div className="flex w-full items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSidebarTab((current) => (current === 'settings' ? 'history' : 'settings'))
                  }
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
                  <MoveHistoryIcon />
                </button>
                {/* The room's analyse key, written the way the room writes it: the
                    same picture, the same words beside it, and the same end of the
                    row. A game on this page is a record, not a seat — even a game of
                    ours reviews by the record the watch page reads, because the room's
                    token lives only in the browser that sat in the room, and a visit
                    from anywhere else would otherwise be told the game is not this
                    browser's to review. */}
                <a
                  href={`/analysis?game=${source}/${gameId}${
                    playedAt ? `&playedAt=${encodeURIComponent(playedAt)}` : ''
                  }`}
                  onClick={() => recordFeatureUsage('analysis.open')}
                  data-testid="analyze-game-btn"
                  className="mr-auto rounded-[4px] p-2 text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]"
                  title="تحلیل حرکت‌به‌حرکت بازی"
                  aria-label="تحلیل حرکت‌به‌حرکت بازی"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="h-5 w-5"
                  >
                    <path d="M3 3v18h18" />
                    <path d="m7 14 3.5-4 3 3L21 6" />
                  </svg>
                </a>
              </div>
            </div>
          </section>
          {sidebarTab === 'settings' ? (
            <div className="p-3" data-testid="game-settings-panel">
              <p className="text-base font-semibold text-[#ffffff]">تنظیمات بازی</p>
              <div className="mt-2">
                <BoardSkinPicker
                  selectedSkinId={boardSkinId}
                  onSelect={setBoardSkinId}
                  open={settingsFold === 'board'}
                  onToggle={() =>
                    setSettingsFold((prev) => (prev === 'board' ? null : 'board'))
                  }
                />
              </div>
              <div className="mt-2">
                <PieceSkinPicker
                  selectedSkinId={pieceSkinId}
                  onSelect={setPieceSkinId}
                  light={activeBoard.light}
                  dark={activeBoard.dark}
                  open={settingsFold === 'piece'}
                  onToggle={() =>
                    setSettingsFold((prev) => (prev === 'piece' ? null : 'piece'))
                  }
                />
              </div>
            </div>
          ) : (
            <MoveList
              moves={moves}
              surface="#1e1e1e"
              fill
              showClock={hasClock}
              activeIndex={index - 1}
              onSelectMove={(i) => goTo(i + 1)}
            />
          )}
        </aside>
      </div>
    </div>
  )
}
