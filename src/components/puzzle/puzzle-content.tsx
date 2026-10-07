'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chess, Square } from 'chess.js'
import { ChessBoard } from '../chess/chess-board'
import { PlayerColor } from '@/lib/chess/types'

interface Puzzle {
  id: string
  fen: string
  moves: string[]
  rating: number
  solverColor: 'w' | 'b'
  themes: string[]
  gameUrl: string
}

interface PuzzleDatabase {
  generatedAt: string
  source: string
  license: string
  ratingRange: [number, number]
  count: number
  themes: string[]
  puzzles: Puzzle[]
}

type PromotionPiece = 'q' | 'r' | 'b' | 'n'

interface PendingPromotion {
  from: Square
  to: Square
  options: PromotionPiece[]
}

type PuzzleStatus = 'loading' | 'error' | 'playing' | 'won' | 'revealed'

interface Difficulty {
  id: string
  label: string
  min: number
  max: number
}

const DIFFICULTIES: Difficulty[] = [
  { id: 'all', label: 'همه سطوح', min: 0, max: Infinity },
  { id: 'easy', label: 'آسان', min: 0, max: 1199 },
  { id: 'medium', label: 'متوسط', min: 1200, max: 1799 },
  { id: 'hard', label: 'سخت', min: 1800, max: 2399 },
  { id: 'expert', label: 'خیلی سخت', min: 2400, max: Infinity },
]

