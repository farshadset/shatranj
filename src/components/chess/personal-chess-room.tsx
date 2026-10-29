'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Chess, Square } from 'chess.js'
import { ChessBoard } from './chess-board'
import { MoveList } from './move-list'
import { MoveNavButton, MoveNavIcon, RematchIcon } from './move-nav'
import { MoveHistoryEntry, PieceCode, PlayerColor, RoomSnapshot } from '@/lib/chess/types'
import { bothKingSquares, kingState } from '@/lib/chess/check-square'
import { PageRail } from "@/components/home/page-rail";

const PERSONAL_ROOM_ID = 'PERSONAL'
type PromotionPiece = 'q' | 'r' | 'b' | 'n'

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

function formatSnapshot(chess: Chess, lastMove: RoomSnapshot['lastMove'], moves: MoveHistoryEntry[]): RoomSnapshot {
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
      white: { id: 'personal-white', name: 'White Player', color: 'white' },
      black: { id: 'personal-black', name: 'Black Player', color: 'black' },
    },
    spectatorCount: 0,
    timeControlMs: 0,
    incrementMs: 0,
    whiteTimeMs: 0,
    blackTimeMs: 0,
    activeSince: null,
    createdAt: now,
    updatedAt: now,
  }
}

export function PersonalChessRoom() {
  const [snapshot, setSnapshot] = useState<RoomSnapshot>(() => {
    const chess = new Chess()
    return formatSnapshot(chess, null, [])
  })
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
  // or walked back to.
  const displayedTurn = reviewBoardFen.split(' ')[1] === 'b' ? 'b' : 'w'
  const perspective: PlayerColor = displayedTurn === 'w' ? 'white' : 'black'
  const king = reviewMoveIndex === null ? kingState(snapshot.fen) : null
  const checkSquare = king?.square ?? null
  const checkmateSquare = king?.checkmate ? king.square : null
  // A draw is badged on both kings at once: neither side lost, and a mark on one of
  // them would say somebody did. Withheld while a past move is reviewed, for the same
  // reason the mate's is: the board is showing a position that had not been drawn yet.
  const drawnKings =
    snapshot.status === 'draw' && reviewMoveIndex === null ? bothKingSquares(snapshot.fen) : null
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
    const nextMoves = [
      ...snapshot.moves,
      {
        from: moveResult.from,
        to: moveResult.to,
        san: moveResult.san,
        piece: `${moveResult.color}${moveResult.piece}` as PieceCode,
        createdAt: Date.now(),
        whiteTimeMs: snapshot.whiteTimeMs,
        blackTimeMs: snapshot.blackTimeMs,
      },
    ]
    const nextSnapshot = formatSnapshot(
      chessState,
      { from: moveResult.from, to: moveResult.to, san: moveResult.san },
      nextMoves
    )
    setSnapshot(nextSnapshot)
    setError(null)
    clearSelection()
    setPendingPromotion(null)
  }

  const handleSquareClick = (square: Square) => {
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

  const resetGame = () => {
    const chess = new Chess()
    setSnapshot(formatSnapshot(chess, null, []))
    setError(null)
    clearSelection()
    setPendingPromotion(null)
  }

  return (
    <main className="flex min-h-screen flex-col bg-[#101831] text-[#f0f0f0] lg:flex-row lg:bg-[#302e2c]">
      <PageRail activeDestinationId="game" />
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-2 py-4 sm:px-4 sm:py-5 lg:min-w-0">
        {error ? <p className="rounded-[4px] bg-[#b91b1b]/40 px-4 py-3 text-sm text-red-100">{error}</p> : null}

        <section className="grid gap-x-5 gap-y-0 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-y-5">
          <div className="flex flex-col items-center gap-4">
            <ChessBoard
              fen={snapshot.fen}
              lastMove={snapshot.lastMove}
              perspective={perspective}
              mirrorPieces={snapshot.turn === 'black'}
              selectedSquare={selectedSquare}
              highlightedMoves={moveTargets}
              onSquareClick={handleSquareClick}
              checkSquare={checkSquare}
              checkmate={
                checkmateSquare ? { square: checkmateSquare, color: king?.color ?? 'w' } : null
              }
              drawKings={drawnKings}
            />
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
            <MoveList moves={snapshot.moves} fill />
          </aside>
        </section>
      </div>
    </main>
  )
}
