'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Chess } from 'chess.js'
import { ChessBoard } from '@/components/chess/chess-board'
import { MoveList } from '@/components/chess/move-list'
import type { MoveHistoryEntry, PieceCode, PlayerColor } from '@/lib/chess/types'
import type { PlayableGame } from '@/lib/history/game-loader'
import type { HistorySource } from '@/lib/history/types'

/**
 * A finished game, opened on the board.
 *
 * Driven by moves rather than by a PGN, so the same component plays a game of ours and a
 * game from chess.com without knowing which. The moves arrive already reduced to standard
 * notation and a starting position by the server; what happens here is the part the server
 * has no reason to do — walking through them and holding a board per ply.
 *
 * Read-only by design. This is a record of a game that is over, and a board that let you
 * move in it would be a second game pretending to be the first.
 */

const SOURCE_LABELS: Record<HistorySource, string> = {
  site: 'این سایت',
  lichess: 'lichess',
  chesscom: 'chess.com',
}

const RESULT_LABELS: Record<string, string> = {
  '1-0': 'برد سفید',
  '0-1': 'برد سیاه',
  '1/2-1/2': 'مساوی',
}

const GUEST_OWNER_STORAGE_KEY = 'chess-sync-guest-owner'
const PROFILE_USERNAME_STORAGE_KEY = 'chess-profile-name'

interface Owner {
  username: string
  kind: 'account' | 'guest'
}

/** The same owner the history list reads, so a game and its row agree on who is asking. */
function readOwner(): Owner | null {
  const storedName = localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim().toLowerCase() ?? ''
  if (/^[a-z0-9_]{3,24}$/.test(storedName)) {
    return { username: storedName, kind: 'account' }
  }
  const guest = localStorage.getItem(GUEST_OWNER_STORAGE_KEY)?.trim() ?? ''
  return /^guest-[a-z0-9]{8,32}$/.test(guest) ? { username: guest, kind: 'guest' } : null
}

/**
 * The position before each move, and the move that reached it.
 *
 * Built once from the move list rather than replayed per render: a hundred-ply game
 * replayed on every click is a hundred parses a click, and the reader clicks through a
 * game a ply at a time.
 *
 * A move that does not apply stops the walk there rather than throwing. The list came
 * from a provider or from our own table, and either could hold a game this build cannot
 * follow; showing the part that plays is better than showing an error page.
 */
function buildTimeline(
  startFen: string,
  moves: ReadonlyArray<{ san: string; whiteTimeMs?: number | null; blackTimeMs?: number | null }>
): {
  fens: string[]
  moves: MoveHistoryEntry[]
  plies: number
} {
  const fens: string[] = [startFen]
  const played: MoveHistoryEntry[] = []

  let chess: Chess
  try {
    chess = new Chess(startFen)
  } catch {
    // A starting position this build cannot read is the same failure as a move it cannot
    // play, and is reported the same way: the board shows the opening position and the
    // move list says how far the reading got.
    return { fens, moves: played, plies: 0 }
  }

  for (const source of moves) {
    // Read before the move, not after: `turn()` has already flipped by the time the move
    // has been made, and it is the side that played that the figurine has to be drawn in.
    const side = chess.turn() === 'w' ? 'w' : 'b'

    let applied
    try {
      applied = chess.move(source.san)
    } catch {
      break
    }
    if (!applied) break

    fens.push(chess.fen())

    // The move list draws a figurine beside each move, and the code it looks up is the
    // moving piece's *with its colour*. chess.js reports the piece without one, so the
    // side that played is what turns it into something the table has a picture for. A
    // promotion is the one case where the piece that moved is not the piece that arrived.
    played.push({
      from: applied.from,
      to: applied.to,
      san: applied.san,
      piece: `${side}${applied.promotion ? applied.promotion : applied.piece}` as PieceCode,
      createdAt: 0,
      whiteTimeMs: source.whiteTimeMs ?? 0,
      blackTimeMs: source.blackTimeMs ?? 0,
    })
  }

  return { fens, moves: played, plies: played.length }
}

interface GameViewerProps {
  source: HistorySource
  gameId: string
  /** The row's own date, which is how chess.com's month archive is found. */
  playedAt: string | null
}

