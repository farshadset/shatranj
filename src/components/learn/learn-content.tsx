/**
 * The lessons page: an opening, one move at a time, with the reason for the move written
 * out under the board.
 *
 * A lesson is a line of play with a sentence attached to each move, and the page is
 * built from that rather than around a game: there is no opponent, no clock and no score,
 * because the only thing a beginner cannot get from a book is why the move after this one
 * is the move after this one. The board is therefore live rather than a diagram — the
 * reader can play the line with their own hand on the mouse — and every move they make
 * puts a new paragraph where the last one was.
 */

'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Chess, type Square } from 'chess.js'

import { ChessBoard } from '@/components/chess/chess-board'
import { LessonHistory } from '@/components/learn/lesson-history'
import { LESSONS, type Lesson } from '@/data/lessons'
import { markNote } from '@/lib/chess/lesson-marking'
import { playMoveSound } from '@/lib/sound/sound-effects'
import type { LastMove, PlayerColor } from '@/lib/chess/types'

const START_FEN = new Chess().fen()

/** A stable empty list, so a caller that marks nothing does not rebuild it every render. */
const NO_SQUARES: Square[] = []

/**
 * How long the opponent's move waits before it is made.
 *
 * Long enough to be seen arriving rather than appearing between two clicks, short enough
 * that the page does not feel like it is waiting on anybody.
 */
const OPPONENT_MOVE_DELAY_MS = 550

/** How long each move is held on screen when the line plays itself. */
const AUTOPLAY_INTERVAL_MS = 1_400

/** How long a rejected attempt stays on the board before it is taken back. */
const REJECT_MS = 900

function NavButton({
  onClick,
  disabled,
  title,
  icon,
  active = false,
}: {
  onClick: () => void
  disabled: boolean
  title: string
  icon: ReactNode
  active?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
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

interface LessonPly {
  fen: string
  lastMove: LastMove
  san: string
  /** Whose move it was, for the heading above the description. */
  color: PlayerColor
  /** The move number a score sheet would write for it. */
  moveNumber: number
  /** The piece that moved, as the image name it is drawn from: `wP`, `bN`. */
  piece: string
}

/**
 * Replays a lesson through the same rules engine the rest of the site plays by.
 *
 * The line is stored as moves rather than as positions so that the description and the
 * move it belongs to cannot drift apart, and replaying it here means an illegal line
 * fails loudly instead of being shown as if it were playable. The partial result is kept
 * so a broken line still shows what it got to, next to the message saying what is wrong
 * with it.
 *
 * A lesson that opens halfway through a game says so with `startFen`, and every move it
 * makes is numbered from the position it started in rather than from the first move of
 * the game, so that the headings under the board read the way the move list of the game
 * would.
 */
function replayLesson(lesson: Lesson): { plies: LessonPly[]; brokenAt: string | null } {
  const chess = new Chess(lesson.startFen)
  const plies: LessonPly[] = []

  for (const step of lesson.steps) {
    const from = step.uci.slice(0, 2)
    const to = step.uci.slice(2, 4)
    const promotion = step.uci.length > 4 ? step.uci[4] : undefined
    try {
      // Read before the move: chess.js only counts a number up once Black has moved, so
      // the position as it stands is the number this move belongs to.
      const moveNumber = Number(chess.fen().split(' ')[5])
      const move = chess.move({ from, to, promotion })
      plies.push({
        fen: chess.fen(),
        lastMove: { from: move.from, to: move.to, san: move.san },
        san: move.san,
        color: move.color === 'w' ? 'white' : 'black',
        moveNumber,
        piece: `${move.color}${move.piece.toUpperCase()}`,
      })
    } catch {
      return { plies, brokenAt: step.uci }
    }
  }

  return { plies, brokenAt: null }
}

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹']

function toPersian(value: number | string): string {
  return String(value).replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)])
}

/** ۳. سفید, the way a score sheet numbers a move. */
function plyHeading(ply: LessonPly): string {
  return `${toPersian(ply.moveNumber)}. ${ply.color === 'white' ? 'سفید' : 'سیاه'}`
}

