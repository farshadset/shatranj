'use client'

import {
  Fragment,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Chess, Square } from 'chess.js'

import { pieceImagesFor } from '@/lib/chess/piece-skins'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'
import { findBoardSkin, type BoardSkin } from '@/lib/chess/board-skins'
import type { MatedKing } from '@/lib/chess/check-square'
import { badgeCornerFor, type BadgeCorner } from '@/lib/chess/king-badge-corner'
import { MoveClassIcon } from '@/components/analysis/move-class-icon'
import type { MoveClass } from '@/lib/chess/anti-cheat/review'
import { useBoardSkin } from '@/lib/chess/board-skin-preference'
import type { ClassroomArrow, ClassroomHighlight } from '@/lib/classroom/types'
import { PlayerColor, RoomSnapshot } from '../../lib/chess/types'

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const

const COACH_ARROW_FILL: Record<ClassroomArrow['color'], string> = {
  amber: 'rgba(245,184,66,0.74)',
  green: 'rgba(139,198,63,0.72)',
  blue: 'rgba(59,130,246,0.70)',
}

const COACH_HIGHLIGHT_FILL: Record<ClassroomHighlight['color'], string> = {
  amber: 'rgba(245,184,66,0.34)',
  green: 'rgba(139,198,63,0.30)',
  blue: 'rgba(59,130,246,0.32)',
}

interface ChessBoardProps {
  /**
   * The colour scheme, by id.
   *
   * Read from the player's saved preference when it is left out, so every board on the
   * site follows the one choice and no caller has to know where that choice is made.
   * Passed by id rather than as a scheme object because the board is memoised: an object
   * rebuilt on every render would defeat the memo on every square.
   */
  skinId?: string
  /** Which piece set to draw, when it is not the one this browser chose. */
  pieceSkinId?: string
  fen: string
  lastMove: RoomSnapshot['lastMove']
  perspective: PlayerColor
  mirrorPieces?: boolean
  selectedSquare: Square | null
  highlightedMoves: Square[]
  onSquareClick: (square: Square) => void
  disabled?: boolean
  /** Squares of a rejected attempt, tinted red so the mistake is visible. */
  incorrectMove?: { from: Square; to: Square } | null
  /**
   * The square the checked king stands on, washed in the skin's check colour.
   *
   * The board is told which square rather than asked to work it out from the FEN,
   * because when the wash appears is not the board's decision: the room holds it
   * back for a moment so the move that gave the check is seen before the alarm.
   */
  checkSquare?: Square | null
  /**
   * The side to move's king when the game ended on this move, badged on its square.
   *
   * Separate from `checkSquare` rather than folded into it: a check is a warning
   * and mate is the end of the game, and the board is handed one or the other so
   * a caller cannot badge a king that is merely in check.
   */
  checkmate?: MatedKing | null
  /**
   * The other king's square, badged in the other colour once the game is won.
   *
   * Given as a square rather than worked out from the FEN, for the reason
   * `checkmate` is: the board is handed a position and told what to mark, and when
   * to mark it belongs to the room — a mate is shown on a delay, and a game won by
   * resignation is not a mate at all and is badged by nothing.
   */
  winningKing?: Square | null
  /**
   * The two kings at the end of a game lost on time, badged with a clock rather than
   * a crown.
   *
   * A flag fall happens off the board: the losing king is not mated and the winning
   * one has not delivered anything, so the crowns that mark a mate would say the wrong
   * thing. The clock still says which side ran out — red on that king, green on the
   * one that had time left — and that is why the caller names both by colour rather
   * than handing over a position to be read.
   */
  timeoutKings?: { loserKing: Square; winnerKing: Square } | null
  /**
   * Both kings' squares, badged in grey when the game was drawn.
   *
   * Two squares rather than one because a draw belongs to both sides: a single mark
   * would say somebody finished it. And a list rather than a status because whether
   * a position is a draw is the room's business — one by agreement has no position
   * that says so — and the board is handed what to mark, not when.
   */
  drawKings?: Square[] | null
  /**
   * The square the puzzle's last move ended on, badged with a tick once it is solved.
   *
   * Passed as a square rather than derived from the FEN because the mark is about the
   * move, not the position: the same final position can be reached by a line that never
   * solved the puzzle, and only the board that watched the solve may put a tick on it.
   */
  solvedSquare?: Square | null
  /**
   * The move a review is looking at, and the class the engine gave it, badged above the
   * piece it landed on.
   *
   * The badge is on the piece's own square rather than beside the board because the
   * question it answers — "how good was that one" — is about the piece the reader is
   * looking at, and a mark about a piece drawn away from it is a mark about something
   * else. Null on every board that is not showing a review, which is every other use of
   * this board.
   */
  moveClassBadge?: { square: Square; moveClass: MoveClass } | null
  /**
   * The engine's move for the reader's own side, drawn in green.
   *
   * Not "the best move" and not "the threat": the two engine arrows are coloured by
   * whose move each one is, so that a reader who is looking at their own game can read
   * the board without working out which side a mark belongs to. Green is always the move
   * the seat at the bottom of the board would make, red always the move the other seat
   * makes, and which of the two is the engine's first answer and which is the reply to it
   * changes with whose turn it happens to be.
   */
  greenArrow?: { from: Square; to: Square } | null
  /**
   * The engine's move for the other side, drawn in red, for the same reason.
   *
   * Where the two arrows meet — a capture answered by a recapture — the reader's own is
   * on top, because the question being asked is their own move.
   */
  redArrow?: { from: Square; to: Square } | null
  /**
   * Arrows a coach has drawn on the classroom board.
   *
   * Separate from the engine arrows because these are not derived from anything: they
   * are strokes the coach chose, and they stay on the position until it changes. The
   * colour is carried per arrow rather than as one board-wide setting so a line can be
   * annotated in three colours at once, the way the reference's Shift/Alt gestures do.
   */
  coachArrows?: ClassroomArrow[]
  /** Squares a coach has washed with a colour, under the arrows and over the pieces. */
  coachHighlights?: ClassroomHighlight[]
  /**
   * The move being drawn as a piece in flight, rather than one already standing.
   *
   * Given whole — from, to and the piece that made it — because the board is not a
   * room and keeps no moves of its own. Null on every board that is not animating a
   * move, which is every board whose reader does not benefit from watching one land:
   * a review, a spectator's pane. The object's identity is what starts a slide, so a
   * caller hands a single memoised value and the board replays nothing twice.
   */
  animatedMove?: { from: Square; to: Square; piece: PieceCode } | null
  /**
   * Squares the text beside the board has just named, washed in the colour the sentence
   * marks a square in.
   *
   * A separate state from the other three because it is not about the game: it is about
   * the sentence describing the game. The move being played and the squares being talked
   * about are usually the same squares, but they are not always — a sentence about where a
   * pawn will be, or about the square a piece just left, has to be able to mark somewhere
   * the position has not been played yet.
   */
  markedSquares?: Square[]
  /**
   * Squares that a queued pre-move covers: both ends of every move in the queue.
   *
   * Passed as one list rather than a queue of moves because the board has no use for
   * the moves themselves — it does not decide what is legal and it does not play
   * them. It needs to know which places on the board the player has already promised
   * to act on, and that is a set of squares.
   */
  premoveSquares?: Square[]
  /**
   * The destinations within `premoveSquares`, drawn as a ring or a dot rather than a
   * plain tint.
   *
   * Split out because a square is marked differently depending on what the mark means:
   * a piece that is about to move is tinted, and the place it is about to go gets the
   * same dot or ring that a legal destination gets, in red. One list cannot carry that
   * difference, because a square can appear in the queue twice with both roles — a
   * knight that has a pre-move to c3 and a later one away from c3 is both.
   */
  premoveTargetSquares?: Square[]
  /**
   * The pieces a spoken move could come from, each with the letter that picks it.
   *
   * A voice command names the piece and the destination but not always the origin
   * ("اسب e5" with two knights that can get there), and the board is the only place
   * the player can see which is which. The letter is drawn on the piece and the
   * square is washed so the question is answered where it was asked; the parser
   * reads the letter back, and a click on the square means the same thing.
   */
  voiceCandidates?: Array<{ square: Square; label: string }>
  /**
   * Called when a square is right-clicked, with the browser menu suppressed.
   *
   * There for one gesture: taking back a queued pre-move, which chess.com does on a
   * right click because a left click on the board already means "select this piece".
   * The browser's own menu is suppressed because the square is a button and a context
   * menu offering "copy" for a piece that is not text is noise in the middle of a
   * timed move.
   */
  onSquareContextMenu?: (square: Square) => void
  /**
   * A pawn waiting on its promotion piece, shown chess.com's way: a column of the four
   * pieces rising from the promotion square toward the player.
   *
   * Given to the board rather than drawn beside it, because the choice is made on the
   * square the pawn arrived on — a picker in a panel moved the question away from the
   * move, and put the pieces in a grid where the colour and size a player knows did not
   * match the board they were choosing for. Null on every board the question is not
   * being asked of.
   */
  promotionPrompt?: {
    /** The square the pawn arrived on. The column starts here. */
    to: Square
    color: PlayerColor
    options: BoardPromotionPiece[]
    onSelect: (piece: BoardPromotionPiece) => void
    /** A click anywhere off the column backs the choice out, chess.com's way too. */
    onCancel: () => void
  } | null
}

