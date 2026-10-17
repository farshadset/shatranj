'use client'

import { Fragment, memo, useMemo } from 'react'
import { Chess, Square } from 'chess.js'

import { pieceImagesFor } from '@/lib/chess/piece-skins'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'
import { findBoardSkin, type BoardSkin } from '@/lib/chess/board-skins'
import type { MatedKing } from '@/lib/chess/check-square'
import { badgeCornerFor, type BadgeCorner } from '@/lib/chess/king-badge-corner'
import { useBoardSkin } from '@/lib/chess/board-skin-preference'
import { PlayerColor, RoomSnapshot } from '../../lib/chess/types'

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const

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
   * The squares of the pieces the sentence is talking about.
   *
   * Marked on their own square, in a different colour, because "the knight retreats" is a
   * statement about a piece and not about the board it happens to stand on.
   */
  namedPieceSquares?: Square[]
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
   * Called when a square is right-clicked, with the browser menu suppressed.
   *
   * There for one gesture: taking back a queued pre-move, which chess.com does on a
   * right click because a left click on the board already means "select this piece".
   * The browser's own menu is suppressed because the square is a button and a context
   * menu offering "copy" for a piece that is not text is noise in the middle of a
   * timed move.
   */
  onSquareContextMenu?: (square: Square) => void
}

type PieceCode = 'wp' | 'wn' | 'wb' | 'wr' | 'wq' | 'wk' | 'bp' | 'bn' | 'bb' | 'br' | 'bq' | 'bk'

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
  drawKings = null,
  solvedSquare = null,
  markedSquares,
  namedPieceSquares,
  premoveSquares,
  premoveTargetSquares,
  pieceSkinId: pieceSkinIdProp,
  onSquareContextMenu,
}: ChessBoardProps) {
  const orientedFiles = perspective === 'white' ? FILES : [...FILES].reverse()
  const orientedRanks = perspective === 'white' ? RANKS : [...RANKS].reverse()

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
  const namedPieceSet = useMemo(() => new Set(namedPieceSquares ?? []), [namedPieceSquares])
  const premoveSet = useMemo(() => new Set(premoveSquares ?? []), [premoveSquares])
  const premoveTargetSet = useMemo(
    () => new Set(premoveTargetSquares ?? []),
    [premoveTargetSquares]
  )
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

  return (
    // The board is a CSS grid, and an RTL ancestor reverses its column order,
    // which cancels the file/rank flipping below and renders the board transposed
    // (files a..h over ranks 1..8). Pinning the board to LTR keeps the perspective
    // logic the single source of truth regardless of the page's text direction.
    <div dir="ltr" className="relative w-full">
      <div className="grid grid-cols-8 overflow-hidden">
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
            incorrectMove={incorrectMove}
            checkSquare={checkSquare}
            checkmate={checkmate}
            winningKing={winningKing}
            drawKings={drawKings}
            solvedSquare={solvedSquare}
            markedSet={markedSet}
            namedPieceSet={namedPieceSet}
            premoveSet={premoveSet}
            premoveTargetSet={premoveTargetSet}
            perspective={perspective}
            onSquareClick={onSquareClick}
            onSquareContextMenu={onSquareContextMenu}
            disabled={disabled}
          />
        ))}
      </div>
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
  incorrectMove: { from: Square; to: Square } | null
  /** The square the checked king stands on, or null. */
  checkSquare: Square | null
  checkmate: MatedKing | null
  winningKing: Square | null
  drawKings: Square[] | null
  solvedSquare: Square | null
  /** The squares the describing text names, if the caller is describing. */
  markedSet: Set<Square>
  /** The squares of the pieces the describing text is talking about. */
  namedPieceSet: Set<Square>
  /** Every square any queued pre-move touches. */
  premoveSet: Set<Square>
  /** The subset of those that are destinations. */
  premoveTargetSet: Set<Square>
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
  incorrectMove,
  checkSquare,
  checkmate,
  winningKing,
  drawKings,
  solvedSquare,
  markedSet,
  namedPieceSet,
  premoveSet,
  premoveTargetSet,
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
        /* Which corner of this square the badge hangs off: its top right in the
           middle of the board, and whichever of the other three is furthest from
           the board's own edge when the king is on one. A king on the top rank or
           on the rightmost file is already against the rim, and a badge centred on
           the corner beyond him is half outside the board — the board clips at its
           edges, so half a badge there is half a badge missing. So the mark turns
           to face inward instead of outward.

           The rightmost file by position rather than by name: with the board shown
           from black's seat the files run the other way, and "against the rim" is
           the thing that matters, not the letter. */
        const againstTop = rank === '8'
        const againstRight = colIndex === fileOrder.length - 1
        const badgeCorner = badgeCornerFor(againstTop, againstRight)
        const isSolved = solvedSquare === square
        const isMarked = markedSet.has(square)
        const isNamedPiece = namedPieceSet.has(square)
        const isPremove = premoveSet.has(square)
        const isPremoveTarget = premoveTargetSet.has(square)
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
            data-named-piece={isNamedPiece ? 'true' : undefined}
            data-premove={isPremove ? 'true' : undefined}
            data-premove-target={isPremoveTarget ? 'true' : undefined}
            data-selected={isSelected ? 'true' : undefined}
            style={{ backgroundColor: isLight ? skin.light : skin.dark }}
            className={[
              'cc-square relative aspect-square w-full touch-manipulation select-none',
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
                      boxShadow: 'inset 0 0 0 9px rgba(20,85,30,0.34)',
                    }}
                  />
                </span>
              ) : (
                // An empty destination: a dot, sized to chess.com's radius so it
                // never touches the square's edge.
                <span
                  className="pointer-events-none absolute left-1/2 top-1/2 h-[28%] w-[28%] -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={{ backgroundColor: 'rgba(20,85,30,0.31)' }}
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
                chess.com prints them: the file under its own square on the bottom
                rank, the rank on the left of its own row. Printing all 64 would
                bury the pieces. */}
            {colIndex === 0 ? (
              <span
                className={`pointer-events-none absolute left-[6%] top-[3%] font-mono text-[min(3.4vw,16px)] font-bold leading-none ${coordinateTone}`}
              >
                {rank}
              </span>
            ) : null}
            {rowIndex === 7 ? (
              <span
                className={`pointer-events-none absolute bottom-[3%] right-[6%] font-mono text-[min(3.4vw,16px)] font-bold leading-none ${coordinateTone}`}
              >
                {file}
              </span>
            ) : null}
            {piece ? (
              // Isolated so that the violet layer below mixes with the piece and not with
              // the board: blending is limited to an element's own backdrop inside the
              // group it isolates, which is why the piece changes colour and the square
              // under it does not.
<span
                  className="pointer-events-none absolute inset-0"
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
                {isNamedPiece ? (
                  <span
                    data-piece-tint="violet"
                    // Laid straight over the piece and cut to its outline, rather than
                    // blended with it. A blend keeps the piece's own darkness, which on a
                    // black piece means "violet" that reads as black; laid on top at this
                    // strength the piece is unmistakably violet while its own drawing
                    // still shows through, so it stays a bishop rather than a violet blob.
                    className="absolute inset-0 bg-violet-500/70"
                    // Cut to the piece's own silhouette, and to nothing outside it: the
                    // colour the sentence gives a piece stays inside the piece. A ring or
                    // a glow would put it on the square instead, which is the one thing a
                    // piece mark is not allowed to mark.
                    style={{
                      WebkitMaskImage: `url(${PIECE_IMAGES[piece]})`,
                      maskImage: `url(${PIECE_IMAGES[piece]})`,
                      WebkitMaskSize: '100% 100%',
                      maskSize: '100% 100%',
                      WebkitMaskRepeat: 'no-repeat',
                      maskRepeat: 'no-repeat',
                    }}
                  />
                ) : null}
              </span>
            ) : null}

            {/* Drawn last so it sits over the piece, which it has to: a crown
                tucked behind the king is the one thing nobody needs to be told
                twice. */}
            {isCheckmate ? <CheckmateBadge corner={badgeCorner} /> : null}

            {/* The other end of the same result, in the other colour. */}
            {isWinner ? <WinnerBadge corner={badgeCorner} /> : null}

            {/* A draw is badged on both kings, in neither colour: neither side lost,
                and the mark has to say that rather than pick a winner. */}
            {isDrawn && !isCheckmate && !isWinner ? <DrawBadge corner={badgeCorner} /> : null}

            {/* On the piece rather than on the board, for the same reason the
                crown is: the thing being marked is the move that finished it,
                and that move is a piece. */}
            {isSolved ? <SolvedBadge /> : null}
          </button>
        )
      })}
    </>
  )
}

