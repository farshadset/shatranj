'use client'

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Chess, type Square } from 'chess.js'

import { ChessBoard, type BoardPromotionPiece } from '@/components/chess/chess-board'
import type {
  ClassroomControl,
  ClassroomDrawing,
  ClassroomRole,
  ClassroomState,
} from '@/lib/classroom/types'

const FILES = 'abcdefgh'
const MAX_ITEMS = 32

type DrawColor = ClassroomDrawing['arrows'][number]['color']

function colorOf(event: { shiftKey: boolean; altKey: boolean }): DrawColor {
  if (event.shiftKey) return 'green'
  if (event.altKey) return 'blue'
  return 'amber'
}

function toggleArrow(drawing: ClassroomDrawing, from: Square, to: Square, color: DrawColor): ClassroomDrawing {
  const existing = drawing.arrows.find(
    (arrow) => arrow.from === from && arrow.to === to && arrow.color === color,
  )
  if (existing) {
    return { ...drawing, arrows: drawing.arrows.filter((arrow) => arrow !== existing) }
  }
  const arrows = [...drawing.arrows.filter((arrow) => !(arrow.from === from && arrow.to === to)), {
    from,
    to,
    color,
  }].slice(-MAX_ITEMS)
  return { ...drawing, arrows }
}

function toggleHighlight(
  drawing: ClassroomDrawing,
  square: Square,
  color: DrawColor,
): ClassroomDrawing {
  const existing = drawing.highlights.find(
    (highlight) => highlight.square === square && highlight.color === color,
  )
  if (existing) {
    return {
      ...drawing,
      highlights: drawing.highlights.filter((highlight) => highlight !== existing),
    }
  }
  const highlights = [
    ...drawing.highlights.filter((highlight) => highlight.square !== square),
    { square, color },
  ].slice(-MAX_ITEMS)
  return { ...drawing, highlights }
}

interface ClassroomBoardProps {
  state: ClassroomState
  orientation: 'white' | 'black'
  role: ClassroomRole
  control: ClassroomControl
  canMoveThisTurn: boolean
  drawMode: boolean
  engineArrow?: { from: Square; to: Square } | null
  onMove: (from: string, to: string, promotion?: BoardPromotionPiece) => void
  onDrawingChange: (drawing: ClassroomDrawing) => void
}