export type BoardPromotionPiece = 'q' | 'r' | 'b' | 'n'

type PieceCode = 'wp' | 'wn' | 'wb' | 'wr' | 'wq' | 'wk' | 'bp' | 'bn' | 'bb' | 'br' | 'bq' | 'bk'
export type { PieceCode }

/**
 * How a square the text beside the board has named is marked, and how a piece it named
 * is marked.
 *
 * A square is marked on the board: an orange wash and ring, because a square is a place
 * and a place is shown by changing the place. A piece is marked on the piece: the colour
 * fills the man and stops at his outline, because a piece is not a place, and painting
 * anything around him would be marking the square the sentence was not talking about.
 */
const NAMED_SQUARE_TINT = 'rgba(242, 120, 33, 0.36)'
const NAMED_SQUARE_RING = 'rgba(190, 75, 10, 0.95)'

/**
 * The colours a queued pre-move is painted in.
 *
 * Red, and the same job the skin's own last-move and check washes do: say something
 * about the board rather than about a piece. Split by square colour for the same
 * reason those are — a single translucent red turns to mud over the olive squares and
 * to candy over the cream ones, so each is tuned for the background it lands on.
 *
 * They cannot be told apart from the orange named-square marks by colour alone — both
 * are warm — which is deliberate: red here means "already decided", and a player reads
 * the difference off which square carries which mark long before they would from a
 * legend.
 */
const PREMOVE_TINT_ON_LIGHT = 'rgba(228, 42, 42, 0.36)'
const PREMOVE_TINT_ON_DARK = 'rgba(226, 58, 48, 0.44)'
const PREMOVE_RING = 'rgba(176, 26, 26, 0.55)'
const PREMOVE_DOT = 'rgba(176, 26, 26, 0.52)'

/**
 * The colour a spoken command's possible origins are painted in.
 *
 * Violet, because every other wash on this board already means something about the
 * game: green is available, red is promised, yellow is played, orange is being
 * talked about. This one is a question addressed to the player, and a colour no
 * other mark uses is what keeps it from reading as one of them. One wash for both
 * square colours: the letter, not the tint, is what has to stay legible.
 */
const VOICE_CANDIDATE_TINT = 'rgba(168, 85, 247, 0.42)'
const VOICE_CANDIDATE_RING = 'rgba(192, 132, 252, 0.95)'

/**
 * The mark a legal destination carries, split by the square it lands on.
 *
 * One green for both squares disappeared into the olive ones: measured against the
 * dark square it is a few points away from the background in every channel, so a
 * capture ring around a piece was there and effectively invisible. On the dark
 * squares the mark is therefore a pale tint, the same choice the skin makes for its
 * selected square, and slightly stronger than its light-square twin so the ring
 * keeps the same weight on both.
 */
const TARGET_RING_ON_LIGHT = 'rgba(20, 85, 30, 0.34)'
const TARGET_RING_ON_DARK = 'rgba(238, 238, 210, 0.55)'
const TARGET_DOT_ON_LIGHT = 'rgba(20, 85, 30, 0.31)'
const TARGET_DOT_ON_DARK = 'rgba(238, 238, 210, 0.5)'

/**
 * The piece paths for the chosen set.
 *
 * Built from the set name rather than written out twelve times, because that table is
 * what a piece-set picker has to stop being: a picker that cannot change what it is
 * choosing between is not a picker. Lower-cased because the board's own `PieceCode` is
 * lower case, while the files on disk are not — the one place that has to know both.
 */
function pieceImages(skinId: string): Record<PieceCode, string> {
  return pieceImagesFor(skinId) as Record<PieceCode, string>
}

/**
 * chess.com's board.
 *
 * The look is built from four things and nothing else:
 *
 *  - Two fixed square colours. `#eeeed2` and `#769656` are chess.com's own light
 *    and dark squares, so a game moved between the two sites looks like the same
 *    board. Everything else that changes a square's colour is an overlay tint on
 *    top of these two, which is what keeps the board from drifting.
 *  - Coordinates inside the squares, on every file and rank, printed in the
 *    colour of the *opposite* square. That inversion is what makes them legible
 *    without a box around them.
 *  - The last move is a translucent yellow wash rather than a recoloured square,
 *    so the piece stays readable while it is marked.
 *  - Legal destinations are shown as a dot on an empty square and as a ring around
 *    the piece on an occupied one, so "can I capture here" is legible without
 *    the dot hiding the piece underneath.
 */