const PROMOTION_LABELS: Record<PromotionPiece, string> = {
  q: 'وزیر',
  r: 'رخ',
  b: 'فیل',
  n: 'اسب',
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

const THEME_LABELS: Record<string, string> = {
  advancedPawn: 'سرباز پیشرفته',
  advantage: 'برتری',
  attackingF2F7: 'حمله به خانه ف۲',
  attraction: 'جذب',
  bishopEndgame: 'آخر بازی فیل',
  capturingDefender: 'گرفتن مدافع',
  castling: 'قلعه‌روی',
  clearance: 'پاک‌سازی',
  collinearMove: 'حرکت هم‌خط',
  crushing: 'تسلیم‌کننده',
  defensiveMove: 'حرکت دفاعی',
  deflection: 'انحراف',
  discoveredAttack: 'کشف حمله',
  discoveredCheck: 'کشف شاه',
  doubleCheck: 'کشف شاه دوتایی',
  enPassant: 'گرفتن ان‌پاسان',
  endgame: 'آخر بازی',
  exposedKing: 'شاه در معرض خطر',
  fork: 'چنگال',
  hangingPiece: 'مهره آویزان',
  interference: 'مانع',
  intermezzo: 'بین‌حرکت',
  kingsideAttack: 'حمله از جناح شاه',
  knightEndgame: 'آخر بازی اسب',
  long: 'بلند',
  master: 'استاد بزرگ',
  masterVsMaster: 'استاد بزرگ مقابل استاد بزرگ',
  mate: 'مات',
  mateIn1: 'مات در ۱',
  mateIn2: 'مات در ۲',
  mateIn3: 'مات در ۳',
  mateIn4: 'مات در ۴',
  mateIn5: 'مات در ۵',
  middlegame: 'وسط بازی',
  oneMove: 'با یک حرکت',
  opening: 'شروع بازی',
  pawnEndgame: 'آخر بازی سرباز',
  pin: 'قید',
  promotion: 'ارتقا',
  queenEndgame: 'آخر بازی وزیر',
  queenRookEndgame: 'آخر بازی وزیر و رخ',
  queensideAttack: 'حمله از جناح وزیر',
  quietMove: 'حرکت خاموش',
  rookEndgame: 'آخر بازی رخ',
  sacrifice: 'فدا',
  short: 'کوتاه',
  skewer: 'نیزه',
  superGM: 'ابر استاد بزرگ',
  trappedPiece: 'به دام افتاده',
  underPromotion: 'ارتقای کمتر',
  veryLong: 'خیلی بلند',
  xRayAttack: 'حمله ایکس‌ری',
  zugzwang: 'زگ‌زوانگ',
}
function themeLabel(theme: string): string {
  if (THEME_LABELS[theme]) return THEME_LABELS[theme]
  const spaced = theme.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return spaced
}

const INCORRECT_MOVE_MESSAGE =
  'این حرکت اشتباه بود؛ مهره سر جای خودش برگشت. دوباره فکر کنید و تلاش کنید.'

function toUci(from: string, to: string, promotion?: string): string {
  return `${from}${to}${promotion ?? ''}`
}

export function PuzzleContent() {
  const [database, setDatabase] = useState<PuzzleDatabase | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [difficultyId, setDifficultyId] = useState('all')

  const [puzzleIndex, setPuzzleIndex] = useState(0)
  const [appliedCount, setAppliedCount] = useState(1)
  const [status, setStatus] = useState<PuzzleStatus>('loading')
  const [feedback, setFeedback] = useState<string | null>(null)
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null)
  const [moveTargets, setMoveTargets] = useState<Square[]>([])
  const [hintSquares, setHintSquares] = useState<Square[]>([])
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null)
  const [revealed, setRevealed] = useState<string[]>([])
  // Squares of a rejected attempt, shown in red until the flash expires.
  const [incorrectMove, setIncorrectMove] = useState<{ from: Square; to: Square } | null>(null)
  const [mistakes, setMistakes] = useState(0)
  const [stats, setStats] = useState({ solved: 0, failed: 0, streak: 0, bestStreak: 0 })

  const replyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    let cancelled = false
    import('@/data/puzzles.json')
      .then((module) => {
        if (cancelled) return
        setDatabase(module.default as PuzzleDatabase)
        setStatus('playing')
      })
      .catch(() => {
        if (cancelled) return
        setLoadError('بارگذاری پازل‌ها ناموفق بود.')
        setStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const clearReplyTimer = useCallback(() => {
    if (replyTimer.current) {
      clearTimeout(replyTimer.current)
      replyTimer.current = null
    }
  }, [])

  const clearFlashTimer = useCallback(() => {
    if (flashTimer.current) {
      clearTimeout(flashTimer.current)
      flashTimer.current = null
    }
  }, [])

  useEffect(() => {
    const clear = () => {
      clearReplyTimer()
      clearFlashTimer()
    }
    return clear
  }, [clearReplyTimer, clearFlashTimer])

  /** Flash the rejected squares red, then hand the board back to the player. */
  const flagIncorrectMove = useCallback(
    (from: Square, to: Square) => {
      clearFlashTimer()
      setIncorrectMove({ from, to })
      flashTimer.current = setTimeout(() => {
        flashTimer.current = null
        setIncorrectMove(null)
      }, 900)
    },
    [clearFlashTimer]
  )

  const pool = useMemo(() => {
    if (!database) return []
    const difficulty = DIFFICULTIES.find((entry) => entry.id === difficultyId) ?? DIFFICULTIES[0]
    return database.puzzles.filter(
      (puzzle) => puzzle.rating >= difficulty.min && puzzle.rating <= difficulty.max
    )
  }, [database, difficultyId])

  const puzzle = pool.length > 0 ? pool[puzzleIndex % pool.length] : null

  const chess = useMemo(() => {
    if (!puzzle) return null
    const instance = new Chess(puzzle.fen)
    for (let i = 0; i < appliedCount; i += 1) {
      instance.move(puzzle.moves[i])
    }
    return instance
  }, [puzzle, appliedCount])

  const history = useMemo(() => {
    if (!puzzle) return []
    const instance = new Chess(puzzle.fen)
    const entries: Array<{ san: string; color: 'w' | 'b'; uci: string }> = []
    for (let i = 0; i < appliedCount && i < puzzle.moves.length; i += 1) {
      const move = instance.move(puzzle.moves[i])
      if (!move) break
      entries.push({ san: move.san, color: move.color, uci: puzzle.moves[i] })
    }
    return entries
  }, [puzzle, appliedCount])

  const lastMove = useMemo(() => {
    if (!chess || appliedCount === 0) return null
    const verbose = chess.history({ verbose: true })
    const last = verbose[verbose.length - 1]
    if (!last) return null
    return { from: last.from, to: last.to, san: last.san }
  }, [chess, appliedCount])

  const resetBoardState = useCallback(() => {
    setSelectedSquare(null)
    setMoveTargets([])
    setHintSquares([])
    setPendingPromotion(null)
  }, [])

  const goToPuzzle = useCallback(
    (index: number) => {
      clearReplyTimer()
      clearFlashTimer()
      resetBoardState()
      setPuzzleIndex(index)
      setAppliedCount(1)
      setStatus('playing')
      setFeedback(null)
      setRevealed([])
      setIncorrectMove(null)
      setMistakes(0)
    },
    [clearReplyTimer, clearFlashTimer, resetBoardState]
  )

  // Reset to the first puzzle of the newly selected difficulty pool.
  useEffect(() => {
    goToPuzzle(0)
  }, [difficultyId, goToPuzzle])

  const registerResult = useCallback((solved: boolean) => {
    setStats((previous) => {
      const streak = solved ? previous.streak + 1 : 0
      return {
        solved: previous.solved + (solved ? 1 : 0),
        failed: previous.failed + (solved ? 0 : 1),
        streak,
        bestStreak: Math.max(previous.bestStreak, streak),
      }
    })
  }, [])

  const solverColor = puzzle ? puzzle.solverColor : 'w'
  const perspective: PlayerColor = solverColor === 'w' ? 'white' : 'black'
  const isSolverTurn = appliedCount % 2 === 1
  const expectedUci =
    puzzle && isSolverTurn && appliedCount < puzzle.moves.length ? puzzle.moves[appliedCount] : null

  const playOpponentReply = useCallback(
    (countAfterSolverMove: number) => {
      clearReplyTimer()
      replyTimer.current = setTimeout(() => {
        replyTimer.current = null
        setAppliedCount(countAfterSolverMove + 1)
      }, 520)
    },
    [clearReplyTimer]
  )

  const completePuzzle = useCallback(() => {
    registerResult(true)
    setStatus('won')
    setFeedback('آفرین! این پازل را حل کردید.')
    resetBoardState()
  }, [registerResult, resetBoardState])

  const handleSquareClick = (square: Square) => {
    if (!chess || !puzzle) return
    if (status !== 'playing' || pendingPromotion || !isSolverTurn || !expectedUci) return

    if (!selectedSquare) {
      const piece = chess.get(square)
      if (!piece || piece.color !== solverColor) return
      setSelectedSquare(square)
      setHintSquares([])
      setFeedback(null)
      setMoveTargets(chess.moves({ square, verbose: true }).map((move) => move.to as Square))
      return
    }

    if (square === selectedSquare) {
      resetBoardState()
      return
    }

    if (!moveTargets.includes(square)) {
      const piece = chess.get(square)
      if (piece && piece.color === solverColor) {
        setSelectedSquare(square)
        setHintSquares([])
        setFeedback(null)
        setMoveTargets(chess.moves({ square, verbose: true }).map((move) => move.to as Square))
      } else {
        resetBoardState()
      }
      return
    }

    const legalMoves = chess
      .moves({ square: selectedSquare, verbose: true })
      .filter((move) => move.to === square)
    const promotionOptions = Array.from(
      new Set(
        legalMoves
          .map((move) => move.promotion as PromotionPiece | undefined)
          .filter((promotion): promotion is PromotionPiece => Boolean(promotion))
      )
    )
    if (promotionOptions.length > 0) {
      setPendingPromotion({ from: selectedSquare, to: square, options: promotionOptions })
      return
    }

    attemptMove({ from: selectedSquare, to: square })
  }

  const attemptMove = ({ from, to, promotion }: { from: Square; to: Square; promotion?: PromotionPiece }) => {
    if (!chess || !puzzle || !expectedUci) return

    // Probe on a throwaway clone. `chess` is memoised on `appliedCount`, so
    // mutating it here would leak a post-mistake position into later clicks:
    // appliedCount does not change on a mistake, so the memo never recomputes.
    const probe = new Chess(chess.fen())
    let played
    try {
      played = probe.move({ from, to, promotion })
    } catch {
      played = null
    }
    if (!played) {
      resetBoardState()
      return
    }

    const playedUci = toUci(played.from, played.to, played.promotion)
    const nextCount = appliedCount + 1

    if (playedUci !== expectedUci) {
      // The board is never advanced, so it snaps back to the solving position on
      // its own; only the red flash and the message change. The player keeps
      // playing and the streak is untouched.
      flagIncorrectMove(played.from, played.to)
      setMistakes((count) => count + 1)
      setFeedback(INCORRECT_MOVE_MESSAGE)
      resetBoardState()
      return
    }

    // Correct: advancing appliedCount rebuilds `chess` from the puzzle FEN.
    clearFlashTimer()
    setIncorrectMove(null)
    resetBoardState()
    setFeedback('درست!')

    if (nextCount >= puzzle.moves.length) {
      setAppliedCount(nextCount)
      completePuzzle()
      return
    }

    setAppliedCount(nextCount)
    playOpponentReply(nextCount)
  }

  const handlePromotionChoice = (promotion: PromotionPiece) => {
    if (!pendingPromotion) return
    attemptMove({ from: pendingPromotion.from, to: pendingPromotion.to, promotion })
  }

const handleHint = () => {
    if (!expectedUci || status !== 'playing') return
    setHintSquares([expectedUci.slice(0, 2) as Square])
    setFeedback('مهره‌ای که باید حرکت کند مشخص شد.')
  }

  const handleShowSolution = () => {
    if (!puzzle || status !== 'playing') return
    clearReplyTimer()
    clearFlashTimer()
    setIncorrectMove(null)
    registerResult(false)
    setStatus('revealed')
    setFeedback('راه‌حل نمایش داده شد. این پازل از امتیاز شما کم شد.')
    resetBoardState()

    // Reveal the remaining line one move at a time.
    const remaining = puzzle.moves.slice(appliedCount)
    if (remaining.length === 0) {
      setRevealed(puzzle.moves)
      setAppliedCount(puzzle.moves.length)
      return
    }
    let step = 0
    const advance = () => {
      step += 1
      if (step >= remaining.length) {
        setRevealed(puzzle.moves)
        setAppliedCount(puzzle.moves.length)
        return
      }
      setAppliedCount(appliedCount + step)
      replyTimer.current = setTimeout(advance, 420)
    }
    replyTimer.current = setTimeout(advance, 260)
  }

  const handleSkip = () => {
    if (pool.length === 0) return
    goToPuzzle(puzzleIndex + 1)
  }

  // A mistake keeps `status` at 'playing', so the tone cannot be derived from
  // status alone: an active red flash means the last attempt was rejected.
  const feedbackTone: 'won' | 'error' | 'info' =
    status === 'won'
      ? 'won'
      : status === 'revealed' || incorrectMove
        ? 'error'
        : 'info'

  if (loadError) {
    return (
      <section className="w-full max-w-md rounded-2xl border border-red-500/40 bg-red-500/10 p-6 text-center text-sm text-red-200">
        {loadError}
      </section>
    )
  }

  if (status === 'loading' || !chess) {
    return (
      <section className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900/70 p-6 text-center">
        <p className="text-sm text-slate-400">در حال بارگذاری پازل‌ها…</p>
      </section>
    )
  }

  if (!puzzle) {
    const difficulty = DIFFICULTIES.find((entry) => entry.id === difficultyId)
    return (
      <section
        className="w-full max-w-md space-y-3 rounded-2xl border border-slate-700 bg-slate-900/70 p-6 text-center"
        data-testid="puzzle-empty"
      >
        <p className="text-sm text-slate-300">برای سطح «{difficulty?.label}» پازلی موجود نیست.</p>
        <button
          type="button"
          onClick={() => setDifficultyId('all')}
          data-testid="puzzle-reset-difficulty"
          className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
        >
          نمایش همه سطوح
        </button>
      </section>
    )
  }

  const solverMovesTotal = Math.ceil(puzzle.moves.length / 2)

  return (
    <section className="w-full max-w-md space-y-3" data-testid="puzzle-content">
      <header className="rounded-2xl border border-slate-700 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-100">پازل شطرنج</h2>
            <p className="mt-1 text-xs text-slate-400">
              <span data-testid="puzzle-rating">امتیاز {puzzle.rating}</span>
              {' · '}
              نوبت {solverColor === 'w' ? 'سفید' : 'سیاه'}
              {' · '}
              <span data-testid="puzzle-id" className="font-mono">
                {puzzle.id}
              </span>
            </p>
          </div>
          <div className="text-right text-xs text-slate-400">
            <p>
              حل‌شده: <span data-testid="puzzle-solved-count">{stats.solved}</span>
            </p>
            <p>
              پیاپی: <span data-testid="puzzle-streak">{stats.streak}</span>
            </p>
            <p data-testid="puzzle-mistakes" className={mistakes > 0 ? 'text-amber-300' : undefined}>
              خطا: {mistakes}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {puzzle.themes.slice(0, 6).map((theme) => (
            <span
              key={theme}
              className="rounded-full bg-slate-800 px-2 py-1 text-[11px] font-medium text-cyan-300"
              data-testid={`puzzle-theme-${theme}`}
            >
              {themeLabel(theme)}
            </span>
          ))}
        </div>

        <label className="mt-3 block text-xs text-slate-400">
          سطح
          <select
            value={difficultyId}
            onChange={(event) => setDifficultyId(event.target.value)}
            data-testid="puzzle-difficulty"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-400"
          >
            {DIFFICULTIES.map((difficulty) => (
              <option key={difficulty.id} value={difficulty.id}>
                {difficulty.label}
              </option>
            ))}
          </select>
        </label>
      </header>

      <div className="rounded-2xl border border-slate-700 bg-slate-900/70 p-3">
        {/* ChessBoard pins itself to LTR, so the board stays oriented correctly. */}
        <ChessBoard
          fen={chess.fen()}
          lastMove={lastMove}
          perspective={perspective}
          selectedSquare={selectedSquare}
          highlightedMoves={hintSquares}
          incorrectMove={incorrectMove}
          onSquareClick={handleSquareClick}
          disabled={status === 'won' || status === 'revealed'}
        />

        {pendingPromotion ? (
          <div className="mt-3 rounded-xl border border-slate-700 bg-slate-800/60 p-3">
            <p className="mb-2 text-sm font-semibold text-slate-100">انتخاب مهره ارتقا</p>
            <div dir="ltr" className="grid grid-cols-4 gap-2">
              {pendingPromotion.options.map((promotion) => (
                <button
                  key={promotion}
                  type="button"
                  onClick={() => handlePromotionChoice(promotion)}
                  data-testid={`puzzle-promotion-${promotion}`}
                  aria-label={PROMOTION_LABELS[promotion]}
                  className="flex items-center justify-center rounded-lg border border-cyan-400/40 bg-cyan-500/10 px-2 py-2 transition hover:bg-cyan-500/20"
                >
                  <img
                    src={PROMOTION_ICON_BY_COLOR[solverColor][promotion]}
                    alt={PROMOTION_LABELS[promotion]}
                    className="h-8 w-8"
                  />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {feedback ? (
          <p
            className={[
              'mt-3 rounded-lg px-3 py-2 text-center text-sm font-semibold',
              feedbackTone === 'won'
                ? 'bg-emerald-500/15 text-emerald-200'
                : feedbackTone === 'error'
                  ? 'bg-red-500/15 text-red-200'
                  : 'bg-cyan-500/10 text-cyan-200',
            ].join(' ')}
            data-testid="puzzle-feedback"
            data-tone={feedbackTone}
          >
            {feedback}
          </p>
        ) : null}
      </div>

      {history.length > 0 ? (
        <div className="rounded-2xl border border-slate-700 bg-slate-900/70 p-3" data-testid="puzzle-history">
          <p className="mb-2 text-xs font-semibold text-slate-400">
            حرکات ({solverMovesTotal} حرکت تا حل)
          </p>
          <ol className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {revealed.length > 0
              ? puzzle.moves.map((uci, index) => {
                  const entry = buildSan(puzzle.fen, puzzle.moves, index)
                  return (
                    <li key={`${uci}-${index}`} dir="ltr" className="font-mono text-amber-200">
                      {entry}
                    </li>
                  )
                })
              : history.map((entry) => (
                  <li
                    key={entry.uci}
                    dir="ltr"
                    className={[
                      'font-mono',
                      entry.color === solverColor ? 'text-cyan-200' : 'text-slate-400',
                    ].join(' ')}
                  >
                    {entry.san}
                  </li>
                ))}
          </ol>
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={handleHint}
          disabled={status !== 'playing'}
          data-testid="puzzle-hint"
          className="rounded-xl bg-slate-800 px-3 py-3 text-xs font-bold text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          راهنما
        </button>
        <button
          type="button"
          onClick={handleShowSolution}
          disabled={status !== 'playing'}
          data-testid="puzzle-show-solution"
          className="rounded-xl bg-slate-800 px-3 py-3 text-xs font-bold text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          نمایش حل
        </button>
        <button
          type="button"
          onClick={handleSkip}
          data-testid="puzzle-next"
          className="rounded-xl bg-cyan-400 px-3 py-3 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
        >
          {status === 'won' ? 'پازل بعدی' : 'رد کردن'}
        </button>
      </div>

      <p className="text-center text-[11px] leading-5 text-slate-500">
        پازل‌ها از پایگاه داده متن‌باز Lichess (CC0) انتخاب شده‌اند. هر پازل{' '}
        <span data-testid="puzzle-game-url">{puzzle.gameUrl}</span>
      </p>
    </section>
  )
}

function buildSan(fen: string, moves: string[], upToIndex: number): string {
  const instance = new Chess(fen)
  let san = ''
  for (let i = 0; i <= upToIndex && i < moves.length; i += 1) {
    const move = instance.move(moves[i])
    if (!move) break
    san = move.san
  }
  return san
}