export function LearnContent() {
  const [lessonId, setLessonId] = useState<string>(LESSONS[0].id)
  const [ply, setPly] = useState(0)
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null)
  const [rejected, setRejected] = useState<{ from: Square; to: Square } | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [showMarks, setShowMarks] = useState(false)
  const [isPractising, setIsPractising] = useState(false)
  /**
   * What the reader has typed into the lesson filter.
   *
   * Thirteen openings is past the number a reader will scroll and read, and the ones they
   * want are more likely to be one they half remember than one they are looking at. The
   * filter matches the Persian name and the algebraic one, because a reader who learned
   * "Sicilian" from a book will type that and not «سیسیلی».
   */
  const [query, setQuery] = useState('')

  const matchingLessons = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return LESSONS
    return LESSONS.filter(
      (entry) =>
        entry.name.toLowerCase().includes(needle) || entry.nameEn.toLowerCase().includes(needle)
    )
  }, [query])
  /**
   * The colour of the last move the reader made with their own hand.
   *
   * This is what tells the two sides apart, and it is the reader's move that decides it:
   * whichever side they first pick up is theirs, and the other one belongs to the page.
   * `null` means they have not moved yet, in which case the page plays nothing at all —
   * a lesson that answered before the reader had touched anything would be playing both
   * sides over their head.
   */
  const [handColor, setHandColor] = useState<PlayerColor | null>(null)
  /**
   * Whether the line is waiting to make the other side's move.
   *
   * Set the moment the reader makes a move of their own, and cleared when the reply has
   * been made. Tracked as a flag rather than inferred from whose turn it is, because at
   * the start of a line it is also the other side's turn and nothing has happened yet —
   * the lesson waits for the reader there, and only then starts answering.
   *
   * Only set while the reader is practising: without the box ticked they are reading the
   * lesson and stepping through it at their own pace, and a board that answers by itself
   * would move the line on while they were still looking at it.
   */
  const [awaitingReply, setAwaitingReply] = useState(false)
  /**
   * The furthest move of the line the reader has reached.
   *
   * The history is written to this rather than to the move on the board, so that stepping
   * back does not erase the moves already played: a reader who goes back two moves to
   * re-read something must not find the moves after it missing when they step forward.
   */
  const [furthestPly, setFurthestPly] = useState(0)

  const lesson = useMemo(
    () => LESSONS.find((entry) => entry.id === lessonId) ?? LESSONS[0],
    [lessonId]
  )
  const { plies, brokenAt } = useMemo(() => replayLesson(lesson), [lesson])
  /** The ply the last sound answered, so a re-render does not repeat it. */
  const soundedPlyRef = useRef(0)

  /**
   * Every step of the walk makes the sound of the move it lands on.
   *
   * Both the reader's own moves and the line's automatic replies arrive as a higher
   * ply, so this is the one place that hears them; walking back to a position is a
   * reading step but still lands on a move, and the board should not move in silence.
   * The start position has no move and stays quiet, which is also what a lesson change
   * resets to.
   */
  useEffect(() => {
    if (ply === soundedPlyRef.current) return
    soundedPlyRef.current = ply
    if (ply <= 0) return
    const entry = plies[ply - 1]
    if (entry) playMoveSound(entry.san)
  }, [ply, plies])

  const current = ply > 0 ? plies[ply - 1] : null
  const nextStep = ply < plies.length ? lesson.steps[ply] : null
  const isAtEnd = ply >= plies.length

  // Where the line begins on the board. An opening lesson starts at move 1; the
  // second half of a two-part opening starts at whatever move it was picked up from.
  const firstMoveNumber = plies.length > 0 ? plies[0].moveNumber : 1
  const startFen = lesson.startFen ?? START_FEN

  // The board a reader is allowed to touch: the lesson's own line, or the board as it
  // stands on that line. Replayed rather than mutated so that going back a move does not
  // have to be undone from the live position.
  const position = useMemo(() => new Chess(current ? current.fen : startFen), [current, startFen])

  /** Whose move the position on the board is waiting for. */
  const sideToMove: PlayerColor = position.turn() === 'w' ? 'white' : 'black'

  const highlights = useMemo(() => {
    if (!selectedSquare) return []
    return position.moves({ square: selectedSquare, verbose: true }).map((move) => move.to)
  }, [position, selectedSquare])

  useEffect(() => {
    if (!isPlaying) return
    if (isAtEnd) {
      setIsPlaying(false)
      return
    }
    const timer = window.setTimeout(() => setPly((value) => value + 1), AUTOPLAY_INTERVAL_MS)
    return () => window.clearTimeout(timer)
  }, [isPlaying, isAtEnd, ply])

  /**
   * The other side of the line, played in reply to a move the reader made while
   * practising.
   *
   * A line is two sides' moves. A reader who is testing themselves moves a piece and
   * expects the position to answer it — that is what playing against the lesson means —
   * and the answer is already written down, so the page makes it rather than leaving them
   * to find it as well. It is not autoplay: autoplay runs the whole line on its own, while
   * this runs exactly one move, the reply to what they just played, and then waits.
   *
   * Armed by the practice box alone, so the two ways of reading a lesson stay separate:
   * unticked, a reader works through the line at their own pace and nothing moves on its
   * own.
   */
  useEffect(() => {
    setFurthestPly((value) => Math.max(value, ply))
  }, [ply])

  useEffect(() => {
    if (!awaitingReply) return
    const next = plies[ply]
    if (isAtEnd || (handColor && next && next.color === handColor)) {
      // The line is finished, or the next move belongs to the reader's own side. Either
      // way it is theirs to play: the page answers the other side and never its own.
      setAwaitingReply(false)
      return
    }
    const timer = window.setTimeout(() => {
      setPly((value) => Math.min(value + 1, plies.length))
      // Cleared as the move is made, not left for the effect's next run: the flag asks
      // for one reply, and an effect that re-runs on the ply it just played would ask
      // for another and play the rest of the line without the reader.
      setAwaitingReply(false)
    }, OPPONENT_MOVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [awaitingReply, handColor, isAtEnd, plies, ply])

  const chooseLesson = useCallback((id: string) => {
    setLessonId(id)
    // The filter is about finding a lesson, not about which one is open, so it is let
    // go of here: a reader who searches, picks, and then opens a neighbouring opening
    // should not find that most of the list has vanished behind a word still in the box.
    setQuery('')
    setPly(0)
    setSelectedSquare(null)
    setRejected(null)
    setIsPlaying(false)
    setAwaitingReply(false)
    setHandColor(null)
    setFurthestPly(0)
  }, [])

  const goToPly = useCallback((next: number) => {
    setPly(Math.max(0, Math.min(next, plies.length)))
    setSelectedSquare(null)
    setIsPlaying(false)
    setAwaitingReply(false)
    // Stepping with the buttons is not playing a side, so which side is the reader's is
    // no longer known: the next move of theirs may be either, and the page plays neither.
    setHandColor(null)
    // Only a jump all the way back is a fresh attempt; stepping back one move is a reader
    // re-reading something, and the moves after it stay on the score sheet.
    if (next === 0) setFurthestPly(0)
  }, [plies.length])

  const handleSquareClick = useCallback(
    (square: Square) => {
      if (rejected) return

      const piece = position.get(square)
      // Only the side whose turn it is may pick a piece up, so the board cannot be
      // played out of order. Both sides are the reader's to play: which one they take is
      // their choice, and the other answers by itself.
      const isOwnPiece = piece !== undefined && piece.color === position.turn()

      if (selectedSquare) {
        if (square === selectedSquare) {
          setSelectedSquare(null)
          return
        }
        if (!highlights.includes(square)) {
          // Not somewhere this piece can go. Another of the reader's own pieces is
          // most likely being picked up instead, and a click that simply missed is
          // best treated the same way: neither is a move worth reporting.
          setSelectedSquare(isOwnPiece ? square : null)
          return
        }
        if (nextStep && square === nextStep.uci.slice(2, 4)) {
          // The reader has moved; the line answers on its own and then waits for them.
          setPly((value) => value + 1)
          setSelectedSquare(null)
          setIsPlaying(false)
          setHandColor(plies[ply].color)
          if (isPractising) setAwaitingReply(true)
          return
        }
        // A move the lesson does not ask for. The attempt is shown on the board for a
        // moment and taken back: a lesson that simply refuses to move reads as broken,
        // and one that quietly followed any move would teach nothing.
        setRejected({ from: selectedSquare, to: square })
        setSelectedSquare(null)
        window.setTimeout(() => setRejected(null), REJECT_MS)
        return
      }

      if (!isOwnPiece) return
      setSelectedSquare(square)
    },
    [handColor, highlights, isPractising, nextStep, ply, plies, position, rejected, selectedSquare]
  )

  /**
   * The arrow keys walk the line, the way they walk a game in the room.
   *
   * A lesson is read move by move, and reaching for the buttons between every
   * move is the slowest part of reading one. Keys are only taken outside a
   * field, so typing in the search box or tabbing through the controls still
   * does what it looks like it does.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      const next =
        event.key === 'ArrowLeft'
          ? ply - 1
          : event.key === 'ArrowRight'
            ? ply + 1
            : event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? plies.length
                : null
      if (next === null) return
      event.preventDefault()
      goToPly(next)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [goToPly, ply, plies.length])

  const description = current ? lesson.steps[ply - 1].note : lesson.intro

  /**
   * What the panel under the board says while the reader is playing the line themselves.
   *
   * Nothing about the move. A reader testing themselves has to be told when an attempt is
   * wrong — a piece that springs back with no explanation reads as a broken board — and
   * nothing else, or the test is not a test.
   */
  const practicePrompt = rejected
    ? 'این حرکت در این آموزش نیست. مهره سر جایش برگشت؛ دوباره تلاش کنید.'
    : isAtEnd
      ? 'همه‌ی حرکت‌ها را خودت بازی کردی. آفرین!'
      : awaitingReply
        ? `نوبت ${sideToMove === 'white' ? 'سیاه' : 'سفید'} است؛ حرکت بعدی خودش بازی می‌شود.`
        : `نوبت شماست: حرکت ${sideToMove === 'white' ? 'سفید' : 'سیاه'} را روی صفحه بازی کنید.`

  /**
   * What the panel under the board says before a single move has been made.
   *
   * The lesson's own introduction is already in the header above the board, so putting
   * it here as well printed the same paragraph twice on one screen — which reads as the
   * page having loaded twice rather than as anything useful. What belongs here instead
   * is the one thing a reader cannot work out on their own: that the board is live and
   * they can play it, and that they do not have to.
   */
  const opening = isPractising
    ? practicePrompt
    : 'صفحه زنده است: می‌توانید «حرکت بعدی» را بزنید تا خط جلو برود، یا خودتان اولین حرکت را روی صفحه بازی کنید. برای خودتان امتحان کردن، «یاد گرفتم» را بزنید تا توضیح‌ها پنهان شوند و مجبور شوید خودتان بازی کنید.'

  // What the sentence under the board is talking about, read out of its notation: the
  // squares it named, and the pieces it named with one. Recomputed per move, because the
  // sentence changes per move and marking the wrong squares would be worse than none.
  const marked = useMemo(() => markNote(description), [description])

  // Marking is for reading the sentence. While the reader is playing the line themselves
  // the sentence is not there, so neither are the marks: a violet piece and an orange
  // square with nothing said about them is a puzzle of its own.
  const markedSquares = useMemo(
    () => (showMarks && !isPractising ? marked.squares : NO_SQUARES),
    [isPractising, marked, showMarks]
  )

  // The piece the sentence is talking about is the one whose notation it uses, and failing
  // that the one the move being explained moved: a lesson is about the move on the board,
  // and its notation is the piece, written down.
  const namedPieceSquares = useMemo(() => {
    if (!showMarks || isPractising) return NO_SQUARES
    const named = marked.pieceSquares.filter((square) => position.get(square) !== undefined)
    if (named.length > 0) return named
    if (!current) return NO_SQUARES
    const to = current.lastMove.to as Square
    return position.get(to) !== undefined ? [to] : NO_SQUARES
  }, [current, isPractising, marked, position, showMarks])

  return (
    /* `font-sans` rather than a style on the page: the Tailwind config already points
       that utility at the Estedad variable the layout declares, so the lessons are set
       in Persian without a second copy of the font-family written here. */
    <div className="w-full font-sans">
      <div className="grid gap-5 lg:grid-cols-[250px_minmax(0,1fr)]">
          <aside className="order-2 space-y-3 lg:order-1">
            <h1 className="px-1 text-sm font-bold text-slate-300">آموزش</h1>
            <div className="relative">
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="جست‌وجوی آغاز..."
                aria-label="جست‌وجوی آغاز"
                data-testid="learn-lesson-search"
                className="w-full rounded-lg border border-[#3a3a3a] bg-[#1e1e1e] px-3 py-2 text-xs text-slate-200 placeholder:text-[#6b655d] focus:border-teal-300/70 focus:outline-none"
              />
            </div>
{/* Capped and scrollable rather than laid out in full: thirteen openings on
                their own made the page taller than the board by a thousand pixels, so
                every reader had to scroll past the whole catalogue to reach the lesson
                they had opened. */}
            <ul
              className="max-h-[52vh] space-y-2 overflow-y-auto pe-1 lg:max-h-[58vh]"
              data-testid="learn-lesson-list"
            >
              {/* The list in two blocks, because the side a reader plays is the first
                  thing that decides which of these is worth opening: the openings a
                  beginner reaches for with White, then the defences that answer them. */}
              {(['white', 'black'] as const).map((side) => (
                <li key={side}>
                  <h2 className="px-1 pb-1.5 pt-2 text-[11px] font-bold text-slate-400">
                    {side === 'white' ? 'پیشایش‌های سفید' : 'دفاع‌های سیاه'}
                  </h2>
                  <ul className="space-y-2">
                    {matchingLessons.filter((entry) => entry.side === side).map((entry) => {
                      const isActive = entry.id === lesson.id
                      return (
                        <li key={entry.id}>
                          <button
                            type="button"
                            onClick={() => chooseLesson(entry.id)}
                            aria-current={isActive ? 'true' : undefined}
                            data-testid={`learn-lesson-${entry.id}`}
                            className={[
                              'w-full rounded-[6px] border px-3 py-2.5 text-right transition',
                              isActive
                                ? 'border-[#57544f] bg-gradient-to-b from-[#403d39] to-[#2c2a27]'
                                : 'border-[#3a3a3a] bg-[#1e1e1e] hover:border-[#57544f]',
                            ].join(' ')}
                          >
                            <span
                              className={`block text-sm font-bold ${isActive ? 'text-teal-100' : 'text-slate-200'}`}
                            >
                              {entry.name}
                            </span>
                            <span className="mt-0.5 flex items-center justify-between gap-2">
                              <span dir="ltr" className="text-[11px] text-slate-400">
                                {entry.nameEn}
                              </span>
                              {entry.level ? (
                                <span
                                  className={[
                                    'shrink-0 rounded px-1.5 py-px text-[10px] font-bold',
                                    entry.level === 'beginner'
                                      ? 'bg-teal-400/15 text-teal-200'
                                      : 'bg-teal-400/10 text-teal-100',
                                  ].join(' ')}
                                >
                                  {entry.level === 'beginner' ? 'مبتدی' : 'پیشرفته'}
                                </span>
                              ) : null}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </li>
              ))}
            </ul>

            {matchingLessons.length === 0 ? (
              <p
                className="rounded-[6px] border border-[#3a3a3a] bg-[#1e1e1e] px-3 py-4 text-center text-xs text-slate-400"
                data-testid="learn-lesson-empty"
              >
                آغازی با این نام پیدا نشد.
              </p>
            ) : null}

            <section
              className="rounded-[6px] border border-[#3a3a3a] bg-[#1e1e1e] p-4"
              data-testid="learn-ideas"
            >
              <h2 className="text-xs font-bold text-slate-300">ایده‌های کلیدی</h2>
              <ul className="mt-2 space-y-2 text-xs leading-6 text-slate-400">
                {lesson.ideas.map((idea) => (
                  <li key={idea} className="flex gap-2">
                    <span aria-hidden="true" className="text-teal-300">
                      •
                    </span>
                    <span>{idea}</span>
                  </li>
                ))}
              </ul>
            </section>

            {lesson.variations && lesson.variations.length > 0 ? (
              <section
                className="rounded-[6px] border border-[#3a3a3a] bg-[#1e1e1e] p-4"
                data-testid="learn-variations"
              >
                <h2 className="text-xs font-bold text-slate-300">شاخه‌های دیگر این آغاز</h2>
                <dl className="mt-2 space-y-3">
                  {lesson.variations.map((variation) => (
                    <div key={variation.name}>
                      <dt className="text-xs font-bold text-teal-200">{variation.name}</dt>
                      <dd className="mt-0.5 text-xs leading-6 text-slate-400">
                        {variation.note}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ) : null}
          </aside>

          <section className="order-1 min-w-0 space-y-3 lg:order-2">
            <header className="rounded-[6px] border border-[#3a3a3a] bg-[#1e1e1e] p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-lg font-bold text-[#f0f0f0]" data-testid="learn-title">
                  {lesson.name}
                </h2>
                <span className="flex items-center gap-2 text-xs text-slate-400">
                  {lesson.eco ? (
                    <span
                      dir="ltr"
                      className="rounded-md border border-[#3a3a3a] px-1.5 py-0.5 font-mono text-xs"
                    >
                      {lesson.eco}
                    </span>
                  ) : null}
                  {lesson.level ? (
                    <span
                      className={[
                        'rounded-md px-1.5 py-0.5 text-[11px] font-bold',
                        lesson.level === 'beginner'
                          ? 'bg-teal-400/15 text-teal-200'
                          : 'bg-teal-400/10 text-teal-100',
                      ].join(' ')}
                    >
                      {lesson.level === 'beginner' ? 'مبتدی' : 'پیشرفته'}
                    </span>
                  ) : null}
                  {lesson.side === 'white' ? 'پیشایش سفید' : 'دفاع سیاه'}
                </span>
              </div>
              {/* The same catalogue as the sidebar, as a dropdown. On a phone the
                  sidebar sits under the whole board and the history, so changing
                  lesson would otherwise mean scrolling past everything to get back
                  to the top of the next one. */}
              <div className="mt-3 lg:hidden">
                <label
                  htmlFor="learn-lesson-picker"
                  className="mb-1 block text-[11px] font-bold text-slate-400"
                >
                  انتخاب درس
                </label>
                <select
                  id="learn-lesson-picker"
                  value={lesson.id}
                  onChange={(event) => chooseLesson(event.target.value)}
                  data-testid="learn-lesson-picker"
                  className="w-full rounded-lg border border-[#3a3a3a] bg-[#1e1e1e] px-3 py-2 text-sm text-slate-200 focus:border-teal-300/70 focus:outline-none"
                >
                  {(['white', 'black'] as const).map((side) => (
                    <optgroup
                      key={side}
                      label={side === 'white' ? 'پیشایش‌های سفید' : 'دفاع‌های سیاه'}
                    >
                      {LESSONS.filter((entry) => entry.side === side).map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              {/* The introduction is the lesson too, so it goes when the reader starts playing the
                line themselves. */}
              {isPractising ? null : (
                <p className="mt-1 text-xs leading-6 text-slate-400" data-testid="learn-intro">
                  {lesson.intro}
                </p>
              )}
              <p className="mt-2 text-xs font-semibold text-slate-400" data-testid="learn-progress">
                {isAtEnd
                  ? `${toPersian(plies.length)} حرکت — پایان آموزش`
                  : `حرکت ${toPersian(ply + 1)} از ${toPersian(plies.length)}${
                      firstMoveNumber > 1 ? ` — از حرکت ${toPersian(firstMoveNumber)} بازی` : ''
                    }`}
              </p>
              {/* The same progress as a bar. The sentence above says how far along the
                  reader is, but a reader who has just arrived wants to know how much
                  there is, and reading a number out of a sentence is slower than seeing
                  a filled bar at the edge of the card. */}
              <div
                className="mt-2.5 h-1 overflow-hidden rounded-full bg-[#2f2c29]"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={plies.length}
                aria-valuenow={ply}
                aria-label={`پیشرفت در ${lesson.name}`}
              >
                <div
                  className="h-full rounded-full bg-[#3A7D78] transition-[width] duration-300"
                  style={{ width: `${plies.length === 0 ? 0 : (ply / plies.length) * 100}%` }}
                />
              </div>
            </header>

            {brokenAt ? (
              <p className="rounded-[6px] bg-red-500/15 px-4 py-3 text-sm text-red-200">
                این آموزش در حرکت <span dir="ltr">{brokenAt}</span> قانونی نیست.
              </p>
            ) : null}

            {/* The board column and the history column. The board comes first, so in a
                right-to-left page it lands on the right and the history on the left,
                which is where a score sheet would sit next to the position. */}
            <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_300px]">
              <div className="min-w-0 space-y-3">
            <div className="rounded-[6px] border border-[#3a3a3a] bg-[#1e1e1e] p-3">
              {/* The board takes what the viewport has left once the rest of the
                  page is on screen, but never less than a playable square: a short
                  landscape window would otherwise compute a negative width and
                  the board would vanish. */}
              <div style={{ maxWidth: 'clamp(240px, calc(100dvh - 430px), 100%)' }} className="me-auto">
                <ChessBoard
                  fen={current ? current.fen : startFen}
                  lastMove={current ? current.lastMove : null}
                  perspective="white"
                  selectedSquare={selectedSquare}
                  highlightedMoves={highlights}
                  incorrectMove={rejected}
                  markedSquares={markedSquares}
                  namedPieceSquares={namedPieceSquares}
                  onSquareClick={handleSquareClick}
                  disabled={isAtEnd}
                />
              </div>
            </div>

            {/* The four buttons walk one line and the two boxes change how it is read,
                so they are separate groups. Run together they wrapped onto two ragged
                lines on a narrow panel and the eye could not tell which control belonged
                to which job. */}
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="flex w-full items-center justify-center gap-2"
                role="group"
                aria-label="حرکت در خط"
                dir="ltr"
              >
                <NavButton
                  onClick={() => goToPly(0)}
                  disabled={ply === 0}
                  title="حرکت اول (Home)"
                  icon={<MoveNavIcon name="first" />}
                />
                <NavButton
                  onClick={() => goToPly(ply - 1)}
                  disabled={ply === 0}
                  title="حرکت قبلی (کلید ←)"
                  icon={<MoveNavIcon name="prev" />}
                />
                <NavButton
                  onClick={() => setIsPlaying((value) => !value)}
                  disabled={isAtEnd || isPractising}
                  title={isPlaying ? 'توقف پخش خودکار' : 'پخش خودکار تا آخر'}
                  icon={<MoveNavIcon name={isPlaying ? 'pause' : 'play'} />}
                  active={isPlaying}
                />
                <NavButton
                  onClick={() => goToPly(ply + 1)}
                  disabled={isAtEnd || isPractising}
                  title="حرکت بعدی (کلید →)"
                  icon={<MoveNavIcon name="next" />}
                />
                <NavButton
                  onClick={() => goToPly(plies.length)}
                  disabled={isAtEnd || isPractising}
                  title="حرکت آخر (End)"
                  icon={<MoveNavIcon name="last" />}
                />
              </div>

              <span aria-hidden="true" className="hidden h-6 w-px bg-[#3a3a3a] sm:block" />

              {/* Off by default: the text reads on its own, and marking every square it
                  mentions at once turns the board into noise for a reader who has not
                  asked for it. */}
              <label
                className="flex h-[47px] shrink-0 cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-b from-[#403d39] to-[#2c2a27] px-3 text-sm font-bold text-slate-300 shadow-[0_2px_8px_-2px_rgba(0,0,0,0.7)] transition-colors hover:from-[#4a4744] hover:to-[#403d39] hover:text-[#f0f0f0]"
                htmlFor="learn-mark-squares"
              >
                <input
                  id="learn-mark-squares"
                  type="checkbox"
                  checked={showMarks}
                  onChange={(event) => setShowMarks(event.target.checked)}
                  data-testid="learn-mark-toggle"
                  className="h-3.5 w-3.5 accent-[#3A7D78]"
                />
                نمایش خانه‌ها و مهره‌های نام‌برده
              </label>
              {/* The reader's own turn at the line. It hides the writing and takes the
                  buttons that would give the answer away, so the only way forward is to
                  play the move; a move that is not the lesson's is turned down and the
                  piece goes back where it was. */}
              <label
                className={[
                  'flex h-[47px] shrink-0 cursor-pointer items-center gap-2 rounded-xl px-3 text-sm font-bold transition-colors',
                  isPractising
                    ? 'bg-gradient-to-b from-[#57544f] to-[#403d39] text-[#f0f0f0] shadow-[0_2px_8px_-2px_rgba(0,0,0,0.7)]'
                    : 'bg-gradient-to-b from-[#403d39] to-[#2c2a27] text-slate-300 shadow-[0_2px_8px_-2px_rgba(0,0,0,0.7)] hover:from-[#4a4744] hover:to-[#403d39] hover:text-[#f0f0f0]',
                ].join(' ')}
                htmlFor="learn-practice"
              >
                <input
                  id="learn-practice"
                  type="checkbox"
                  checked={isPractising}
                  onChange={(event) => {
                    const practising = event.target.checked
                    setIsPractising(practising)
                    // Ticking it part-way along a line, where the reader's own move has
                    // just been answered and the line is waiting for them again: nothing
                    // plays itself. The page only ever makes the other side's move.
                    if (!practising) setAwaitingReply(false)
                  }}
                  data-testid="learn-practice-toggle"
                  className="h-3.5 w-3.5 accent-[#3A7D78]"
                />
                یاد گرفتم
              </label>
              {rejected ? (
                <p className="text-xs font-semibold text-red-300" data-testid="learn-wrong-move">
                  {isPractising
                    ? 'این حرکت در این آموزش نیست؛ مهره برگشت سر جایش.'
                    : 'این حرکت در این آموزش نیست؛ حرکت گفته‌شده را بازی کنید.'}
                </p>
              ) : null}
            </div>

            {/* The one place a description is written. Each move replaces what the
                last one said, so the page never shows two explanations at once and the
                reader never has to guess which one belongs to the board above. */}
            <article
              className="rounded-[6px] border border-[#3a3a3a] bg-[#1e1e1e] p-5"
              data-testid="learn-description"
            >
              <h3 className="text-xs font-bold text-teal-300">
                {current ? (
                  <span className="flex items-center gap-2">
                    <span>{plyHeading(current)}</span>
                    {/* The move's own notation is the clearest piece name on the page: a
                        letter and a square, and the square is the one the piece stands on. */}
                    <span
                      dir="ltr"
                      data-marked={showMarks ? 'piece' : undefined}
                      className={showMarks ? 'text-violet-400' : 'text-[#f0f0f0]'}
                    >
                      {current.san}
                    </span>
                  </span>
                ) : (
                  'شروع آموزش'
                )}
              </h3>
              <p className="mt-2 text-sm leading-7 text-slate-200" aria-live="polite">
                {/* The sentence, cut at every piece and every square it names. Cut only
                    when the reader asks for it, so the words and the squares on the board
                    are marked together or not at all — and neither is shown at all while
                    the reader is playing the line themselves. */}
                {current === null ? (
                  opening
                ) : isPractising ? (
                  <span data-testid="learn-practice-prompt">{practicePrompt}</span>
                ) : showMarks ? (
                  marked.segments.map((segment, index) =>
                    segment.kind === 'plain' ? (
                      <span key={index}>{segment.text}</span>
                    ) : (
                      <span
                        key={index}
                        data-marked={segment.kind}
                        // Two colours for two things: a piece is violet, a square is
                        // orange — and the board marks each of them in the same colour
                        // it is written in here. Nothing here is the colour of a man in
                        // the game, so a marked word is never mistaken for a piece.
                        className={
                          segment.kind === 'piece'
                            ? 'font-bold text-violet-400'
                            : 'text-[#F27821]'
                        }
                      >
                        {segment.text}
                      </span>
                    )
                  )
                ) : (
                  description
                )}
              </p>
            </article>
              </div>

              <div>
                <LessonHistory
                  plies={plies}
                  furthest={furthestPly}
                  activePly={ply}
                  onSelect={goToPly}
                />
              </div>
            </div>
          </section>
        </div>
    </div>
  )
}