function ChessBoardComponent({
  skinId: skinIdProp,
  fen,
  lastMove,
  perspective,
  mirrorPieces = false,
  selectedSquare,
  highlightedMoves,
  onSquareClick,
  disabled = false,
  incorrectMove = null,
  checkSquare = null,
  checkmate = null,
  winningKing = null,
  timeoutKings = null,
  drawKings = null,
  solvedSquare = null,
  moveClassBadge = null,
  greenArrow = null,
  redArrow = null,
  coachArrows = [],
  coachHighlights = [],
  animatedMove = null,
  markedSquares,
  premoveSquares,
  premoveTargetSquares,
  voiceCandidates = [],
  pieceSkinId: pieceSkinIdProp,
  onSquareContextMenu,
  promotionPrompt = null,
}: ChessBoardProps) {
  const orientedFiles = perspective === 'white' ? FILES : [...FILES].reverse()
  const orientedRanks = perspective === 'white' ? RANKS : [...RANKS].reverse()

  /* The slide that is running, keyed to the move that started it: while it runs the
     arriving piece is drawn by the slider and not by its square, or the piece would
     be in two places at once for the length of the slide. Keyed on the move rather
     than on the object, so a parent's unrelated re-render neither restarts a slide
     in progress nor holds one that has already been seen. */
  const animationKey = animatedMove
    ? `${animatedMove.from}${animatedMove.to}${animatedMove.piece}`
    : ''
  const [isAnimationRunning, setIsAnimationRunning] = useState(false)
  // A layout effect: arming in a passive effect would let the first paint draw the
  // arriving piece on its destination while the overlay copy is already standing on
  // the square it left — the piece flickers into two places before the flight starts.
  // Before paint, the suppression and the copy rise together.
  useLayoutEffect(() => {
    if (!animatedMove) return
    setIsAnimationRunning(true)
    const timer = setTimeout(() => setIsAnimationRunning(false), MOVE_ANIMATION_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animationKey])

  const { skinId: savedSkinId } = useBoardSkin()
  // The saved choice, unless this board was given one to show something other than the
  // player's own board: the analysis of somebody else's game, say.
  const skin = useMemo(
    () => findBoardSkin(skinIdProp ?? savedSkinId),
    [skinIdProp, savedSkinId]
  )

  // The piece set, on the same terms as the colours: the saved choice unless this board
  // was told which one to draw. Resolved into paths here rather than read at each square,
  // so switching sets repaints one table instead of re-deriving seventy-two strings.
  const { skinId: savedPieceSkinId } = usePieceSkin()
  const pieceSkinId = pieceSkinIdProp ?? savedPieceSkinId
  const PIECE_IMAGES = useMemo(() => pieceImages(pieceSkinId), [pieceSkinId])

  const highlightedSet = useMemo(() => new Set(highlightedMoves), [highlightedMoves])
  const markedSet = useMemo(() => new Set(markedSquares ?? []), [markedSquares])
  const premoveSet = useMemo(() => new Set(premoveSquares ?? []), [premoveSquares])
  const premoveTargetSet = useMemo(
    () => new Set(premoveTargetSquares ?? []),
    [premoveTargetSquares]
  )
  const voiceCandidateLabels = useMemo(() => {
    const labels = new Map<Square, string>()
    for (const candidate of voiceCandidates) labels.set(candidate.square, candidate.label)
    return labels
  }, [voiceCandidates])
  const pieceBySquare = useMemo(() => {
    const nextPieceMap = new Map<Square, PieceCode>()
    const board = new Chess(fen).board()
    board.forEach((rankSquares, rankIdx) => {
      rankSquares.forEach((piece, fileIdx) => {
        if (!piece) return
        const square = `${FILES[fileIdx]}${RANKS[rankIdx]}` as Square
        nextPieceMap.set(square, `${piece.color}${piece.type}` as PieceCode)
      })
    })
    return nextPieceMap
  }, [fen])

  /* Drag and drop is layered over the click contract instead of beside it: a drag
     starts by selecting the piece through the same `onSquareClick` a click uses and
     finishes by handing it the square under the pointer. Every board that already
     answers clicks — live room, offline game, puzzle, lesson — therefore answers
     dragging too, and promotion and pre-move logic are not duplicated here. */
  const boardRef = useRef<HTMLDivElement>(null)
  const ghostRef = useRef<HTMLSpanElement | null>(null)
  const suppressClickUntilRef = useRef(0)
  const dragRef = useRef<{
    pointerId: number
    square: Square
    piece: PieceCode
    startX: number
    startY: number
    size: number
    active: boolean
  } | null>(null)
  const [dragGhost, setDragGhost] = useState<{
    square: Square
    piece: PieceCode
    size: number
    x: number
    y: number
  } | null>(null)

  /* The window listeners below are installed once, so they read the current props
     through this ref: a drag lasts longer than the render it started in, and the
     destination square has to be judged against the selection as it is on drop. */
  const latestRef = useRef({ selectedSquare, onSquareClick, disabled, highlightedSet })
  latestRef.current = { selectedSquare, onSquareClick, disabled, highlightedSet }

  useEffect(() => {
    const placeGhost = (x: number, y: number) => {
      const drag = dragRef.current
      if (!drag || !ghostRef.current) return
      const half = drag.size / 2
      ghostRef.current.style.transform = `translate3d(${x - half}px, ${y - half}px, 0)`
    }

    const onPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      if (!drag.active) {
        const travelled = Math.hypot(
          event.clientX - drag.startX,
          event.clientY - drag.startY
        )
        if (travelled < DRAG_THRESHOLD_PX) return
        drag.active = true
        const half = drag.size / 2
        setDragGhost({
          square: drag.square,
          piece: drag.piece,
          size: drag.size,
          x: event.clientX - half,
          y: event.clientY - half,
        })
        if (latestRef.current.selectedSquare !== drag.square) {
          latestRef.current.onSquareClick(drag.square)
        }
      }
      // The piece under the pointer cannot be what a touch pans the page with.
      event.preventDefault()
      placeGhost(event.clientX, event.clientY)
    }

    const finishDrag = (event: PointerEvent, dropped: boolean) => {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      dragRef.current = null
      setDragGhost(null)
      if (!drag.active) return
      /* A browser still dispatches the click that follows the pointerup. Without
         this guard the drop would reach the board twice, the second time as a click
         on the destination after the move has already been played. */
      suppressClickUntilRef.current = Date.now() + DRAG_CLICK_SUPPRESS_MS
      if (!dropped) return
      // The selection not taking means the board refused the piece (wrong turn,
      // reviewing, an opponent's man): there is no move to complete.
      if (latestRef.current.selectedSquare !== drag.square) return
      const element = document.elementFromPoint(event.clientX, event.clientY)
      const target = element?.closest('[data-square]') as HTMLElement | null
      const targetSquare = target?.dataset.square as Square | undefined
      if (!targetSquare || targetSquare === drag.square) return
      latestRef.current.onSquareClick(targetSquare)
    }

    const onPointerUp = (event: PointerEvent) => finishDrag(event, true)
    const onPointerCancel = (event: PointerEvent) => finishDrag(event, false)
    // A pointerup released outside the window is not always delivered; losing the
    // window is the one signal that the drag cannot still be happening.
    const onBlur = () => {
      dragRef.current = null
      setDragGhost(null)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0 || dragRef.current) return
    const element = event.target as HTMLElement | null
    const target = element?.closest('[data-square]') as HTMLElement | null
    const square = target?.dataset.square as Square | undefined
    if (!square) return
    const piece = pieceBySquare.get(square)
    if (!piece) return
    // A square already offered as a destination belongs to the click that selected
    // it: grabbing there would turn an aimed capture into a drag.
    if (selectedSquare !== square && highlightedSet.has(square)) return
    const rect = boardRef.current?.getBoundingClientRect()
    if (!rect) return
    dragRef.current = {
      pointerId: event.pointerId,
      square,
      piece,
      startX: event.clientX,
      startY: event.clientY,
      size: rect.width / 8,
      active: false,
    }
  }

  // The click that trails a drag is the drag's own echo. Everything else is a click.
  const handleSquareClick = (square: Square) => {
    if (Date.now() < suppressClickUntilRef.current) return
    onSquareClick(square)
  }

  return (
    // The board is a CSS grid, and an RTL ancestor reverses its column order,
    // which cancels the file/rank flipping below and renders the board transposed
    // (files a..h over ranks 1..8). Pinning the board to LTR keeps the perspective
    // logic the single source of truth regardless of the page's text direction.
    <div
      dir="ltr"
      className="relative w-full"
      data-testid="chess-board"
      data-perspective={perspective}
    >
      {/* Over the squares and under the arrows: a wash marks a place, and an arrow
          drawn over it still has to be the thing the eye follows. */}
      {coachHighlights.length > 0 ? (
        <svg
          viewBox="0 0 8 8"
          preserveAspectRatio="none"
          aria-hidden="true"
          data-testid="chess-coach-highlights"
          className="pointer-events-none absolute inset-0 z-[3] h-full w-full"
        >
          {coachHighlights.map((highlight) => {
            const center = arrowPoint(highlight.square, orientedFiles, orientedRanks)
            return (
              <rect
                key={`${highlight.square}-${highlight.color}`}
                x={center.x - 0.5}
                y={center.y - 0.5}
                width={1}
                height={1}
                fill={COACH_HIGHLIGHT_FILL[highlight.color]}
              />
            )
          })}
        </svg>
      ) : null}
      {coachArrows.map((arrow, index) => (
        <EngineArrow
          key={`${arrow.from}-${arrow.to}-${arrow.color}-${index}`}
          from={arrow.from}
          to={arrow.to}
          files={orientedFiles}
          ranks={orientedRanks}
          testId={`chess-coach-arrow-${index}`}
          fill={COACH_ARROW_FILL[arrow.color]}
        />
      ))}
      {/* Under the squares rather than over them: an arrow is about a move, and a piece
          standing on the square the move should have reached is the piece the reader is
          being asked to look at. */}
      {redArrow ? (
        <EngineArrow
          from={redArrow.from}
          to={redArrow.to}
          files={orientedFiles}
          ranks={orientedRanks}
          testId="chess-red-arrow"
          fill="rgba(196,72,58,0.62)"
        />
      ) : null}
      {greenArrow ? (
        <EngineArrow
          from={greenArrow.from}
          to={greenArrow.to}
          files={orientedFiles}
          ranks={orientedRanks}
          testId="chess-green-arrow"
          fill="rgba(139,198,63,0.66)"
        />
      ) : null}
      {/* Over the pieces and the arrows: a piece in flight is the one thing on the
          board that is both a drawing of a piece and exactly where it is going, and
          an arrow the slide crosses belongs to somebody else's answer. */}
      {isAnimationRunning && animatedMove ? (
        <MovingPieceOverlay
          key={`${animationKey}-${fen}`}
          from={animatedMove.from}
          to={animatedMove.to}
          piece={animatedMove.piece}
          images={PIECE_IMAGES}
          files={orientedFiles}
          ranks={orientedRanks}
          mirrorPieces={mirrorPieces}
        />
      ) : null}
      <div
        ref={boardRef}
        className="grid grid-cols-8 overflow-hidden"
        onPointerDown={handlePointerDown}
      >
        {orientedRanks.map((rank, rowIndex) => (
          <FragmentRow
            key={`rank-${rank}`}
            skin={skin}
            PIECE_IMAGES={PIECE_IMAGES}
            fileOrder={orientedFiles}
            rank={rank}
            rowIndex={rowIndex}
            selectedSquare={selectedSquare}
            highlightedSet={highlightedSet}
            lastMove={lastMove}
            pieceBySquare={pieceBySquare}
            mirrorPieces={mirrorPieces}
            /* The square the slide is landing on holds its piece back out of the grid
               for the length of the flight, or the board would show the piece standing
               on its destination while a copy of it is still walking there. */
            suppressPieceSquare={
              dragGhost
                ? dragGhost.square
                : isAnimationRunning && animatedMove
                  ? animatedMove.to
                  : null
            }
            incorrectMove={incorrectMove}
            checkSquare={checkSquare}
            checkmate={checkmate}
            winningKing={winningKing}
            timeoutKings={timeoutKings}
            drawKings={drawKings}
            solvedSquare={solvedSquare}
            moveClassBadge={moveClassBadge}
            markedSet={markedSet}
            premoveSet={premoveSet}
            premoveTargetSet={premoveTargetSet}
            voiceCandidateLabels={voiceCandidateLabels}
            perspective={perspective}
            onSquareClick={handleSquareClick}
            onSquareContextMenu={onSquareContextMenu}
            disabled={disabled}
          />
        ))}
      </div>
      {dragGhost ? (
        <span
          ref={ghostRef}
          aria-hidden="true"
          data-testid="chess-drag-ghost"
          className="pointer-events-none fixed left-0 top-0 z-[60] will-change-transform"
          style={{
            width: dragGhost.size,
            height: dragGhost.size,
            transform: `translate3d(${dragGhost.x}px, ${dragGhost.y}px, 0)`,
          }}
        >
          <img
            src={PIECE_IMAGES[dragGhost.piece]}
            alt=""
            draggable={false}
            className={`h-full w-full ${mirrorPieces ? 'scale-x-[-1]' : ''}`}
          />
        </span>
      ) : null}
      {/* The four choices, as a column on the square the pawn arrived on.
          Anchored by the square's own oriented column and row, so a black-seated
          board anchors it on the square the reader can see rather than on the
          letters. The column always runs toward the near edge — the seat making
          the promotion is the seat the board is always shown from in live play —
          which is why a four-tall strip from a far edge can never fall off it. */}
      {promotionPrompt ? (
        <div
          data-testid="promotion-overlay"
          className="absolute inset-0 z-[6]"
          onPointerDown={promotionPrompt.onCancel}
        >
          <PromotionColumn prompt={promotionPrompt} files={orientedFiles} ranks={orientedRanks} pieceImages={PIECE_IMAGES} />
        </div>
      ) : null}
    </div>
  )
}

/**
 * The four ranks of pieces a promotion chooses between, drawn on the board itself.
 *
 * The order is chess.com's — queen, knight, rook, bishop — because the queen the
 * player wants nine games in ten is the piece nearest the square the pawn arrived
 * on, and every other order buries the common case one step deeper. Backed out of
 * by clicking the board anywhere the column is not, which is what the overlay's
 * own click handler is for.
 */
function PromotionColumn({
  prompt,
  files,
  ranks,
  pieceImages: PIECE_IMAGES,
}: {
  prompt: {
    to: Square
    color: PlayerColor
    options: BoardPromotionPiece[]
    onSelect: (piece: BoardPromotionPiece) => void
    onCancel: () => void
  }
  files: readonly string[]
  ranks: readonly string[]
  pieceImages: Record<PieceCode, string>
}) {
  const ORDER: BoardPromotionPiece[] = ['q', 'n', 'r', 'b']
  const choices = ORDER.filter((piece) => prompt.options.includes(piece))
  const col = files.indexOf(prompt.to[0])
  const row = ranks.indexOf(prompt.to[1])
  /* Four tile squares with the cancel strip riding under them. The strip is 30% of
     a square — tall enough to read as its own control, short enough that it does
     not eat the column — and the column's height and far end are read off both
     parts rather than fixed. */
  const SQUARE = 12.5
  const CANCEL_STRIP = SQUARE * 0.3
  const n = choices.length
  const downward = row <= 3

  return (
    <div
      className="absolute flex flex-col items-center justify-center"
      data-testid="promotion-column"
      style={{
        left: `${col * SQUARE}%`,
        top: `${downward ? row * SQUARE : (row - n + 1) * SQUARE - CANCEL_STRIP}%`,
        width: '12.5%',
        height: `${n * SQUARE + CANCEL_STRIP}%`,
      }}
    >
      {choices.map((piece) => (
        <button
          key={piece}
          type="button"
          data-testid={`promotion-option-${piece}`}
          onPointerDown={(event) => {
            event.stopPropagation()
            prompt.onSelect(piece)
          }}
          className="w-full items-center justify-center bg-white/90 transition hover:bg-[#aecdf9]"
          style={{
            height: `${(SQUARE / (n * SQUARE + CANCEL_STRIP)) * 100}%`,
            boxShadow: '0 0 8px rgba(0,0,0,0.35)',
          }}
        >
          <img
            src={PIECE_IMAGES[`${prompt.color === 'white' ? 'w' : 'b'}${piece}` as PieceCode]}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="mx-auto h-full w-full"
          />
        </button>
      ))}
      {/* The way out, on the column itself: a short strip under the bishop with the ✕ on
          it and soft bottom corners. Same tile geometry so the column stays one
          object, and its hover answers like the pieces' do rather than reading as
          a foreign control sitting under a rank of software. */}
      <button
        type="button"
        data-testid="promotion-cancel"
        title="لغو ارتقا"
        onPointerDown={(event) => {
          event.stopPropagation()
          prompt.onCancel()
        }}
        className="w-full items-center justify-center rounded-b-lg bg-white/90 transition hover:bg-red-200"
        style={{
          height: `${(CANCEL_STRIP / (n * SQUARE + CANCEL_STRIP)) * 100}%`,
          boxShadow: '0 0 8px rgba(0,0,0,0.35)',
        }}
      >
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="mx-auto h-[70%] w-[70%]"
          fill="none"
          stroke="#5f5b55"
          strokeWidth={2.5}
          strokeLinecap="round"
        >
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
  )
}

interface FragmentRowProps {
  /** The colour scheme in force, so the row does not hard-code a pair of squares. */
  skin: BoardSkin
  /**
   * The piece paths for the set in force.
   *
   * Passed rather than looked up here: the row is one of eight and each would otherwise
   * call the preference hook, so switching sets would wake eight subscriptions to answer
   * one click, and each row would have to agree with the others about which set that is.
   */
  PIECE_IMAGES: Record<PieceCode, string>
  fileOrder: readonly string[]
  rank: string
  rowIndex: number
  selectedSquare: Square | null
  highlightedSet: Set<Square>
  lastMove: RoomSnapshot['lastMove']
  pieceBySquare: Map<Square, PieceCode>
  mirrorPieces: boolean
  /**
   * The square whose piece is being drawn in flight and so stays out of the grid,
   * or null. Held for the flight's length only: the arriving piece must not stand
   * on its destination while a copy of it is walking there.
   */
  suppressPieceSquare?: Square | null
  incorrectMove: { from: Square; to: Square } | null
  /** The square the checked king stands on, or null. */
  checkSquare: Square | null
  checkmate: MatedKing | null
  winningKing: Square | null
  timeoutKings: { loserKing: Square; winnerKing: Square } | null
  drawKings: Square[] | null
  solvedSquare: Square | null
  /** The review's move and its class, or null when this board is not showing a review. */
  moveClassBadge: { square: Square; moveClass: MoveClass } | null
  /** The squares the describing text names, if the caller is describing. */
  markedSet: Set<Square>
  /** Every square any queued pre-move touches. */
  premoveSet: Set<Square>
  /** The subset of those that are destinations. */
  premoveTargetSet: Set<Square>
  /** The letter drawn over each piece a spoken move could come from. */
  voiceCandidateLabels: Map<Square, string>
  /**
   * The seat the board is shown from, so a pre-move destination can tell a capture
   * from a piece the player has put there themselves.
   */
  perspective: PlayerColor
  onSquareClick: (square: Square) => void
  onSquareContextMenu?: (square: Square) => void
  disabled: boolean
}

function FragmentRow({
  skin,
  PIECE_IMAGES,
  fileOrder,
  rank,
  rowIndex,
  selectedSquare,
  highlightedSet,
  lastMove,
  pieceBySquare,
  mirrorPieces,
  suppressPieceSquare = null,
  incorrectMove,
  checkSquare,
  checkmate,
  winningKing,
  timeoutKings,
  drawKings,
  solvedSquare,
  moveClassBadge,
  markedSet,
  premoveSet,
  premoveTargetSet,
  voiceCandidateLabels,
  perspective,
  onSquareClick,
  onSquareContextMenu,
  disabled = false,
}: FragmentRowProps) {
  return (
    <>
      {fileOrder.map((file, colIndex) => {
        const square = `${file}${rank}` as Square
        const isLight = (rowIndex + colIndex) % 2 === 0
        const isSelected = selectedSquare === square
        const isMoveTarget = highlightedSet.has(square)
        const isLastMove = lastMove ? lastMove.from === square || lastMove.to === square : false
        const isIncorrect = incorrectMove
          ? incorrectMove.from === square || incorrectMove.to === square
          : false
        const isChecked = checkSquare === square
        const isCheckmate = checkmate?.square === square
        const isWinner = winningKing === square
        const isDrawn = drawKings?.includes(square) ?? false
        const isTimeoutLoser = timeoutKings?.loserKing === square
        const isTimeoutWinner = timeoutKings?.winnerKing === square
        /* Which corner of this square the badge hangs off: its top right in the
           middle of the board, flipping only the axis that is against a rim. On the
           top rank it flips down to bottom-right, on the rightmost file it flips
           across to top-left, and on the corner where both rims meet it flips to
           bottom-left. A badge centred on the corner beyond the rim would be half
           outside the board — the board clips at its edges, so half a badge there
           is half a badge missing.

           The rim is the rendered edge, not a letter: with the board shown from
           black's seat the files and ranks run the other way, and "against the rim"
           is the thing that matters, not h or 8. */
        const againstTop = rowIndex === 0
        const againstRight = colIndex === fileOrder.length - 1
        const badgeCorner = badgeCornerFor(againstTop, againstRight)
        const isSolved = solvedSquare === square
        const isMarked = markedSet.has(square)
        const isPremove = premoveSet.has(square)
        const isPremoveTarget = premoveTargetSet.has(square)
        const voiceLabel = voiceCandidateLabels.get(square)
        const piece = pieceBySquare.get(square)
        // A destination with an enemy piece on it is a capture and gets the ring a
        // capture gets. A destination with the player's own piece on it is a pre-move
        // that has already been applied to the board being drawn — that piece is the
        // one they promised to put there — and ringing it would read as "take this",
        // which is the opposite of what they said.
        const isPremoveCapture =
          Boolean(piece) && (piece![0] === 'w') !== (perspective === 'white')
        // The coordinate is printed in the colour of the square it is not on, which
        // is the only contrast that works on both a cream and an olive square.
        const coordinateTone = isLight ? 'text-[#769656]' : 'text-[#eeeed2]'

        return (
          <button
            key={square}
            type="button"
            onClick={() => onSquareClick(square)}
            onContextMenu={
              onSquareContextMenu
                ? (event) => {
                    event.preventDefault()
                    onSquareContextMenu(square)
                  }
                : undefined
            }
            disabled={disabled}
            aria-label={square}
            data-square={square}
            data-testid={`chess-square-${square}`}
            // The three states a square can carry are exposed as data attributes
            // rather than only as classes: the highlights are painted by overlay
            // spans so they can sit under the piece, which leaves nothing on the
            // button for a test to read.
            data-hint={isMoveTarget ? 'true' : undefined}
            data-last-move={isLastMove ? 'true' : undefined}
            data-incorrect={isIncorrect ? 'true' : undefined}
            data-check={isChecked ? 'true' : undefined}
            data-checkmate={isCheckmate ? 'true' : undefined}
            data-marked={isMarked ? 'true' : undefined}
            data-premove={isPremove ? 'true' : undefined}
            data-premove-target={isPremoveTarget ? 'true' : undefined}
            data-voice-candidate={voiceLabel}
            data-selected={isSelected ? 'true' : undefined}
            style={{
              backgroundColor: isLight ? skin.light : skin.dark,
              /* A touch that starts on a piece is a drag, not a page scroll. Empty
                 squares keep letting the page pan, so the board is still reachable
                 on a phone held in one hand; pinch is not one of the pans they
                 allow, because a second thumb landing on the board during the first
                 move is what used to zoom the page. */
              touchAction: piece && !disabled ? 'none' : undefined,
            }}
            className={[
              'cc-square relative aspect-square w-full touch-pan-x touch-pan-y select-none',
              isLight ? 'bg-[#eeeed2]' : 'bg-[#769656]',
              disabled ? 'cursor-not-allowed' : 'cursor-pointer',
            ].join(' ')}
          >
            {/* Highlights sit under the piece and under the coordinates: a tinted
                square must not dim either of them. */}
            {isIncorrect ? (
              <span
                className="pointer-events-none absolute inset-0"
                style={{ backgroundColor: isLight ? skin.checkOnLight : skin.checkOnDark }}
              />
            ) : null}
            {isChecked ? (
              <span
                className="pointer-events-none absolute inset-0"
                style={{ backgroundColor: isLight ? skin.checkOnLight : skin.checkOnDark }}
              />
            ) : null}
            {/* The other end of the result, in the other colour: the mated king sits
                on a red wash because he is in check and stays there, and the winner
                gets the same treatment in green so a finished board reads as two
                halves of one result rather than one square of it. Painted under the
                piece and under the coordinates, like every wash here. */}
            {isWinner ? (
              <span
                className="pointer-events-none absolute inset-0"
                style={{ backgroundColor: isLight ? WIN_WASH_ON_LIGHT : WIN_WASH_ON_DARK }}
              />
            ) : null}
            {isSelected ? (
              <span
                className="pointer-events-none absolute inset-0"
                style={{ backgroundColor: isLight ? skin.selectedOnLight : skin.selectedOnDark }}
              />
            ) : null}
            {isLastMove ? (
              <span
                className="pointer-events-none absolute inset-0"
                style={{ backgroundColor: isLight ? skin.lastMoveOnLight : skin.lastMoveOnDark }}
              />
            ) : null}
            {isMoveTarget ? (
              piece ? (
                // A capture: a ring around the piece, so the piece stays readable.
                // The ring sits in the middle 84% of the square so that widening it
                // pushes both edges outward rather than eating into the piece, and
                // 8px is roughly the weight the hint dots are drawn at, so a
                // capturable piece reads as marked as strongly as a legal one.
                <span className="pointer-events-none absolute inset-0">
                  <span
                    className="absolute inset-[8%] rounded-full"
                    style={{
                      boxShadow: `inset 0 0 0 9px ${
                        isLight ? TARGET_RING_ON_LIGHT : TARGET_RING_ON_DARK
                      }`,
                    }}
                  />
                </span>
              ) : (
                // An empty destination: a dot, sized to chess.com's radius so it
                // never touches the square's edge.
                <span
                  className="pointer-events-none absolute left-1/2 top-1/2 h-[28%] w-[28%] -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={{
                    backgroundColor: isLight
                      ? TARGET_DOT_ON_LIGHT
                      : TARGET_DOT_ON_DARK,
                  }}
                />
              )
            ) : null}
            {/* A pre-move is the one highlight that is red: every other one on this
                board is green or skin-coloured and means "this is available", while
                this means "this has already been promised". The source is tinted and
                the destination gets the same ring or dot a legal destination gets, so
                the mark reads as the same kind of thing the player is looking at,
                in the one colour that says it has not happened yet. */}
            {isPremove ? (
              <span
                className="pointer-events-none absolute inset-0"
                data-square-mark="premove"
                style={{
                  backgroundColor: isLight ? PREMOVE_TINT_ON_LIGHT : PREMOVE_TINT_ON_DARK,
                }}
              />
            ) : null}
            {isPremoveTarget ? (
              isPremoveCapture ? (
                <span className="pointer-events-none absolute inset-0">
                  <span
                    className="absolute inset-[8%] rounded-full"
                    style={{ boxShadow: `inset 0 0 0 9px ${PREMOVE_RING}` }}
                  />
                </span>
              ) : (
                <span
                  className="pointer-events-none absolute left-1/2 top-1/2 h-[28%] w-[28%] -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={{ backgroundColor: PREMOVE_DOT }}
                />
              )
            ) : null}
            {/* A spoken command that could mean more than one piece: the question is
                drawn on the pieces it is asking about, and the letter is what the
                answer is said back as. */}
            {voiceLabel ? (
              <span
                className="pointer-events-none absolute inset-0"
                data-square-mark="voice-candidate"
                style={{
                  backgroundColor: VOICE_CANDIDATE_TINT,
                  boxShadow: `inset 0 0 0 4px ${VOICE_CANDIDATE_RING}`,
                }}
              />
            ) : null}
            {/* A named square is marked on the square. A named piece is not marked here
                at all: it is marked on itself, further down, so that the sentence's
                colour lands on the piece rather than on the board it stands on. */}
            {isMarked ? (
              <span
                className="pointer-events-none absolute inset-0"
                data-square-mark="named"
                style={{
                  backgroundColor: NAMED_SQUARE_TINT,
                  boxShadow: `inset 0 0 0 4px ${NAMED_SQUARE_RING}`,
                }}
              />
            ) : null}
            {/* Coordinates only run down the near edge of the board, the way
                chess.com prints them: the file along the bottom edge of the bottom
                rank's squares, the rank down the left of its own row. Printing all
                64 would bury the pieces. */}
            {colIndex === 0 ? (
              <span
                className={[
                  'pointer-events-none absolute font-mono text-[min(3.4vw,16px)] font-bold leading-none',
                  coordinateTone,
                  'left-[6%] top-[3%]',
                ].join(' ')}
              >
                {rank}
              </span>
            ) : null}
            {rowIndex === 7 ? (
              <span
                className={[
                  'pointer-events-none absolute font-mono text-[min(3.4vw,16px)] font-bold leading-none',
                  coordinateTone,
                  'bottom-[3%] right-[6%]',
                ].join(' ')}
              >
                {file}
              </span>
            ) : null}
            {piece && square !== suppressPieceSquare ? (
<span
                  /* Under the best-move arrow, which is drawn over everything below the
                     badges: the arrow has to cross a piece to say what it says. */
                  className="pointer-events-none absolute inset-0 z-[3]"
                  aria-hidden="true"
                  data-piece={piece}
                >
                  <img
                  src={PIECE_IMAGES[piece]}
                  alt=""
                  draggable={false}
                  className={[
                    'absolute inset-0 h-full w-full',
                    mirrorPieces ? 'scale-x-[-1]' : '',
                  ].join(' ')}
                />

              </span>
            ) : null}

            {/* Drawn last so it sits over the piece, which it has to: a crown
                tucked behind the king is the one thing nobody needs to be told
                twice. */}
            {voiceLabel ? (
              <span
                aria-hidden="true"
                data-testid="voice-candidate-badge"
                className="pointer-events-none absolute left-1/2 top-[2%] z-[6] flex h-[24%] max-h-6 min-h-4 w-[24%] max-w-6 min-w-4 -translate-x-1/2 items-center justify-center rounded-full bg-[#a855f7] text-[min(2.4vw,13px)] font-black leading-none text-white shadow-[0_1px_4px_rgba(0,0,0,0.6)]"
              >
                {voiceLabel.toUpperCase()}
              </span>
            ) : null}
            {isCheckmate ? <CheckmateBadge corner={badgeCorner} /> : null}

            {/* The other end of the same result, in the other colour. */}
            {isWinner ? <WinnerBadge corner={badgeCorner} /> : null}

            {/* A flag fall has no mate to crown: the clock is what decided it, so both
                kings wear a clock — red on the side whose time ran out, green on the
                side that still had time when it did. */}
            {!isCheckmate && !isWinner && (isTimeoutLoser || isTimeoutWinner) ? (
              <TimeoutBadge
                tone={isTimeoutLoser ? 'lost' : 'won'}
                corner={badgeCorner}
              />
            ) : null}

            {/* A draw is badged on both kings, in neither colour: neither side lost,
                and the mark has to say that rather than pick a winner. */}
            {isDrawn && !isCheckmate && !isWinner ? <DrawBadge corner={badgeCorner} /> : null}

            {/* On the piece rather than on the board, for the same reason the
                crown is: the thing being marked is the move that finished it,
                and that move is a piece. */}
            {isSolved ? <SolvedBadge corner={badgeCorner} /> : null}

            {/* The review's mark for the move being looked at, hung on the piece's shoulder: half
                over this square and half over the two beside it, on the one place on a
                board that is on nobody's piece. Placed where the board already hangs a
                king's badge, because that is where a mark on a piece is read from.

                The corner is not fixed, and is worked out by the same `badgeCornerFor` a
                king's badge uses: a badge centred on the top-right corner is half outside
                the board when the piece stands against the top or right rim, and the
                board clips at its edges, so half a badge there is half a badge missing.
                It flips only the axis against that rim instead, which is why the mark on
                a5 and the mark on e4 sit in different corners.

                No animation, unlike the crowns: the crowns announce a result that has
                just happened, and this one describes a move the reader has already
                chosen. */}
            {moveClassBadge?.square === square ? (
              <span
                aria-hidden="true"
                data-testid="chess-move-class-badge"
                data-move-class={moveClassBadge.moveClass}
                data-badge-corner={badgeCorner}
                className={[
                  /* Both dimensions are percentages of the square rather than a width
                     plus `aspect-square`: Safari resolves a percentage height on the
                     svg against a parent whose height is still coming from
                     `aspect-ratio`, falls back to the svg's own 256px height, and
                     draws the badge stretched. A definite height here removes the
                     circular dependency. */
                  'pointer-events-none absolute z-10 h-[44%] w-[44%]',
                  /* The icon is handed a size in pixels, which is the wrong unit here:
                     the square it sits on is a fraction of a board that is itself sized
                     by the window. Without this the SVG's own width and height win and
                     the badge is drawn at its pixel size over four squares. */
                  '[&_svg]:h-full [&_svg]:w-full',
                  badgeCorner === 'tr' || badgeCorner === 'br' ? 'right-0' : 'left-0',
                  badgeCorner === 'tr' || badgeCorner === 'tl' ? 'top-0' : 'bottom-0',
                  /* Half a badge out of the square, in the direction of the edge it is
                     pinned to: `right-0` already puts its right edge on the square's, so
                     it has to step right to land its middle on the corner. The two
                     translate pairs go with the two pinned edges — a badge on the right or
                     the top steps out to the right or up, and pairing them the other way
                     round walks the badge into the middle of the square instead of onto
                     its corner, which is where a mark about a piece has no business
                     being. */
                  badgeCorner === 'br' || badgeCorner === 'bl' ? 'translate-y-1/2' : '-translate-y-1/2',
                  badgeCorner === 'tr' || badgeCorner === 'br' ? 'translate-x-1/2' : '-translate-x-1/2',
                ].join(' ')}
              >
                <MoveClassIcon moveClass={moveClassBadge.moveClass} size={256} />
              </span>
            ) : null}
          </button>
        )
      })}
    </>
  )
}