export function GameViewer({ source, gameId, playedAt }: GameViewerProps) {
  const [owner, setOwner] = useState<Owner | null>(null)
  const [game, setGame] = useState<PlayableGame | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  /** Which ply is on the board. `null` means the last one, which is where it opens. */
  const [ply, setPly] = useState<number | null>(null)
  /**
   * Which way round the board is.
   *
   * The reader's choice and not the game's: a board that flipped every time the turn
   * changed would put a piece on the other side of the screen on every click, which is a
   * different thing from showing the game. It opens on White because that is the side
   * every game's opening is written from.
   */
  const [perspective, setPerspective] = useState<PlayerColor>('white')

  useEffect(() => {
    setOwner(readOwner())
  }, [])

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
    if (playedAt) query.set('playedAt', playedAt)

    fetch(`/api/history/game?${query.toString()}`, { cache: 'no-store' })
      .then(async (response) => {
        const payload = (await response.json().catch(() => ({}))) as {
          game?: PlayableGame
          error?: { message?: string }
        }
        if (cancelled) return
        if (!response.ok || !payload.game) {
          throw new Error(payload.error?.message ?? 'بازی بارگذاری نشد.')
        }
        setGame(payload.game)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setError(cause instanceof Error ? cause.message : 'بازی بارگذاری نشد.')
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [owner, source, gameId, playedAt])

  const timeline = useMemo(
    () => (game ? buildTimeline(game.startFen, game.moves) : null),
    [game]
  )

  const index = ply === null ? (timeline?.fens.length ?? 1) - 1 : ply
  const fen = timeline?.fens[Math.min(index, (timeline?.fens.length ?? 1) - 1)] ?? null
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
      setPly(Math.max(0, Math.min(total - 1, next)))
    },
    [timeline]
  )

  if (isLoading) {
    return (
      <p className="rounded-2xl border border-slate-700 bg-slate-900/70 px-4 py-10 text-center text-sm text-slate-400">
        در حال بارگذاری بازی...
      </p>
    )
  }

  if (error || !game || !fen) {
    return (
      <div className="space-y-3 rounded-2xl border border-slate-700 bg-slate-900/70 p-5" data-testid="game-viewer-error">
        <p className="text-sm text-rose-200">{error ?? 'بازی قابل نمایش نیست.'}</p>
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500"
        >
          بازگشت
        </Link>
      </div>
    )
  }

  const unplayed = game.moves.length - moves.length

  return (
    <div className="space-y-4" data-testid="game-viewer">
      <section className="rounded-2xl border border-slate-700 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-slate-300" dir={source === 'site' ? 'rtl' : 'ltr'}>
              {SOURCE_LABELS[source]}
            </span>
            <span className="text-sm font-bold text-slate-100">
              {game.header.white ?? '؟'} — {game.header.black ?? '؟'}
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-400">
            {game.header.result ? (
              <span className="rounded bg-slate-800 px-2 py-1 font-bold text-slate-200">
                {RESULT_LABELS[game.header.result] ?? game.header.result}
              </span>
            ) : null}
            {game.header.timeControl ? (
              <span className="rounded bg-slate-800 px-2 py-1" dir="ltr">
                {game.header.timeControl}
              </span>
            ) : null}
            {game.header.date ? <span dir="ltr">{game.header.date}</span> : null}
            {game.externalUrl ? (
              <a
                href={game.externalUrl}
                target="_blank"
                rel="noreferrer noopener"
                data-testid="game-viewer-external"
                className="rounded border border-slate-700 px-2 py-1 text-slate-300 transition hover:border-cyan-400/50 hover:text-cyan-200"
              >
                مشاهده در {SOURCE_LABELS[source]}
              </a>
            ) : null}
          </div>
        </div>
        {game.header.opening ? (
          <p className="mt-2 text-xs text-slate-400" dir="ltr">
            {game.header.eco ? `${game.header.eco} · ` : ''}
            {game.header.opening}
          </p>
        ) : null}
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-3">
          <ChessBoard
            fen={fen}
            lastMove={lastMove}
            perspective={perspective}
            selectedSquare={null}
            highlightedMoves={[]}
            onSquareClick={() => undefined}
            disabled
          />

          {/* The three controls, rather than a slider: a game is walked one move at a
              time and the two ends are what a reader reaches for. */}
          <div className="flex items-center justify-center gap-2" dir="ltr">
            <button
              type="button"
              onClick={() => setPerspective((current) => (current === 'white' ? 'black' : 'white'))}
              data-testid="game-flip"
              aria-label="برگرداندن صفحه"
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800"
            >
              {perspective === 'white' ? 'سیاه' : 'سفید'}
            </button>
            <button
              type="button"
              onClick={() => goTo(0)}
              disabled={index === 0}
              data-testid="game-first"
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
            >
              ⏮
            </button>
            <button
              type="button"
              onClick={() => goTo(index - 1)}
              disabled={index === 0}
              data-testid="game-prev"
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
            >
              ‹ قبلی
            </button>
            <span className="px-2 text-xs text-slate-400" dir="ltr" data-testid="game-ply">
              {index} / {timeline?.fens.length ? timeline.fens.length - 1 : 0}
            </span>
            <button
              type="button"
              onClick={() => goTo(index + 1)}
              disabled={index >= (timeline?.fens.length ?? 1) - 1}
              data-testid="game-next"
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
            >
              بعدی ›
            </button>
            <button
              type="button"
              onClick={() => goTo((timeline?.fens.length ?? 1) - 1)}
              disabled={index >= (timeline?.fens.length ?? 1) - 1}
              data-testid="game-last"
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
            >
              ⏭
            </button>
          </div>

          {unplayed > 0 ? (
            <p className="text-center text-[11px] text-amber-300">
              {unplayed} حرکت آخر این بازی در این نسخه قابل خواندن نبود.
            </p>
          ) : null}
        </div>

        <MoveList moves={moves} activeIndex={index - 1} onSelectMove={(i) => goTo(i + 1)} />
      </div>
    </div>
  )
}