export function ClassroomBoard({
  state,
  orientation,
  role,
  control,
  canMoveThisTurn,
  drawMode,
  engineArrow = null,
  onMove,
  onDrawingChange,
}: ClassroomBoardProps) {
  const boardRef = useRef<HTMLDivElement | null>(null)
  const pointerRef = useRef<{
    pointerId: number
    from: Square
    color: DrawColor
    moved: boolean
  } | null>(null)
  const [draftArrow, setDraftArrow] = useState<{ from: Square; to: Square; color: DrawColor } | null>(
    null,
  )
  const [selected, setSelected] = useState<Square | null>(null)
  const [pendingPromotion, setPendingPromotion] = useState<{
    from: Square
    to: Square
    color: 'white' | 'black'
  } | null>(null)

  const chess = useMemo(() => new Chess(state.fen), [state.fen])
  const perspective = orientation

  useEffect(() => {
    setSelected(null)
    setPendingPromotion(null)
  }, [state.fen])

  const canDraw = role === 'host' || control === 'full'
  const turn = chess.turn()

  const legalTargets = useMemo<Square[]>(() => {
    if (!selected || !canMoveThisTurn) return []
    return chess.moves({ square: selected, verbose: true }).map((move) => move.to)
  }, [chess, selected, canMoveThisTurn])

  const lastMove = useMemo(() => {
    if (state.ply <= 0) return null
    const move = state.moves[state.ply - 1]
    if (!move) return null
    return { from: move.from, to: move.to, san: move.san }
  }, [state.moves, state.ply])

  const handleSquareClick = (square: Square) => {
    if (!canMoveThisTurn) return
    if (selected) {
      const candidate = chess
        .moves({ square: selected, verbose: true })
        .find((move) => move.to === square)
      if (candidate) {
        if (candidate.promotion) {
          setPendingPromotion({
            from: selected,
            to: square,
            color: candidate.color === 'w' ? 'white' : 'black',
          })
          setSelected(null)
          return
        }
        onMove(selected, square)
        setSelected(null)
        return
      }
    }
    const piece = chess.get(square)
    setSelected(piece && piece.color === turn ? square : null)
  }

  const squareFromPoint = (clientX: number, clientY: number): Square | null => {
    const element = boardRef.current
    if (!element) return null
    const rect = element.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    let col = Math.floor(((clientX - rect.left) / rect.width) * 8)
    let row = Math.floor(((clientY - rect.top) / rect.height) * 8)
    if (col < 0 || col > 7 || row < 0 || row > 7) return null
    if (perspective === 'black') {
      col = 7 - col
      row = 7 - row
    }
    return `${FILES[col]}${8 - row}` as Square
  }

  const startPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drawingGesture =
      event.button === 2 || (event.button === 0 && (drawMode || event.ctrlKey))
    if (!canDraw || !drawingGesture) return
    const square = squareFromPoint(event.clientX, event.clientY)
    if (!square) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    pointerRef.current = {
      pointerId: event.pointerId,
      from: square,
      color: colorOf(event),
      moved: false,
    }
    setDraftArrow({ from: square, to: square, color: colorOf(event) })
  }

  const movePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pointer = pointerRef.current
    if (!pointer || pointer.pointerId !== event.pointerId) return
    event.preventDefault()
    event.stopPropagation()
    const square = squareFromPoint(event.clientX, event.clientY)
    if (!square) return
    if (square !== pointer.from) pointer.moved = true
    setDraftArrow({ from: pointer.from, to: square, color: pointer.color })
  }

  const endPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pointer = pointerRef.current
    if (!pointer || pointer.pointerId !== event.pointerId) return
    event.preventDefault()
    event.stopPropagation()
    const square = squareFromPoint(event.clientX, event.clientY)
    pointerRef.current = null
    setDraftArrow(null)
    if (!square) return
    if (pointer.moved && square !== pointer.from) {
      onDrawingChange(toggleArrow(state.drawing, pointer.from, square, pointer.color))
      return
    }
    onDrawingChange(toggleHighlight(state.drawing, pointer.from, pointer.color))
  }

  const cancelPointer = () => {
    pointerRef.current = null
    setDraftArrow(null)
  }

  const arrows = draftArrow
    ? [...state.drawing.arrows, draftArrow].slice(-MAX_ITEMS)
    : state.drawing.arrows

  return (
    <div
      ref={boardRef}
      className="relative w-full touch-none"
      onPointerDownCapture={startPointer}
      onPointerMoveCapture={movePointer}
      onPointerUpCapture={endPointer}
      onPointerCancelCapture={cancelPointer}
      onContextMenu={(event) => event.preventDefault()}
    >
      <ChessBoard
        fen={state.fen}
        lastMove={lastMove}
        perspective={perspective}
        selectedSquare={selected}
        highlightedMoves={legalTargets}
        onSquareClick={handleSquareClick}
        disabled={!canMoveThisTurn}
        greenArrow={engineArrow}
        coachArrows={arrows}
        coachHighlights={state.drawing.highlights}
        promotionPrompt={
          pendingPromotion
            ? {
                to: pendingPromotion.to,
                color: pendingPromotion.color,
                options: ['q', 'r', 'b', 'n'],
                onSelect: (piece) => {
                  onMove(pendingPromotion.from, pendingPromotion.to, piece)
                  setPendingPromotion(null)
                },
                onCancel: () => setPendingPromotion(null),
              }
            : null
        }
      />
    </div>
  )
}