/**
 * The move the engine would have played, as the arrow a review draws it.
 *
 * Drawn over the whole board in an eight-by-eight viewBox rather than inside one square,
 * because an arrow between two squares is not a thing a square can draw: the piece it
 * starts on is in one corner and the piece it should have reached is in another, and
 * the line between them has to cross whatever is in between. The board is square and the
 * viewBox is square, so the scale is the same in both directions and the arrow is not
 * sheared whichever way the board is turned.
 *
 * The head is a separate triangle rather than a stroke end: an arrow whose head is drawn
 * as two lines is thin where it needs to read, and the head is the part that says where
 * the move was going.
 */
function EngineArrow({
  from,
  to,
  files,
  ranks,
  testId,
  fill,
}: {
  from: Square
  to: Square
  files: readonly string[]
  ranks: readonly string[]
  testId: string
  fill: string
}) {
  const start = arrowPoint(from, files, ranks)
  const end = arrowPoint(to, files, ranks)
  // Nothing to point at when both ends land on the same square, which a corrupt review
  // could say and a board cannot draw.
  if (start.x === end.x && start.y === end.y) return null

  const dx = end.x - start.x
  const dy = end.y - start.y
  /* The head is a triangle a square wide and half a square long, sitting on the square
     the move should have reached, and the shaft stops where the head begins rather than
     running under it. Both are in squares: this is a board, and a head that is a fixed
     number of pixels is a head that is too small on a phone. */
  const HEAD = 0.5
  const HALF_WIDTH = 0.32
  const shaftHalf = 0.095
  const isKnightMove =
    (Math.abs(dx) === 1 && Math.abs(dy) === 2) ||
    (Math.abs(dx) === 2 && Math.abs(dy) === 1)

  let outline: { x: number; y: number }[]
  if (isKnightMove) {
    // A knight does not travel in a straight line. Bending the arrow along the two
    // legs of its L keeps it from reading as a diagonal slide to the destination.
    const bend =
      Math.abs(dx) === 2
        ? { x: end.x, y: start.y }
        : { x: start.x, y: end.y }
    const firstX = bend.x - start.x
    const firstY = bend.y - start.y
    const firstLength = Math.sqrt(firstX * firstX + firstY * firstY) || 1
    const firstUx = firstX / firstLength
    const firstUy = firstY / firstLength
    const lastX = end.x - bend.x
    const lastY = end.y - bend.y
    const lastLength = Math.sqrt(lastX * lastX + lastY * lastY) || 1
    const lastUx = lastX / lastLength
    const lastUy = lastY / lastLength
    const firstNx = -firstUy
    const firstNy = firstUx
    const lastNx = -lastUy
    const lastNy = lastUx
    const headBase = {
      x: end.x - lastUx * HEAD,
      y: end.y - lastUy * HEAD,
    }
    outline = [
      { x: start.x + firstNx * shaftHalf, y: start.y + firstNy * shaftHalf },
      {
        x: bend.x + (firstNx + lastNx) * shaftHalf,
        y: bend.y + (firstNy + lastNy) * shaftHalf,
      },
      { x: headBase.x + lastNx * shaftHalf, y: headBase.y + lastNy * shaftHalf },
      { x: headBase.x + lastNx * HALF_WIDTH, y: headBase.y + lastNy * HALF_WIDTH },
      { x: end.x, y: end.y },
      { x: headBase.x - lastNx * HALF_WIDTH, y: headBase.y - lastNy * HALF_WIDTH },
      { x: headBase.x - lastNx * shaftHalf, y: headBase.y - lastNy * shaftHalf },
      {
        x: bend.x - (firstNx + lastNx) * shaftHalf,
        y: bend.y - (firstNy + lastNy) * shaftHalf,
      },
      { x: start.x - firstNx * shaftHalf, y: start.y - firstNy * shaftHalf },
    ]
  } else {
    const length = Math.sqrt(dx * dx + dy * dy) || 1
    const ux = dx / length
    const uy = dy / length
    /* One outline rather than a line under a triangle. Drawn as two shapes, the shaft and
       the head meet at a seam that shows as a line across the arrow where the two alphas
       overlap, and a head sitting on top of a shaft is two objects pretending to be one.
       Walking the outline once — tail, along one side, out to the head's width, to the
       point, back out, and home along the other side — gives one flat shape with no seam
       anywhere, which is what an arrow is. */
    const along = (distance: number, across: number) => ({
      x: end.x - ux * distance + -uy * across,
      y: end.y - uy * distance + ux * across,
    })
    outline = [
      { ...start, x: start.x - uy * shaftHalf, y: start.y + ux * shaftHalf },
      along(HEAD, shaftHalf),
      along(HEAD, HALF_WIDTH),
      { x: end.x, y: end.y },
      along(HEAD, -HALF_WIDTH),
      along(HEAD, -shaftHalf),
      { x: start.x + uy * shaftHalf, y: start.y - ux * shaftHalf },
    ]
  }
  const d =
    outline.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ') +
    ' Z'

  return (
    <svg
      viewBox="0 0 8 8"
      preserveAspectRatio="none"
      aria-hidden="true"
      data-testid={testId}
      className={[
        /* Over the squares, which are opaque and would hide it entirely, and over the
           pieces too: an arrow that vanishes under a pawn is an arrow the reader has to
           guess at, and the one thing this mark has to say is where a piece should have
           gone. It is still under the badges on the pieces' own squares — a disc the size
           of a pawn's shoulder is the one thing on the board a stripe across the middle
           of it would ruin. Where the answer and its reply cross, the answer is drawn
           last and on top: it is the move being proposed, and the reply is what would
           happen to it. */
        'pointer-events-none absolute inset-0 z-[4] h-full w-full',
      ].join(' ')}
    >
      <path d={d} fill={fill} />
    </svg>
  )
}