/**
 * The tick on the square the puzzle's last move ended on.
 *
 * A brighter green than the site's own and a little smaller than the crown's badge,
 * because it is an aside rather than the end of a game: it should say the puzzle was
 * solved without covering the piece that solved it, and it still sits in the same
 * corner so the two marks never argue with each other on one square. Sized off the
 * square so it reads the same on a 320px board as on a 90px one.
 */
function SolvedBadge() {
  return (
    <span
      aria-hidden="true"
      data-testid="chess-solved-badge"
      className="pointer-events-none absolute right-[5%] top-[5%] flex aspect-square w-[30%] animate-solved-tick items-center justify-center rounded-full bg-[#80B74B] motion-reduce:animate-none shadow-[0_1px_3px_rgba(0,0,0,0.55)]"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" className="h-[62%] w-[62%]" aria-hidden="true">
        <path d="M20 6 9 17l-5-5" />
      </svg>
    </span>
  )
}

/**
 * The badge on a king's square at the end of a game.
 *
 * The same disc, crown, shadow, arrival and placement for both sides of the
 * result — they are two halves of one statement, and a second piece of furniture
 * beside the first would say they were two different things. What differs is the
 * colour: red on the king that was mated, green on the one that won, which is what
 * lets a finished board be read without a result banner over it.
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
}: {
  tone: 'lost' | 'won' | 'drawn'
  /** Which corner of the square the badge is centred on. */
  corner: BadgeCorner
}) {
  return (
    <span
      aria-hidden="true"
      data-testid={
        tone === 'lost' ? 'chess-checkmate-badge' : tone === 'won' ? 'chess-winner-badge' : 'chess-draw-badge'
      }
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
        'pointer-events-none absolute z-10 aspect-square w-[44%] rounded-full',
        /* The corner decides which edge the badge is pinned to and which way it
           steps off it: with `right-0` its right edge is already the square's
           right edge, so the middle is half a badge inside and has to be pushed out
           to land on the corner. Pinned bottom the other way round — `bottom-0`
           leaves the middle half a badge below, so it moves up. Either way the
           badge's centre ends on the point where four squares meet, which is the
           one place on a board that is on nobody's piece. */
        corner === 'tr' || corner === 'br' ? 'right-0' : 'left-0',
        corner === 'tr' || corner === 'tl' ? 'top-0' : 'bottom-0',
        corner === 'br' || corner === 'bl' ? 'translate-y-1/2 motion-reduce:translate-y-0' : '-translate-y-1/2',
        corner === 'tr' || corner === 'br' ? 'translate-x-1/2 motion-reduce:translate-x-0' : '-translate-x-1/2 motion-reduce:translate-x-0',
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

export const ChessBoard = memo(ChessBoardComponent)