/**
 * The middle of a square, in the board's own eight-by-eight drawing units.
 *
 * Read off the oriented order rather than off the letters, so the arrow points at the
 * square the reader can see when the board is turned round: the same rule the squares
 * themselves are laid out by.
 */
function arrowPoint(
  square: Square,
  files: readonly string[],
  ranks: readonly string[]
): { x: number; y: number } {
  const file = square[0]
  const rank = square[1]
  const col = files.indexOf(file)
  const row = ranks.indexOf(rank)
  return { x: col + 0.5, y: row + 0.5 }
}

/** How long a piece stays in flight, in milliseconds. The room's reply timer waits
 *  520ms and autoplay walks every 650ms, so a slide shorter than both is one that
 *  never overlaps the next one waiting. */
const MOVE_ANIMATION_MS = 260

/**
 * How far a pointer must travel before a press on a piece becomes a drag.
 *
 * Large enough that the hand tremor of a click does not turn it into a grab — which
 * would swallow the click the square is waiting for — and small enough that a drag
 * feels like it started under the piece rather than after it.
 */
const DRAG_THRESHOLD_PX = 6

/** How long the click that trails a drag is ignored, in milliseconds. */
const DRAG_CLICK_SUPPRESS_MS = 400

/**
 * A copy of the piece that made the move, walking its own flight.
 *
 * Painted over the board that already shows the position the move ended in: the piece
 * at the destination square is held out of the grid while this runs, everything else
 * stands where the move finally put it, and the landing clears both — the board never
 * shows a position the move did not end in, only the arriving piece twice.
 *
 * The movement is a two-frame flip, not a keyframe run: the copy mounts at the square
 * it left, one paint later it is told where it ends, and the CSS transition carries
 * it. Held under `motion-reduce`, where the flight is dropped entirely and the piece
 * its square had hidden holds its place — the reduced reader gets a board that only
 * ever changes state, never moves.
 */
function MovingPieceOverlay({
  from,
  to,
  piece,
  images,
  files,
  ranks,
  mirrorPieces,
}: {
  from: Square
  to: Square
  piece: PieceCode
  images: Record<PieceCode, string>
  files: readonly string[]
  ranks: readonly string[]
  mirrorPieces: boolean
}) {
  const [isUnderway, setIsUnderway] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setIsUnderway(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  const start = arrowPoint(from, files, ranks)
  const end = arrowPoint(to, files, ranks)
  /* A square's slide, in its own drawing units: the copy is one square tall and wide,
     so translate percentages are square units and its centre travels between the two
     square centres `arrowPoint` reads — remembering that its own left edge starts one
     half-square behind its centre. */
  const x = (isUnderway ? end.x : start.x) - 0.5
  const y = (isUnderway ? end.y : start.y) - 0.5

  return (
    // A span, not the img itself: the piece's mirrors live on the img, and a turn and
    // a translation are both `transform` — an outer runner keeps the two apart.
    <span
      aria-hidden="true"
      data-testid="chess-move-animation"
      className="pointer-events-none absolute inset-0 z-[5] motion-reduce:hidden"
    >
      <span
        className="absolute left-0 top-0 will-change-transform"
        style={{
          width: '12.5%',
          height: '12.5%',
          transform: `translate(${x * 100}%, ${y * 100}%)`,
          transition: isUnderway
            ? `transform ${MOVE_ANIMATION_MS}ms cubic-bezier(0.25, 0.75, 0.35, 1)`
            : 'none',
        }}
      >
        <img
          src={images[piece]}
          alt=""
          draggable={false}
          className={`absolute h-full w-full ${mirrorPieces ? 'scale-x-[-1]' : ''}`}
        />
      </span>
    </span>
  )
}

/** The corner pinning and the half-step onto it, shared by every badge on this board. */
const badgeCornerClasses = (corner: BadgeCorner): string[] => [
  /* The corner decides which edge the badge is pinned to and which way it steps
     off it: with `right-0` its right edge is already the square's right edge, so
     the middle is half a badge inside and has to be pushed out to land on the
     corner. Pinned bottom the other way round — `bottom-0` leaves the middle
     half a badge below, so it moves up. Either way the badge's centre ends on
     the point where four squares meet, which is the one place on a board that is
     on nobody's piece. */
  corner === 'tr' || corner === 'br' ? 'right-0' : 'left-0',
  corner === 'tr' || corner === 'tl' ? 'top-0' : 'bottom-0',
  corner === 'br' || corner === 'bl' ? 'translate-y-1/2 motion-reduce:translate-y-0' : '-translate-y-1/2',
  corner === 'tr' || corner === 'br' ? 'translate-x-1/2 motion-reduce:translate-x-0' : '-translate-x-1/2 motion-reduce:translate-x-0',
]

/** The tick on the square the puzzle's last move ended on.
 *
 *  A brighter green than the site's own and a little smaller than the crown's badge,
 *  because it is an aside rather than the end of a game: it should say the puzzle was
 *  solved without covering the piece that solved it — and it lands on the same point
 *  where four squares meet that every other badge on the board does, so the two never
 *  argue with each other on one square and never hang differently by which rim the
 *  solved square touches. Sized off the square so it reads the same on a 320px board
 *  as on a 90px one. */
function SolvedBadge({ corner }: { corner: BadgeCorner }) {
  return (
    <span
      aria-hidden="true"
      data-testid="chess-solved-badge"
      className={[
        'pointer-events-none absolute z-10 h-[30%] w-[30%] rounded-full',
        ...badgeCornerClasses(corner),
      ].join(' ')}
      style={{
        /* Soft and tight, close under the rim: this is an aside, not an end — a
           gentle contact shadow, smaller than the crown's two-layer throw. */
        boxShadow: '0 1px 3px rgba(0,0,0,0.55)',
      }}
    >
      {/* Three nested pieces on purpose, as the crown's badge does: the outer span
          holds the position and the shadow, the middle one does the tick's arrival —
          because `solvedTick` animates `transform`, and an animation and a translate
          utility are the same property, so on one element the animation would win
          and carry the badge back into the corner it was pinned to. The rounding
          rides with the disc: the outer span only pins a square, the disc inside is
          what can be seen. */}
      <span className="flex h-full w-full animate-solved-tick items-center justify-center rounded-full bg-[#80B74B] motion-reduce:animate-none">
        <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" className="h-[62%] w-[62%]" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </span>
    </span>
  )
}

/**
 * The badge on a king's square at the end of a game.
 *
 * The same disc, icon, shadow, arrival and placement for both sides of the
 * result — they are two halves of one statement, and a second piece of furniture
 * beside the first would say they were two different things. What differs is the
 * colour: red on the king that lost, green on the one that won, which is what
 * lets a finished board be read without a result banner over it. The icon is a
 * crown for a mate and a clock for a flag fall, because a clock, not a crown,
 * is what decided the latter.
 */
/** The wash on a won king, matched to the check wash's strength so the two read as one family. */
const WIN_WASH_ON_LIGHT = 'rgba(74,124,42,0.5)'
const WIN_WASH_ON_DARK = 'rgba(74,124,42,0.42)'

/** The three finishes, as domes rather than flat discs. */
const BADGE_RED = 'radial-gradient(circle at 68% 24%, #f4534f 0%, #e02827 55%, #b31f1e 100%)'
const BADGE_GREEN = 'radial-gradient(circle at 68% 24%, #a6cf6e 0%, #82b94f 55%, #6a9a3c 100%)'
/** Grey, and flat enough to say "nothing happened here": neither side's colour. */
const BADGE_GREY = 'radial-gradient(circle at 68% 24%, #6f6d6a 0%, #555351 55%, #3d3b39 100%)'

function KingBadge({
  tone,
  corner,
  icon = 'crown',
}: {
  tone: 'lost' | 'won' | 'drawn'
  /** Which corner of the square the badge is centred on. */
  corner: BadgeCorner
  /**
   * What sits on the disc. A crown for a game decided on the board, a clock for one
   * decided by it running out: the same badge, saying which clock rather than which
   * mate.
   */
  icon?: 'crown' | 'clock'
}) {
  const testId =
    icon === 'clock'
      ? tone === 'lost'
        ? 'chess-timeout-badge'
        : 'chess-timeout-winner-badge'
      : tone === 'lost'
        ? 'chess-checkmate-badge'
        : tone === 'won'
          ? 'chess-winner-badge'
          : 'chess-draw-badge'
  return (
    <span
      aria-hidden="true"
      data-testid={testId}
      /* Three nested pieces on purpose. The outer one holds the position and the
         shadow, the middle one does the pop, and the svg does the turn — because
         an animation of `transform` and a translate utility are the same property,
         and the animation wins: the pop overwrote the offset and the badge sat in
         the corner exactly where it started. Positioned on one element, animated on
         another, they stop fighting.

         `z-10` because the badge sits on the corner four squares share, so half of
         it is over its neighbours — and those neighbours are later siblings in the
         board's own grid, painted after it. The square is positioned with
         `z-index: auto`, so it opens no stacking context of its own and this number
         is measured against the whole board: the mark is over every square, not
         just the one it belongs to. */
      className={[
        'pointer-events-none absolute z-10 h-[44%] w-[44%] rounded-full',
        ...badgeCornerClasses(corner),
      ].join(' ')}
      style={{
        /* A dome rather than a disc: the light on it comes from the top right, and
           the shadow it throws goes down and to the left. The middle value is the
           badge's own colour, so anything that samples it gets the red or the green
           it expects. */
        background: tone === 'lost' ? BADGE_RED : tone === 'won' ? BADGE_GREEN : BADGE_GREY,
        /* Hard rather than soft, and close under the rim: a wide soft blur reads as
           a glow around a sticker, while a tight one with a defined edge reads as
           an object raised off the board. Two layers — a small hard one for the
           contact, a wider one for the weight. */
        boxShadow: '-2px 3px 2px rgba(0,0,0,0.55), -5px 7px 9px rgba(0,0,0,0.35)',
      }}
    >
      <span className="flex h-full w-full animate-badge-pop items-center justify-center rounded-full motion-reduce:animate-none">
      {/*
        A draw is a fraction, not a crown: half a point is the whole of what
        happened, and half of nothing would have said the game ended rather than
        what it was worth. LTR because "1/2" is a fraction and reads wrong in a
        right-to-left run.
      */}
      {tone === 'drawn' ? (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          /* An svg rather than a styled span because a badge is sized as a
             fraction of its square — 18px on a phone and 90px on a desktop — and
             a font size cannot be a fraction of its box, while a viewBox can. */
          className="w-[64%]"
        >
          <text
            x="12"
            y="12"
            fill="#FFFFFF"
            fontSize="9.5"
            fontWeight="700"
            textAnchor="middle"
            dominantBaseline="central"
            style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
          >
            1/2
          </text>
        </svg>
      ) : icon === 'clock' ? (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="w-[58%]"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ filter: 'drop-shadow(-1px 1px 1px rgba(60,24,10,0.55))' }}
        >
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.2V12l3.4 2" />
        </svg>
      ) : (
      <svg
        viewBox="0 0 24 24"
        className={[
          'w-[64%] motion-reduce:animate-none',
          /* The half turn belongs to the mated king alone: a crown the right way up
             on the winner's square reads as a crown standing, and one on the
             loser's as a crown put aside, which is what happened to it. Turning
             both would have said the same of the winner. */
          tone === 'lost' ? 'animate-crown-turn' : '',
        ].join(' ')}
        fill="#FFFFFF"
        /* Its own shadow, down and to the left like the disc's, so the two agree
           about where the light is coming from. */
        style={{ filter: 'drop-shadow(-1px 1px 1px rgba(60,24,10,0.55))' }}
      >
        {/* The pointed crown, with its corners softened by a round line join rather
            than by redrawing it as arcs: a crown drawn with curves stops being a
            crown and starts being a cloud. */}
        <path
          d="M2.6 18.2h18.8l1.7-10.9-6.2 4.1L12 5.2 9.1 11.4 2.9 7.3 2.6 18.2Z"
          stroke="#FFFFFF"
          strokeWidth={0.9}
          strokeLinejoin="round"
        />
      </svg>
      )}
      </span>
    </span>
  )
}

/** The badge on a king in a drawn game, in grey, with the half point written on it. */
function DrawBadge(props: { corner: BadgeCorner }) {
  return <KingBadge tone="drawn" {...props} />
}

/** The badge on the mated king's square, in red. */
function CheckmateBadge(props: { corner: BadgeCorner }) {
  return <KingBadge tone="lost" {...props} />
}

/** The badge on the winning king's square, in green. */
function WinnerBadge(props: { corner: BadgeCorner }) {
  return <KingBadge tone="won" {...props} />
}

/** The clock badge on both kings when the game was decided by a flag fall. */
function TimeoutBadge({
  tone,
  corner,
}: {
  tone: 'lost' | 'won'
  corner: BadgeCorner
}) {
  return <KingBadge tone={tone} corner={corner} icon="clock" />
}

export const ChessBoard = memo(ChessBoardComponent)
