'use client'

import { pieceImagePath, pieceFileName } from '@/lib/chess/piece-skins'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'
import { useBoardSkin } from '@/lib/chess/board-skin-preference'
import { BOARD_SKINS, DEFAULT_BOARD_SKIN_ID } from '@/lib/chess/board-skins'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Chess, Square } from 'chess.js'

import { ChessBoard, type PieceCode } from '../chess/chess-board'
import { PlayerIdentityBar } from '../chess/player-strip'
import { SoundToggle } from '../sound/sound-toggle'
import { playMoveSound, playSound } from '@/lib/sound/sound-effects'
import {
  BoardSkinPicker,
  useDismissOnOutside,
} from '../chess/board-skin-picker'
import { PieceSkinPicker } from '../chess/piece-skin-picker'
import { PuzzleLevelSelect } from './puzzle-level-select'
import { FoldPanel } from '../ui/fold-panel'
import { PlayerColor } from '@/lib/chess/types'
import { DEFAULT_PUZZLE_RATING } from '@/lib/chess/puzzle-glicko'
import {
  ALL_DIFFICULTIES_LABEL,
  ratingWindow,
  selectPersonalPuzzle,
  selectPuzzle,
  type PuzzleDifficultyId,
} from '@/lib/chess/puzzle-selection'
import {
  buildPlayerIdentity,
  fetchMyPuzzles,
  fetchPuzzleState,
  submitPuzzleAttempt,
  type MyPuzzleStateResponse,
} from '@/lib/chess/client'
import {
  readPuzzleStartLevel,
  writePuzzleStartLevel,
} from '@/lib/chess/puzzle-level-preference'

interface Puzzle {
  id: string
  fen: string
  moves: string[]
  rating: number
  /**
   * How well determined this puzzle's own rating is. Carried through so the
   * player's rating is measured against the puzzle's uncertainty, not against a
   * flat assumption that every puzzle is equally well known.
   */
  ratingDeviation?: number
  solverColor: 'w' | 'b'
  themes: string[]
  gameUrl: string
}

/** One row of the move list: enough to draw it the way the room draws its own. */
interface PuzzleMoveEntry {
  san: string
  color: 'w' | 'b'
  uci: string
  /** chess.js's piece code, e.g. "wq", used to pick the figurine. */
  piece: string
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

/** Whether the game's own moves have been asked for, and what came back. */
type GameHistoryStatus = 'idle' | 'loading' | 'loaded' | 'missing'

/** The line of a puzzle whose game has not been found: the puzzle's own moves only. */
const NO_MOVES: readonly string[] = []

interface PendingPromotion {
  from: Square
  to: Square
  options: PromotionPiece[]
}

/**
 * 'ready' means the catalogue has loaded and a puzzle is on the board, but the
 * player-facing board is still gated on their rating and history arriving. It is a
 * distinct state from 'playing' so the loading branch does not depend on the
 * player's data having loaded.
 */
type PuzzleStatus = 'loading' | 'ready' | 'error' | 'playing' | 'won' | 'revealed'

interface Difficulty {
  id: PuzzleDifficultyId
  label: string
  min: number
  max: number
}

const DIFFICULTIES: Difficulty[] = [
  { id: 'easy', label: 'آسان', min: 0, max: 1199 },
  { id: 'medium', label: 'متوسط', min: 1200, max: 1799 },
  { id: 'hard', label: 'سخت', min: 1800, max: 2399 },
  { id: 'expert', label: 'خیلی سخت', min: 2400, max: Infinity },
]

/**
 * The rating span shown under a band's label.
 *
 * The span itself, not a midpoint: the picker serves the whole band, and a
 * midpoint reads as an exact level the tab does not promise. The open band is
 * written as "2400+" because it has no top edge.
 */
function difficultyRatingHint(difficulty: Difficulty): string {
  if (difficulty.max === Infinity) return `${difficulty.min}+`
  return `${difficulty.min}–${difficulty.max}`
}

/**
 * Where a solver's rating starts when nothing has been persisted, and the
 * deviation that puzzle difficulty is measured against until it is not. Both are
 * shared with the database through src/lib/chess/puzzle-glicko.ts; keeping a
 * second copy here would let the tab show a starting number the server disagrees
 * with.
 */
const FALLBACK_PLAYER_RATING = DEFAULT_PUZZLE_RATING

/**
 * Label for a difficulty, for the empty-state message. "all" has no fixed band:
 * its window follows the player's own rating, which is why it needs its own name
 * here rather than being read off a Difficulty row.
 */
function difficultyLabel(id: PuzzleDifficultyId): string {
  if (id === 'all') return ALL_DIFFICULTIES_LABEL
  return DIFFICULTIES.find((entry) => entry.id === id)?.label ?? ALL_DIFFICULTIES_LABEL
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
  discoveredCheck: 'کیش کشف‌شده',
  doubleCheck: 'کیش دوگانه',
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
  pin: 'آچمز',
  promotion: 'ارتقا',
  queenEndgame: 'آخر بازی وزیر',
  queenRookEndgame: 'آخر بازی وزیر و رخ',
  queensideAttack: 'حمله از جناح وزیر',
  quietMove: 'حرکت خاموش',
  rookEndgame: 'آخر بازی رخ',
  sacrifice: 'فدا',
  short: 'کوتاه',
  skewer: 'سیخ',
  superGM: 'ابر استاد بزرگ',
  trappedPiece: 'مهرهٔ به دام افتاده',
  underPromotion: 'ارتقای کمتر',
  veryLong: 'خیلی بلند',
  xRayAttack: 'ایکس‌ری',
  zugzwang: 'زوگ‌زوانگ',
}
function themeLabel(theme: string): string {
  if (THEME_LABELS[theme]) return THEME_LABELS[theme]
  const spaced = theme.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return spaced
}

/**
 * The shape of the header counters, needed intact for the read-back below: a
 * partly-formed record from storage must never end up on the counter row.
 */
interface PuzzleStats {
  solved: number
  failed: number
  skipped: number
  mistakes: number
  streak: number
  bestStreak: number
}

/**
 * What survives a reload: the puzzle that was on the board, whether it had been
 * finished, and the counters.
 *
 * Keyed by the player identity, so a signed-in player and a guest of the same
 * browser never hand each other their interrupted puzzle or inflate each other's
 * counters.
 *
 * `finished` is what stops a solved board from coming back as if it were open:
 * a puzzle that was completed or revealed is a question already answered, and
 * the next refresh should serve a fresh selection rather than re-ask it.
 */
interface StoredPuzzleSession {
  puzzleId: string | null
  finished: boolean
  stats: PuzzleStats
}

function isPuzzleStats(value: unknown): value is PuzzleStats {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return ['solved', 'failed', 'skipped', 'mistakes', 'streak', 'bestStreak'].every(
    (key) => typeof record[key] === 'number' && Number.isFinite(record[key])
  )
}

function readStoredPuzzleSession(raw: string | null): StoredPuzzleSession | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (typeof parsed.puzzleId !== 'string' && parsed.puzzleId !== null) return null
    if (typeof parsed.finished !== 'boolean') return null
    if (!isPuzzleStats(parsed.stats)) return null
    return { puzzleId: parsed.puzzleId, finished: parsed.finished, stats: parsed.stats }
  } catch {
    return null
  }
}

/**
 * What each of the three buttons does to a rating.
 *
 * Written here rather than in a message under the board because the numbers are
 * the point and a one-line banner cannot carry them: how far a rating moves
 * depends on how far the puzzle was from it, which is exactly the thing a
 * sentence like «امتیاز کم شد» leaves out and leaves the reader guessing about.
 *
 * Say what happens, to what, and by how much — "more for a puzzle harder than your
 * rating" rather than "your rating changes" — because a reader told only that
 * something moved will assume it moved by the same amount every time.
 */
function PuzzleRulesDialog({ onClose }: { onClose: () => void }) {
  // Escape, because a box that is over the page is a box the keyboard has to be
  // able to leave. The board is under it and still clickable, so this is a panel
  // over the page rather than a claim on it — which is why there is no scroll lock
  // and no focus trap: nothing behind is unreachable, and locking either would
  // change the puzzle the reader came back to.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      data-testid="puzzle-rules-backdrop"
      onClick={onClose}
    >
    <div
      id="puzzle-rules"
      role="dialog"
      aria-modal="true"
      aria-label="قوانین امتیاز پازل"
      data-testid="puzzle-rules"
      onClick={(event) => event.stopPropagation()}
      className="max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-4 text-[13px] leading-6 text-slate-300 shadow-xl"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-100">ریتینگ و امتیاز پازل</h2>
        <button
          type="button"
          onClick={onClose}
          title="بستن"
          data-testid="puzzle-rules-close"
          className="rounded-[4px] px-2 py-1 text-xs text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
        >
          بستن
        </button>
      </div>
      <dl className="space-y-2">
        <div>
          <dt className="font-bold text-cyan-300">حل کردن پازل</dt>
          <dd>
            ریتینگ شما بالا می‌رود؛ هرچه آن پازل از شما سخت‌تر بوده باشد، بیشتر بالا می‌رود. حل یک
            پازل خیلی آسان، تغییر کمی دارد.
          </dd>
        </div>
        <div>
          <dt className="font-bold text-cyan-300">نمایش حل</dt>
          <dd>
            ریتینگ شما پایین می‌آید؛ هرچه آن پازل برایتان آسان‌تر بوده، بیشتر پایین می‌آید. روی یک
            پازل خیلی سخت تقریباً هیچ هزینه‌ای ندارد.
          </dd>
        </div>
        <div>
          <dt className="font-bold text-cyan-300">راهنما</dt>
          <dd>
            مهره‌ای را که باید حرکت کند نشان می‌دهد، ولی ریتینگ را مثل رد کردن حساب می‌کند — حتی اگر
            بعد از راهنما پازل را حل کنید.
          </dd>
        </div>
        <div>
          <dt className="font-bold text-cyan-300">رد کردن</dt>
          <dd>ریتینگ شما را تغییر نمی‌دهد. فقط شمارندهٔ «رد شده» یکی زیاد می‌شود.</dd>
        </div>
        <div>
          <dt className="font-bold text-cyan-300">حرکت اشتباه</dt>
          <dd>
            ریتینگ را تغییر نمی‌دهد و پازل هم مصرف نمی‌شود؛ مهره برمی‌گردد و می‌توانید دوباره تلاش
            کنید. فقط شمارندهٔ «خطا» یکی زیاد می‌شود.
          </dd>
        </div>
        <div>
          <dt className="font-bold text-cyan-300">پازل بعدی</dt>
          <dd>
            از پازل‌های نزدیک ریتینگ شما انتخاب می‌شود، بدون تکرار. وقتی پازل‌های یک بازه تمام
            شوند، بازه بزرگ‌تر می‌شود.
          </dd>
        </div>
        <div>
          <dt className="font-bold text-cyan-300">انتخاب سطح</dt>
          <dd>
            اگر خودتان سطحی را انتخاب کنید، فقط پازل‌های همان سطح می‌آیدند و ریتینگ دیگر پله را
            تنظیم نمی‌کند.
          </dd>
        </div>
        <div>
          <dt className="font-bold text-cyan-300">پیاپی</dt>
          <dd>شمار حل‌های پشت‌سرهم بدون خطا؛ با هر خطا یا راهنما صفر می‌شود.</dd>
        </div>
      </dl>
    </div>
    </div>
  )
}

/**
 * One move in the list: its figurine, its notation, and the fact that it is a place
 * the board can be sent to.
 *
 * The cell is a button and not a row of one because the list is two columns wide:
 * a row is now a round, and what a reader wants to click is the move, not the pair
 * it happens to sit beside.
 *
 * Empty when the round has no move on that side — a list read one move at a time
 * ends on a half-round, and the empty half is left blank rather than filled with a
 * dash, which would read as something that was played.
 */
function MoveCell({
  row,
  activePly,
  onGoTo,
}: {
  row?: { ply: number; entry: PuzzleMoveEntry }
  /** The ply the board is on, which is the one row shown as where it is. */
  activePly: number
  onGoTo: (ply: number) => void
}) {
  // The set the board is drawn in. Read here so the move list cannot quote a puzzle in a
  // different set of pieces from the board it is describing.
  const { skinId: pieceSkinId } = usePieceSkin()

  const [hovered, setHovered] = useState(false)
  if (!row) return <span aria-hidden="true" />

  const { entry } = row
  // chess.js names the piece and the side apart — piece "q", color "w" — and the
  // images are filed by both at once: wQ.svg. Joined here rather than in the entry,
  // so the list keeps chess.js's own shape and this is the one place that has to
  // know how a figurine is filed.
  const code = `${entry.color}${entry.piece}`
  const current = row.ply === activePly

  return (
    <div
      dir="ltr"
      role="button"
      tabIndex={0}
      aria-current={current ? 'true' : undefined}
      onClick={() => onGoTo(row.ply)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onGoTo(row.ply)
        }
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      data-testid={`puzzle-move-row-${row.ply}`}
      className={[
        'flex cursor-pointer items-center gap-1.5 rounded-[3px] px-2 py-[3px] text-sm leading-6 transition-colors',
        current || hovered
          ? 'bg-[#403d39] text-[#f0f0f0]'
          : 'text-[#b9b5ae] hover:bg-[#403d39] hover:text-[#f0f0f0]',
      ].join(' ')}
    >
      <img
        src={pieceImagePath(pieceSkinId, pieceFileName(code))}
        alt=""
        aria-hidden="true"
        className="h-[18px] w-[18px] shrink-0"
        style={
          code.startsWith('b')
            ? {
                // The dark set is black ink on a dark square, so on a dark panel it
                // needs the same thin light outline chess.com gives it.
                filter:
                  'drop-shadow(-0.5px -0.5px 0 white) drop-shadow(0.5px -0.5px 0 white) drop-shadow(-0.5px 0.5px 0 white) drop-shadow(0.5px 0.5px 0 white)',
              }
            : undefined
        }
      />
      <span className="font-semibold">{entry.san}</span>
    </div>
  )
}

/**
 * The width the board column is held to.
 *
 * As wide as the window allows and no wider, with the window height as the limit
 * rather than a fixed pixel width, because the board is square and on a phone held
 * sideways the height is what bounds it. The 140px allowance is the one the game room
 * uses, for the same reason: the chrome around the board has to stay on screen.
 * `dvh` rather than `vh` so a phone's collapsing browser bars are not counted twice.
 *
 * There was a `52rem` cap from `lg` up as well, on the argument that a viewport unit is
 * measured in the window, so a board held to one keeps its size on screen while the
 * browser's zoom scales everything else around it — the board was the one thing on the
 * page that Ctrl-plus did not touch. That is true, and it is why the cap was there, but
 * it also stopped the board growing at 832px, so on any monitor with room to spare this
 * tab's board was visibly smaller than the same board in the game room beside it — and
 * that is the one comparison a player actually makes. The height bound is the room's own
 * bound, so the two are the same size in the same window now, and the height guard comes
 * back with it: on a desktop window too short for the board, the page scrolls rather than
 * the board shrinking, which is what every fixed-size board on the web does.
 *
 * On the board column rather than on the tab, because from `lg` up the tab is two
 * columns: capping the whole of it would squeeze the move list's column to whatever
 * was left over instead of giving it its own width.
 */
const BOARD_COLUMN_CLASS = 'max-w-[min(100%,calc(100dvh-140px))]'



function toUci(from: string, to: string, promotion?: string): string {
  return `${from}${to}${promotion ?? ''}`
}

interface PuzzleContentProps {
  /**
   * The signed-in player's permanent rating key, or null for a guest. This is the
   * same identity the online Elo uses, so one account has one puzzle history
   * across devices. A guest falls back to their browser's own id.
   */
  ratingKey?: string | null
  /**
   * The name to put on the player row at the foot of the page: the account's own
   * name, or the guest name this browser was given. Held here rather than read
   * from storage so the row is the same string the rest of the site shows.
   */
  playerName?: string
  /**
   * How the intro's exits leave the puzzles. In-page tab switching is state the
   * page owns, not a route it watches, so a soft push of an address is silent —
   * the door has to ring the page's own bell. The page hands this in; the router
   * stands in if no bell was given.
   */
  onLeave?: () => void
}

export function PuzzleContent({
  ratingKey = null,
  playerName = 'مهمان',
  onLeave,
}: PuzzleContentProps) {
  const { skinId: pieceSkinId, setSkinId: setPieceSkinId } = usePieceSkin()
  // The board's colours, from the same browser preference ChessBoard paints with: a
  // pick made in the strip's panel is live under the popover and remembered by the
  // room, because the preference belongs to the browser rather than to the page.
  const { skinId: boardSkinId, setSkinId: setBoardSkinId } = useBoardSkin()
  // The scheme the board is actually drawn with, so the piece previews sit on its
  // real squares. Falls back rather than throwing, the way the room resolves it.
  const activeBoardSkin =
    BOARD_SKINS.find((skin) => skin.id === boardSkinId) ??
    BOARD_SKINS.find((skin) => skin.id === DEFAULT_BOARD_SKIN_ID) ??
    BOARD_SKINS[0]!
  /** Whether the solver has asked for the puzzle's own settings, by way of the cog. */
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  // One section at a time inside the panel, as the room's GameSettingsPanel folds its
  // own: a second choice folding the first keeps the panel the height of the thing
  // the reader is looking at.
  const [settingsSection, setSettingsSection] = useState<'level' | 'board' | 'piece' | null>(null)
  const closeSettings = useCallback(() => {
    setIsSettingsOpen(false)
  }, [])
  // The cog is drawn twice — once in the phone's strip, once in the desktop row —
  // and only one copy is on screen, so both count as inside for the dismissal.
  // The ref the hook makes guards the desktop copy; the phone's carries its own.
  const mobileSettingsRef = useRef<HTMLDivElement>(null)
  // The panel itself is another inside: it now opens under the solver's row, away
  // from the cog, so a click on a board or piece skin must not read as a click
  // outside and shut the panel the reader is using.
  const settingsBodyRef = useRef<HTMLElement>(null)
  const extraSettingsRefs = useMemo(
    () => [mobileSettingsRef, settingsBodyRef],
    [mobileSettingsRef]
  )
  // Closed by a tap anywhere outside the cog or its panel, and by Escape — the same
  // behaviour the room's pickers carry, so the panel reads as site chrome.
  const settingsPanelRef = useDismissOnOutside(isSettingsOpen, closeSettings, extraSettingsRefs)
  const [database, setDatabase] = useState<PuzzleDatabase | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  /**
   * The level read back from storage, so a solver who answered the start question
   * once never sees the question again, and the difficulty row already says what
   * they chose on the first render that could show it.
   */
  const [difficultyId, setDifficultyId] = useState<PuzzleDifficultyId>(
    () => readPuzzleStartLevel(ratingKey) ?? 'all'
  )
  /**
   * The public catalogue or the puzzles cut from this player's own games.
   *
   * Kept apart from the difficulty id on purpose: the bands describe the public
   * catalogue, and a personal puzzle is already at the level of the game it came
   * from.
   */
  const [mode, setMode] = useState<'catalog' | 'mine'>('catalog')
  const [myPuzzles, setMyPuzzles] = useState<MyPuzzleStateResponse | null>(null)
  const [myPuzzlesSettled, setMyPuzzlesSettled] = useState(false)
  /**
   * Whether the start question has been answered. `difficultyId` alone cannot say
   * it: the fallback for a browser that was never asked is also 'all', and the
   * two are different facts — one is a choice, the other a silence.
   */
  const [startLevelAnswered, setStartLevelAnswered] = useState(
    () => readPuzzleStartLevel(ratingKey) !== null
  )
  /** Stops a late identity change from undoing a choice made in this mount. */
  const startLevelAnsweredHere = useRef(false)

  /**
   * Read the answer again when the identity arrives or changes.
   *
   * The signed-in rating key is fetched after the first render, so the mount can
   * begin as the guest this browser used to be. Without this second read the
   * question would be settled by the guest's answer and the account that has just
   * signed in would never be asked.
   */
  useEffect(() => {
    if (startLevelAnsweredHere.current) return
    const stored = readPuzzleStartLevel(ratingKey)
    setStartLevelAnswered(stored !== null)
    if (stored) setDifficultyId(stored)
  }, [ratingKey])

  const [puzzleId, setPuzzleId] = useState<string | null>(null)
  /**
   * The puzzle a reload must put back. Selection is a throw of the dice over the
   * unplayed catalogue, which is why the same refresh serves a different board
   * every time: the only thread the tab can pick back up is one it wrote down.
   *
   * Read from storage once the tab has worked out whose player it is serving,
   * and dropped the moment the player moves on to a different puzzle — solved,
   * revealed or skipped — because from then on selection itself is the thread.
   * Kept apart from `puzzleId` so the selection over it stays a simple read of
   * the player rather than of whatever happens to be on the board.
   */
  const [stickyPuzzleId, setStickyPuzzleId] = useState<string | null>(null)
  /**
   * False until storage has been read for this player. Governs the write side
   * only: without it the first render would save its blank slate over exactly
   * the record the restore has yet to read.
   */
  const [puzzleSessionLoaded, setPuzzleSessionLoaded] = useState(false)
  const [appliedCount, setAppliedCount] = useState(1)
  /**
   * How far this puzzle has been walked, and the moves of the game it was cut from.
   *
   * Both are keyed by the puzzle they belong to, and read back only when the
   * puzzle on the board is that one. The tab is handed its next puzzle in a render
   * that happens before any effect has run, and a puzzle's line replayed from the
   * opening array is not the next puzzle's line replayed from its own position:
   * reading these as belonging to whichever puzzle is on the board is what keeps
   * that one render from trying to play one game's moves on another's position.
   */
  const [furthest, setFurthest] = useState<{ puzzleId: string | null; ply: number }>({
    puzzleId: null,
    ply: 1,
  })
  const [status, setStatus] = useState<PuzzleStatus>('loading')
  const [feedback, setFeedback] = useState<string | null>(null)
  // False until the player closes the solved dialog. Reset on every win, so each
  // puzzle solved after a dismissed one opens it again.
  const [winModalDismissed, setWinModalDismissed] = useState(false)
  const showWinModal = status === 'won' && !winModalDismissed
  const [helpOpen, setHelpOpen] = useState(false)
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null)
  const [moveTargets, setMoveTargets] = useState<Square[]>([])
  const [hintSquares, setHintSquares] = useState<Square[]>([])
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null)
  const [revealed, setRevealed] = useState<string[]>([])
  // Squares of a rejected attempt, shown in red until the flash expires.
  const [incorrectMove, setIncorrectMove] = useState<{ from: Square; to: Square } | null>(null)
  /**
   * Session counters shown in the header. Mistakes and skips are lifetime totals
   * for the tab, not per-puzzle: a rejected move or a puzzle passed over stays on
   * the board long after the next one is served, so the number only ever grows.
   */
  const [stats, setStats] = useState({
    solved: 0,
    failed: 0,
    skipped: 0,
    mistakes: 0,
    streak: 0,
    bestStreak: 0,
  })

  /**
   * This player's puzzle rating, kept apart from the online Elo. It decides which
   * puzzles are served, so it is state the tab owns rather than a number derived
   * from the puzzle being shown.
   */
  const [playerRating, setPlayerRating] = useState(FALLBACK_PLAYER_RATING)
  const [ratingProvisional, setRatingProvisional] = useState(true)
  /** Ids already served to this player. The reason a repeat is never offered. */
  const [seenIds, setSeenIds] = useState<ReadonlySet<string>>(new Set())
  /** The rating window the last selection searched, shown to the player. */
  const [servedWindow, setServedWindow] = useState(() => ratingWindow(FALLBACK_PLAYER_RATING))
  /** Whether a hint was taken on the puzzle currently on the board. */
  const [hintUsed, setHintUsed] = useState(false)
  /**
   * False until the rating and history above have loaded or failed.
   *
   * The tab shows nothing until this is true. Serving early would be serving
   * blind: at a fixed default rating rather than the player's own, and with an
   * empty history rather than the puzzles they have already beaten.
   */
  const [playerStateSettled, setPlayerStateSettled] = useState(false)

  /**
   * The moves of the game this puzzle was cut from, from the opening array to the
   * puzzle's own position, in UCI.
   *
   * Empty until somebody asks for the start of the game, because it is not part of
   * the catalogue and most solvers never go looking for it. Once it is here the
   * whole thing is one line: the game's moves, then the puzzle's, and the board can
   * be walked back to the opening position and forward again through either half.
   */
  const [gameHistory, setGameHistory] = useState<{ puzzleId: string | null; moves: string[] }>({
    puzzleId: null,
    moves: [],
  })
  /**
   * How the search for those moves went, which the tab has to say out loud: a game
   * from years of public play is often gone, and a puzzle with no rewindable past
   * should say so once rather than fail quietly every time the button is pressed.
   */
  const [gameHistoryStatus, setGameHistoryStatus] = useState<GameHistoryStatus>('idle')

  const replyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Steps the move list on its own, while the ▶ control is playing. */
  const autoplayTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  const [isAutoplaying, setIsAutoplaying] = useState(false)

  useEffect(() => {
    let cancelled = false
    import('@/data/puzzles.json')
      .then((module) => {
        if (cancelled) return
        setDatabase(module.default as PuzzleDatabase)
        // Not 'playing' yet: the rating and history decide which puzzle is right,
        // and both are still in flight. The board stays on the loading state until
        // playerStateSettled says otherwise.
        setStatus('ready')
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

  useEffect(() => {
    if (autoplayTimer.current) clearInterval(autoplayTimer.current)
  }, [])

  // The high-water mark only ever rises, and only because the board got there.
  // Written for whichever puzzle is on the board, so a walk back cannot lower it.
  useEffect(() => {
    if (!puzzleId) return
    setFurthest((previous) =>
      previous.puzzleId === puzzleId && previous.ply >= appliedCount
        ? previous
        : { puzzleId, ply: Math.max(previous.puzzleId === puzzleId ? previous.ply : 0, appliedCount) }
    )
  }, [appliedCount, puzzleId])

  /**
   * Stop the move list walking itself forward.
   *
   * Separate from clearing the reply timer because the two are independent: a
   * review being stepped through has no opponent move pending, and a reply
   * landing has no reason to stop a review.
   */
  const stopAutoplay = useCallback(() => {
    if (autoplayTimer.current) {
      clearInterval(autoplayTimer.current)
      autoplayTimer.current = null
    }
    setIsAutoplaying(false)
  }, [])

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

  /**
   * Load the player's puzzle rating and their played history.
   *
   * Nothing is served until this settles, and that wait is the whole point. A
   * puzzle chosen before the history arrives is chosen blind: a returning player
   * would be handed puzzles they had already played, and the rating used to pick
   * it would be the default rather than theirs. So the tab holds on the loading
   * state for this request as well as for the catalogue.
   *
   * A failure still settles. Without a database the tab falls back to the Lichess
   * starting rating and an empty history, which means puzzles are served at a
   * fixed level and the no-repeat rule does not survive a reload. That is a
   * degraded mode, not a broken one, so it must not leave the player staring at a
   * spinner.
   */
  useEffect(() => {
    let cancelled = false
    const playerKey = buildPlayerIdentity(ratingKey)
    void (async () => {
      try {
        const payload = await fetchPuzzleState(playerKey)
        if (cancelled) return
        setPlayerRating(payload.rating.rating)
        setRatingProvisional(payload.rating.provisional)
        // Merged, not replaced, in case anything was served while this was in
        // flight. Assigning the server's list outright would discard that.
        setSeenIds((previous) => {
          if (previous.size === 0) return new Set(payload.seenIds)
          const merged = new Set(payload.seenIds)
          for (const id of previous) merged.add(id)
          return merged
        })
      } catch {
        // Ratings are optional; the defaults above already say what to do.
      } finally {
        if (!cancelled) setPlayerStateSettled(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [ratingKey])

  useEffect(() => {
    let cancelled = false
    setMyPuzzlesSettled(false)
    const playerKey = buildPlayerIdentity(ratingKey)
    void (async () => {
      try {
        const payload = await fetchMyPuzzles(playerKey)
        if (!cancelled) setMyPuzzles(payload)
      } catch {
        if (!cancelled) {
          setMyPuzzles({ count: 0, unlocked: false, persisted: false, puzzles: [] })
        }
      } finally {
        if (!cancelled) setMyPuzzlesSettled(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [ratingKey])

  /**
   * Pick up where the last session left off.
   *
   * Counter rows that reset on every reload tell a player nothing, and a fresh
   * throw of the dice over the unplayed catalogue makes the puzzle they were
   * staring at unfindable — with no way back to it once the number has changed.
   * Both come back here. Only an unfinished puzzle is held on the board: when
   * it had been finished the stored record exists solely for the counters, and
   * the next puzzle should be a fresh selection, which is what the server's own
   * seenIds already steer it away from.
   */
  useEffect(() => {
    let cancelled = false
    const playerKey = buildPlayerIdentity(ratingKey)
    const storageKey = `chilli-puzzle-session:${playerKey}`
    const stored = readStoredPuzzleSession(window.localStorage.getItem(storageKey))
    if (cancelled) return
    setStickyPuzzleId(stored && !stored.finished && stored.puzzleId ? stored.puzzleId : null)
    if (stored) setStats(stored.stats)
    setPuzzleSessionLoaded(true)
    return () => {
      cancelled = true
    }
  }, [ratingKey])

  /**
   * Write the session down as it happens.
   *
   * Storage is the only record for them, despite the server keeping the rating:
   * serving history and counters answer different questions and the server has
   * only been told one of them.
   */
  useEffect(() => {
    if (!puzzleSessionLoaded) return
    const storageKey = `chilli-puzzle-session:${buildPlayerIdentity(ratingKey)}`
    const record: StoredPuzzleSession = {
      puzzleId,
      finished: status === 'won' || status === 'revealed',
      stats,
    }
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(record))
    } catch {
      // Quota or private mode takes the memory away; the tab keeps playing.
    }
  }, [ratingKey, puzzleSessionLoaded, puzzleId, status, stats])

  /**
   * The catalogue reduced to what selection needs. Held as a Set of ids as well so
   * the seen-check is O(1) rather than a scan of 3000 entries per puzzle.
   */
  const catalogue = useMemo(
    () =>
      (database?.puzzles ?? []).map((puzzle) => ({
        id: puzzle.id,
        rating: puzzle.rating,
      })),
    [database]
  )

  /** Personal puzzles in the shape the board and move list already draw. */
  const personalPuzzles = useMemo<Puzzle[]>(
    () =>
      (myPuzzles?.puzzles ?? []).map((puzzle) => ({
        id: puzzle.id,
        fen: puzzle.fen,
        moves: puzzle.moves,
        rating: puzzle.rating,
        ratingDeviation: puzzle.ratingDeviation,
        solverColor: puzzle.solverColor,
        themes: puzzle.themes,
        gameUrl: puzzle.gameUrl ?? '',
      })),
    [myPuzzles]
  )

  const activePuzzles = useMemo(
    () => (mode === 'mine' ? personalPuzzles : database?.puzzles ?? []),
    [mode, personalPuzzles, database]
  )
  const activeCatalogue = useMemo(
    () =>
      activePuzzles.map((puzzle) => ({
        id: puzzle.id,
        rating: puzzle.rating,
      })),
    [activePuzzles]
  )

  /**
   * Choose the puzzle to show, from the ones this player has not seen, inside the
   * window their rating puts them in.
   *
   * Recomputed whenever the rating, the difficulty or the history changes rather
   * than stored as an index, because all three decide what "next" means: a solve
   * moves the rating, so the very next puzzle should come from the new level.
   *
   * Deliberately not told which puzzle is on the board. Selection has to be a
   * function of the player and not of the frame, or every puzzle served would
   * immediately disqualify itself and the tab could never settle on one.
   */
  const selection = useMemo(() => {
    // The puzzle held over from the last session is served as selection's own
    // answer, not alongside it: everything downstream — the board's gate, the
    // serving window — reads this object, and a second thread for it would leave
    // the gate comparing two answers that disagree. Once dropped, selection is
    // the ordinary throw of the dice again.
    const held = stickyPuzzleId
      ? activeCatalogue.find((entry) => entry.id === stickyPuzzleId) ?? null
      : null
    if (held) {
      return {
        puzzle: held,
        window: ratingWindow(playerRating),
        exhausted: false,
        available: activeCatalogue.length,
      }
    }
    if (mode === 'mine') {
      return selectPersonalPuzzle({
        catalogue: activeCatalogue,
        playedIds: seenIds,
        rating: playerRating,
      })
    }
    return selectPuzzle({
      catalogue: activeCatalogue,
      playedIds: seenIds,
      difficulty: difficultyId,
      rating: playerRating,
    })
  }, [stickyPuzzleId, activeCatalogue, seenIds, difficultyId, playerRating, mode])

  const puzzle = useMemo(() => {
    if (!puzzleId) return null
    return activePuzzles.find((entry) => entry.id === puzzleId) ?? null
  }, [activePuzzles, puzzleId])

  /**
   * The game's moves, read only for the puzzle they belong to.
   *
   * The tab is given its next puzzle in a render that happens before any effect
   * has had a chance to clear the last one's state, and the moves of one game
   * replayed from the opening array are not the next puzzle's line replayed from
   * its own position. Reading these as belonging to whichever puzzle is on the
   * board is what keeps that one render from playing the wrong game.
   */
  const gameMoves = gameHistory.puzzleId === puzzle?.id ? gameHistory.moves : NO_MOVES
  const gameHistoryForPuzzle =
    gameHistory.puzzleId === puzzle?.id ? gameHistoryStatus : 'idle'

  /**
   * How far the line has been walked, for the same reason: the next puzzle starts
   * at one move in, not wherever the last one was left.
   */
  const furthestPly = furthest.puzzleId === puzzle?.id ? furthest.ply : 1

  /**
   * Put the selected puzzle on the board.
   *
   * Only while the tab is 'ready'. A solve moves the rating, which changes what
   * selection picks, and without this gate the board would swap the instant a
   * puzzle was finished, taking the solved position and its result away before
   * the player had looked at it. Holding the finished board until they ask for
   * the next one is the whole reason 'ready' exists.
   */
  useEffect(() => {
    if (status !== 'ready') return
    const settled = selection.puzzle
    if (!settled) return
    if (settled.id === puzzleId) {
      // Two different situations end here, and only one of them needs doing
      // anything. Normally the board already shows the right puzzle and this is
      // just the effect noticing; and when the player has played everything within
      // reach, the repeat it rolled is allowed to be the one still on the board.
      // In that last case the player asked to move on, so the repeat is re-rolled
      // with the current puzzle ruled out: a repeat is a fallback, not a way to be
      // stuck on the one puzzle in reach.
      if (!selection.exhausted) return
      const rerolled = mode === 'mine'
        ? selectPersonalPuzzle({
            catalogue: activeCatalogue,
            playedIds: seenIds,
            rating: playerRating,
            avoidIds: new Set([puzzleId]),
          })
        : selectPuzzle({
            catalogue: activeCatalogue,
            playedIds: seenIds,
            difficulty: difficultyId,
            rating: playerRating,
            avoidIds: new Set([puzzleId]),
          })
      if (!rerolled.puzzle || rerolled.puzzle.id === puzzleId) return
      setPuzzleId(rerolled.puzzle.id)
      setServedWindow(rerolled.window)
      return
    }
    setPuzzleId(settled.id)
    setServedWindow(selection.window)
  }, [selection, puzzleId, status, activeCatalogue, seenIds, difficultyId, playerRating, mode])

  /**
   * The game's own moves, then the puzzle's: one line the board can be walked
   * along, with the puzzle's own position sitting at the seam between the two.
   */
  const fullLine = useMemo(
    () => (gameMoves.length === 0 && puzzle ? puzzle.moves : [...gameMoves, ...(puzzle?.moves ?? [])]),
    [gameMoves, puzzle]
  )

  /**
   * Where the puzzle begins within that line, which is also where the solver's
   * turns start counting from. Zero until the game's moves have been fetched, in
   * which case the line is the puzzle's alone and the position it starts from is
   * the opening ply of the board.
   */
  const puzzleOffset = gameMoves.length

  /**
   * The position after `count` half-moves, played out from the start of whatever
   * the line begins with: the opening array when the game's moves are here, the
   * puzzle's own position when they are not.
   */
  const positionAt = useCallback(
    (count: number): Chess | null => {
      if (!puzzle) return null
      const instance = gameMoves.length === 0 ? new Chess(puzzle.fen) : new Chess()
      for (let i = 0; i < count && i < fullLine.length; i += 1) {
        instance.move(fullLine[i])
      }
      return instance
    },
    [puzzle, fullLine, gameMoves.length]
  )

  const chess = useMemo(() => positionAt(appliedCount), [positionAt, appliedCount])

  /** The first `count` moves of the line, in the shape the move list draws. */
  const movesUpTo = useCallback(
    (count: number): Array<PuzzleMoveEntry> => {
      if (!puzzle) return []
      const instance = gameMoves.length === 0 ? new Chess(puzzle.fen) : new Chess()
      const entries: Array<PuzzleMoveEntry> = []
      for (let i = 0; i < count && i < fullLine.length; i += 1) {
        const move = instance.move(fullLine[i])
        if (!move) break
        entries.push({ san: move.san, color: move.color, uci: fullLine[i], piece: move.piece })
      }
      return entries
    },
    [puzzle, fullLine, gameMoves.length]
  )

  /**
   * The whole solution, played out. Shown instead of what has been played once the
   * answer has been revealed, since by then the board is walking through all of it.
   */
  const solutionHistory = useMemo(
    () => movesUpTo(puzzleOffset + (puzzle?.moves.length ?? 0)),
    [movesUpTo, puzzleOffset, puzzle]
  )

  const lastMove = useMemo(() => {
    if (!chess || appliedCount === 0) return null
    const verbose = chess.history({ verbose: true })
    const last = verbose[verbose.length - 1]
    if (!last) return null
    return { from: last.from, to: last.to, san: last.san }
  }, [chess, appliedCount])

  /**
   * The move last landed on the board, as a piece still in flight.
   *
   * One animation plays when the puzzle is served — the opponent's opening move,
   * which the position already contains: without it the board arrives with a piece
   * standing somewhere it evidently did not begin, and a solver can only guess what
   * happened where they were about to decide what to do. Walked plies and the
   * opponent's replied move run the same way.
   *
   * Keyed on the move itself rather than set on every apostrophe of state: the game
   * history arriving renumbers the plies in flight, rebuilds the board's position
   * object and leaves the same move on top — and a board that replays a slide that
   * was already seen is not describing a move, it is complaining.
   */
  const [moveAnimation, setMoveAnimation] = useState<{
    from: Square
    to: Square
    piece: PieceCode
  } | null>(null)
  const animatedRef = useRef<string | null>(null)
  // A layout effect, not a passive one. The position and the flight must reach the
  // browser in the same paint: with a passive effect the FEN lands first and the
  // board paints the piece standing on its destination, and only one frame later
  // does the animation arrive and pull it back to the square it left — which reads
  // as a flicker before every move. Before paint, the destination's piece is held
  // out of the grid on the very first draw and the copy slides instead.
  useLayoutEffect(() => {
    const verbose = chess?.history({ verbose: true }) ?? []
    const last = verbose[verbose.length - 1]
    if (!last) {
      animatedRef.current = null
      setMoveAnimation(null)
      return
    }
    const key = `${last.from}${last.to}${last.color}${last.piece}`
    if (animatedRef.current === key) return
    animatedRef.current = key
    setMoveAnimation({
      from: last.from as Square,
      to: last.to as Square,
      piece: `${last.color}${last.piece}` as PieceCode,
    })
  }, [chess])

  /**
   * The sound of the move the puzzle arrived on — the opponent's opening move,
   * which the solver never made and can only see in the slide.
   *
   * Played only once the board is actually on screen. Selection settles a puzzle
   * before the player's rating arrives, and that first pick is replaced while the
   * loading state is still up; sounding it would put two moves at the start, one
   * of them for a position nobody saw. The gate is the same one the board is
   * behind, so this is the first frame the player could have seen the slide.
   */
  const openingSoundedRef = useRef<string | null>(null)
  useEffect(() => {
    if (status === 'loading' || !playerStateSettled || !chess || !puzzle) return
    if (selection.puzzle?.id !== puzzle.id) return
    if (appliedCount > 1) return
    if (openingSoundedRef.current === puzzle.id) return
    const verbose = chess.history({ verbose: true })
    const last = verbose[verbose.length - 1]
    if (!last) return
    openingSoundedRef.current = puzzle.id
    playMoveSound(last.san)
  }, [appliedCount, chess, playerStateSettled, puzzle, selection, status])

  const resetBoardState = useCallback(() => {
    setSelectedSquare(null)
    setMoveTargets([])
    setHintSquares([])
    setPendingPromotion(null)
  }, [])

  /**
   * Clear the board for whatever puzzle is next.
   *
   * Takes no index: the puzzle itself is chosen by the selection effect above,
   * which knows the player's rating and what they have already played. Changing
   * difficulty or finishing a puzzle both change what "next" means, so both end
   * up here.
   */
  const goToNextPuzzle = useCallback(() => {
    clearReplyTimer()
    clearFlashTimer()
    stopAutoplay()
    resetBoardState()
    animatedRef.current = null
    setMoveAnimation(null)
    setAppliedCount(1)
    setFurthest({ puzzleId: null, ply: 1 })
    // The held puzzle has had its turn: the player asked for the next one, so
    // selection — not what storage wrote down last time — decides the board.
    setStickyPuzzleId(null)
    // 'ready', not 'playing': the board becomes playable once the player's own
    // rating and history are in. The effect below makes that transition, so a
    // difficulty change cannot skip the wait.
    setStatus('ready')
    setFeedback(null)
    setWinModalDismissed(false)
    setRevealed([])
    setIncorrectMove(null)
    setHintUsed(false)
  }, [clearReplyTimer, clearFlashTimer, stopAutoplay, resetBoardState])

  // The gate opening. Derived rather than set by whoever loads the data, so it
  // cannot be bypassed by a path that happens to set 'playing' directly.
  //
  // Requires the board to be showing the puzzle selection actually chose, not just
  // any puzzle. Moving on sets 'ready' and lets the old board stand, disabled,
  // until the new puzzle arrives; without this the previous puzzle would be live
  // for the frame in between and its clicks would be accepted.
  useEffect(() => {
    if (status !== 'ready' || !playerStateSettled) return
    if (!selection.puzzle || puzzle?.id !== selection.puzzle.id) return
    setStatus('playing')
  }, [status, playerStateSettled, puzzle, selection])

  // A difficulty change resets the board: the puzzle on it may not even be in the
  // new band any more. The next puzzle arrives from the selection effect.
  //
  // The first run is the mount, not a change — and without skipping it this
  // effect would clear the puzzle the session restore had just written back,
  // which is exactly the run where holding the board matters most.
  const difficultyInitialized = useRef(false)
  useEffect(() => {
    if (!difficultyInitialized.current) {
      difficultyInitialized.current = true
      return
    }
    goToNextPuzzle()
  }, [difficultyId, goToNextPuzzle])

  const modeInitialized = useRef(false)
  useEffect(() => {
    if (!modeInitialized.current) {
      modeInitialized.current = true
      return
    }
    goToNextPuzzle()
  }, [mode, goToNextPuzzle])

  const registerResult = useCallback((solved: boolean) => {
    setStats((previous) => {
      const streak = solved ? previous.streak + 1 : 0
      return {
        ...previous,
        solved: previous.solved + (solved ? 1 : 0),
        failed: previous.failed + (solved ? 0 : 1),
        streak,
        bestStreak: Math.max(previous.bestStreak, streak),
      }
    })
  }, [])

  /**
   * Mark a puzzle as played and send the result to the server.
   *
   * Two things happen here and they are independent on purpose:
   *
   *  - the id goes into `seenIds` straight away, so selection cannot offer the
   *    same puzzle again even before the server has answered. This is the
   *    no-repeat guarantee, and it must not depend on a network round trip.
   *  - the server recomputes the rating authoritatively and answers with the new
   *    number. Only then is the displayed rating changed, because a local guess
   *    that disagreed with the server would leave the player looking at a rating
   *    nobody else sees.
   *
   * A failed request is not retried and not surfaced: the puzzle is still marked
   * as seen, so the tab keeps its promise not to repeat, and the rating simply
   * stays where it was.
   */
  const recordOutcome = useCallback(
    (solved: boolean) => {
      const current = puzzle
      if (!current) return
      setSeenIds((previous) => {
        const next = new Set(previous)
        next.add(current.id)
        return next
      })

      void (async () => {
        try {
          const payload = await submitPuzzleAttempt({
            playerKey: buildPlayerIdentity(ratingKey),
            puzzleId: current.id,
            solved,
            // Chess.com's rule: a hint means the solver did not find the move, so
            // the attempt is scored as a miss even when the puzzle is then solved.
            hintUsed,
          })
          const result = payload.result
          if (!result) return
          setPlayerRating(result.rating)
          if (typeof result.provisional === 'boolean') setRatingProvisional(result.provisional)
        } catch {
          // Ratings are optional; the tab keeps playing.
        }
      })()
    },
    [puzzle, ratingKey, hintUsed]
  )

  const solverColor = puzzle ? puzzle.solverColor : 'w'
  const perspective: PlayerColor = solverColor === 'w' ? 'white' : 'black'
  /** How far the board is into the puzzle itself, past the game's own moves. */
  const puzzlePly = appliedCount - puzzleOffset
  /**
   * Whose turn it is on the board.
   *
   * Counted from the puzzle, not from the line: the game's moves are somebody
   * else's game, and the solver's first turn is the puzzle's own second half-move.
   * Before the puzzle even begins it is not the solver's turn at all, which is what
   * makes the opening position and everything before it a place the board can be
   * sent but not played from.
   */
  const isSolverTurn = puzzlePly > 0 && puzzlePly % 2 === 1
  const expectedUci =
    puzzle && isSolverTurn && puzzlePly < puzzle.moves.length ? puzzle.moves[puzzlePly] : null

  const playOpponentReply = useCallback(
    (countAfterSolverMove: number, replySan: string) => {
      clearReplyTimer()
      replyTimer.current = setTimeout(() => {
        replyTimer.current = null
        playMoveSound(replySan)
        setAppliedCount(countAfterSolverMove + 1)
      }, 520)
    },
    [clearReplyTimer]
  )

  const completePuzzle = useCallback(() => {
    registerResult(true)
    recordOutcome(true)
    setStatus('won')
    setFeedback('آفرین! این پازل را حل کردید.')
    setWinModalDismissed(false)
    resetBoardState()
  }, [registerResult, recordOutcome, resetBoardState])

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
    // A move of their own ends the walk-through: from here the board belongs to
    // the solver, not to the timer.
    stopAutoplay()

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
      // its own; the red flash is the whole of the answer. There is nothing to say
      // about a move that did not happen: the piece is back where it was and the
      // solver has another go, and a sentence under the board would only be read
      // once they have already understood both. The player keeps playing and the
      // streak is untouched.
      flagIncorrectMove(played.from, played.to)
      setStats((previous) => ({ ...previous, mistakes: previous.mistakes + 1 }))
      setFeedback(null)
      resetBoardState()
      return
    }

    // Correct: advancing appliedCount rebuilds `chess` from the puzzle FEN.
    clearFlashTimer()
    setIncorrectMove(null)
    resetBoardState()
    setFeedback('درست!')

    if (nextCount - puzzleOffset >= puzzle.moves.length) {
      setAppliedCount(nextCount)
      // The puzzle's last move is the solver's, so this is the one that ends the
      // attempt. A mating finish keeps its own sound; every other finish is a win.
      playSound(played.san.includes('#') ? 'checkmate' : 'win-draw')
      completePuzzle()
      return
    }

    playMoveSound(played.san)
    setAppliedCount(nextCount)
    const replyUci = puzzle.moves[nextCount - puzzleOffset]
    let replySan = ''
    if (replyUci) {
      try {
        const replyBoard = new Chess(probe.fen())
        const reply = replyBoard.move({
          from: replyUci.slice(0, 2),
          to: replyUci.slice(2, 4),
          promotion: (replyUci.slice(4, 5) || undefined) as PromotionPiece | undefined,
        })
        replySan = reply?.san ?? ''
      } catch {
        // A line this board cannot replay says nothing worth sounding; the puzzle
        // itself is the route that reports a broken line.
      }
    }
    playOpponentReply(nextCount, replySan)
  }

  const handlePromotionChoice = (promotion: PromotionPiece) => {
    if (!pendingPromotion) return
    attemptMove({ from: pendingPromotion.from, to: pendingPromotion.to, promotion })
  }

  const handleHint = () => {
    if (!expectedUci || status !== 'playing') return
    setHintSquares([expectedUci.slice(0, 2) as Square])
    setHintUsed(true)
    setFeedback('مهره‌ای که باید حرکت کند مشخص شد.')
    playSound('puzzle-hint')
  }

  const handleShowSolution = () => {
    if (!puzzle || status !== 'playing') return
    clearReplyTimer()
    clearFlashTimer()
    setIncorrectMove(null)
    playSound('puzzle-solution')
    registerResult(false)
    recordOutcome(false)
    setStatus('revealed')
    // Nothing is said here. "امتیاز شما کم شد" was the word that sent the question:
    // it does not say how much, or that the amount depends on how strong the puzzle
    // was, or that skipping and hinting are two other ways of losing rating. The
    // rules are in the ? under the board, where they can be read rather than
    // announced.
    setFeedback(null)
    resetBoardState()

    // Reveal the remaining line one move at a time.
    const remaining = puzzle.moves.slice(puzzlePly)
    if (remaining.length === 0) {
      setRevealed(puzzle.moves)
      setAppliedCount(puzzleOffset + puzzle.moves.length)
      return
    }
    let step = 0
    const advance = () => {
      step += 1
      if (step >= remaining.length) {
        setRevealed(puzzle.moves)
        setAppliedCount(puzzleOffset + puzzle.moves.length)
        return
      }
      setAppliedCount(puzzleOffset + puzzlePly + step)
      replyTimer.current = setTimeout(advance, 420)
    }
    replyTimer.current = setTimeout(advance, 260)
  }

  /**
   * How far the move list can be walked.
   *
   * The low end is the start of the line: the opening array once the game's own
   * moves have been fetched, and the puzzle's position before that. The high end is
   * what has actually been played, so the board can never show a move the solver
   * has not made. Once the answer has been revealed the whole solution is fair
   * game, which is what makes the controls worth having at all.
   */
  const maxPly = revealed.length > 0 ? puzzleOffset + (puzzle?.moves.length ?? 0) : furthestPly

  /**
   * What the list shows: everything up to the furthest position reached, and the
   * whole solution once it has been given away.
   *
   * Up to the furthest position rather than up to the board, because a list is a
   * record of the game and not a view of the current move — walking the board back
   * to the opening array must not empty the list of the game that got it there.
   */
  const moveList = revealed.length > 0 ? solutionHistory : movesUpTo(maxPly)

  /**
   * The list, in order: every move that has been played, plus the positions that
   * are not moves of their own — where the line starts, and, once the game's moves
   * have been fetched, where the puzzle starts within it.
   *
   * Ordered by an interleaving key rather than by ply, because the puzzle's start is
   * the position the game's own last move arrives at, not a separate move: it goes
   * after that move and before the first one of the puzzle. And the two players in
   * the moves before it are the two players of somebody else's game, which is why
   * they are not labelled as this player's.
   */
  /**
   * Where the puzzle's last move put its piece, once the puzzle is solved: the square
   * the tick belongs on.
   *
   * Only while the board is standing on that move. The tick belongs to the move that
   * solved the puzzle, so walking the list back takes it off with the move it marks,
   * and walking forward to the end puts it back; an earlier position is not a solved
   * one, and a tick hanging over it says the wrong thing about the board in front of
   * the reader. The square itself is read off the solution rather than the FEN,
   * because the same final position can be reached without solving anything.
   */
  const solvedSquare = useMemo<Square | null>(() => {
    if (status !== 'won' || !puzzle?.moves.length) return null
    if (appliedCount < puzzleOffset + puzzle.moves.length) return null
    return puzzle.moves[puzzle.moves.length - 1].slice(-2) as Square
  }, [appliedCount, puzzle, puzzleOffset, status])

  /**
   * The list, in order: every move that has been played.
   *
   * Moves only, with no row standing in for the position before the first of them.
   * A row that is not a move has to be numbered like one to sit in the same column,
   * and "۰." reading as a move that was never played is worse than a list that
   * begins with the first move. Where the line starts is said by the board instead:
   * walking back with ◄ stops there, and ⏮ says "بازگشت به شروع بازی" on its title.
   */
  const listRows = useMemo(
    () =>
      moveList.map((entry, index) => {
        const ply = index + 1
        return { ply, entry, inPuzzle: ply > puzzleOffset }
      }),
    [moveList, puzzleOffset]
  )

  /**
   * The same rows, gathered into rounds of one move from each side.
   *
   * A round is a pair of plies, and the pairing is by parity rather than by side
   * because ply 1 is white's whatever game it came from: pairing every odd ply with
   * the even one after it keeps the two sides in their own columns even when the
   * puzzle was cut out of the middle of somebody else's game.
   */
  const listRounds = useMemo(
    () =>
      listRows.reduce<Array<{ number: number; mine?: (typeof listRows)[number]; theirs?: (typeof listRows)[number] }>>(
        (rounds, row) => {
          const number = Math.floor((row.ply - 1) / 2) + 1
          const found = rounds[number - 1] ?? (rounds[number - 1] = { number })
          if (row.entry.color === solverColor) found.mine = row
          else found.theirs = row
          return rounds
        },
        []
      ),
    [listRows, solverColor]
  )

  /** Put the board on the position after `ply` moves, from anywhere in the list. */
  const goToPly = useCallback(
    (ply: number) => {
      stopAutoplay()
      // The opponent's reply is still on its way to a position this jump has
      // already left, so it must not land after the board has moved on.
      clearReplyTimer()
      const target = Math.min(Math.max(ply, 0), Math.max(maxPly, 0))
      if (target !== appliedCount) {
        const entries = movesUpTo(target)
        const landed = entries[entries.length - 1]
        if (landed) playMoveSound(landed.san)
      }
      setAppliedCount(target)
    },
    [appliedCount, clearReplyTimer, maxPly, movesUpTo, stopAutoplay]
  )

  /**
   * Step the list forward on its own, restarting from the top if it is already at
   * the end — the same reading of ▶ the room's own control gives it.
   */
  const handleToggleAutoplay = () => {
    if (isAutoplaying) {
      stopAutoplay()
      return
    }
    if (maxPly < 1) return
    clearReplyTimer()
    let ply = appliedCount >= maxPly ? 0 : appliedCount
    if (ply !== appliedCount) setAppliedCount(ply)
    setIsAutoplaying(true)
    autoplayTimer.current = setInterval(() => {
      ply += 1
      const entries = movesUpTo(Math.min(ply, maxPly))
      const landed = entries[entries.length - 1]
      if (landed) playMoveSound(landed.san)
      if (ply >= maxPly) {
        stopAutoplay()
        setAppliedCount(maxPly)
        return
      }
      setAppliedCount(ply)
    }, 650)
  }

  /** Which puzzle is on the board, read by a request that may outlive it. */
  const currentPuzzleRef = useRef<string | null>(puzzleId)
  useEffect(() => {
    currentPuzzleRef.current = puzzleId
  }, [puzzleId])
  /** The last puzzle asked about, so no puzzle is ever asked about twice. */
  const requestedPuzzleRef = useRef<string | null>(null)

  /**
   * Fetch the moves of the game a puzzle was cut from.
   *
   * On its own rather than on a click, because the walk back is meant to be one
   * move at a time and a first press that merely starts a request reads as a button
   * that does nothing. Loaded while the solver is still reading the position, it is
   * normally there before they reach for the arrow.
   *
   * The puzzle's own plies are renumbered by however many moves arrive, so the board
   * does not move when they land: the same position, one numbering further out. A
   * game that is no longer available is a fact to state once, not an error to raise,
   * and the puzzle stays exactly as playable as it was.
   */
  const loadGameHistory = useCallback((target: Puzzle) => {
    if (requestedPuzzleRef.current === target.id) return
    requestedPuzzleRef.current = target.id

    // Personal puzzles have no provider game to walk back into. Say so once,
    // rather than asking a route that can only answer with an error.
    if (target.gameUrl.trim().length === 0) {
      setGameHistory({ puzzleId: target.id, moves: [] })
      setGameHistoryStatus('missing')
      return
    }

    setGameHistoryStatus('loading')
    void (async () => {
      let moves: string[] | null = null
      try {
        const params = new URLSearchParams({ gameUrl: target.gameUrl, fen: target.fen })
        const response = await fetch(`/api/puzzles/game-history?${params.toString()}`)
        if (response.ok) {
          const payload = (await response.json()) as { moves?: unknown }
          if (Array.isArray(payload?.moves)) moves = payload.moves as string[]
        }
      } catch {
        // The route is the one that can fail; a network error is a missing game.
        moves = null
      }
      // The player may have moved on to another puzzle while this was in flight,
      // and what came back belongs to the puzzle that was asked about.
      if (currentPuzzleRef.current !== target.id) return
      if (!moves) {
        setGameHistoryStatus('missing')
        return
      }
      const arrived = moves.length
      setGameHistory({ puzzleId: target.id, moves })
      setGameHistoryStatus('loaded')
      setFurthest((previous) => ({
        puzzleId: target.id,
        ply: Math.max((previous.puzzleId === target.id ? previous.ply : 0) + arrived, arrived + 1),
      }))
      setAppliedCount((count) => count + arrived)
    })()
  }, [])

  // Asked for the first time the player walks towards the past, which is the only
  // time it is worth asking for: someone who solves their puzzle and moves on has
  // no use for the game it was cut from, and a puzzle is served every few seconds.
  // Asked for here rather than on a press of its own so that press still moves the
  // board — it walks the puzzle's own moves while the request is in flight, and
  // carries on into the game as soon as the answer lands.
  const stepBack = useCallback(
    (ply: number) => {
      if (gameMoves.length === 0 && puzzle) loadGameHistory(puzzle)
      goToPly(ply)
    },
    [gameMoves.length, puzzle, loadGameHistory, goToPly]
  )

  /** The shortcut to the opening array, for a player who does not want 40 presses. */
  const handleGoToGameStart = () => stepBack(0)

  /**
   * The arrow keys walk the line, the way they walk a game on every video player.
   *
   * Left goes back and right goes forward because that is where the two buttons
   * either side of ▶ are: the row is right-to-left, so its first control sits at
   * the left of the screen and the one before it sits to that one's right, and the
   * keys follow the controls rather than the reading direction. The browser's own
   * back and forward chords are left alone — a modifier means that key is not
   * ours — and so is anything typed into a form, where an arrow belongs to the
   * field rather than to the board.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey) return
      const target = event.target as HTMLElement | null
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        stepBack(appliedCount - 1)
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        goToPly(appliedCount + 1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [appliedCount, goToPly, stepBack])

  /**
   * Move on without playing this one.
   *
   * The puzzle is marked as seen but nothing is sent to the server: it was
   * offered and declined, so it must not come back, but nothing was solved and
   * nothing was failed, so the rating has nothing to learn from it.
   */
  const handleSkip = () => {
    const current = puzzle
    if (!current) return
    setSeenIds((previous) => {
      const next = new Set(previous)
      next.add(current.id)
      return next
    })
    // Counted, but the streak is left alone: nothing was played, so nothing was
    // got wrong and nothing was got right.
    setStats((previous) => ({ ...previous, skipped: previous.skipped + 1 }))
    goToNextPuzzle()
  }

  // A mistake keeps `status` at 'playing', so the tone cannot be derived from
  // status alone: an active red flash means the last attempt was rejected.
  const feedbackTone: 'won' | 'error' | 'info' =
    status === 'won' ? 'won' : status === 'revealed' || incorrectMove ? 'error' : 'info'

  /**
   * Answer the question of what level a new solver is at.
   *
   * Written down rather than only set: the memory is what keeps every later
   * visit from asking again. The choice then flows through the ordinary
   * difficulty state, so the selection, the level select and the reset all read
   * the same answer instead of a second, quieter one.
   */
  const handleStartLevelPick = (id: PuzzleDifficultyId) => {
    startLevelAnsweredHere.current = true
    setStartLevelAnswered(true)
    setDifficultyId(id)
    writePuzzleStartLevel(ratingKey, id)
  }

  if (loadError) {
    return (
      <section className="mx-auto w-full max-w-md rounded-2xl border border-red-500/40 bg-red-500/10 p-6 text-center text-sm text-red-200">
        {loadError}
      </section>
    )
  }

  /**
   * The start question. A fresh registration and a guest sit at the fallback
   * rating, which is a guess the server itself calls provisional — so until it
   * has learned otherwise, the player is asked what level to serve at rather
   * than being handed the centre band's strongest neighbours as their first
   * puzzles. An established rating has answered it in play, and is not asked.
   *
   * Drawn over the page rather than instead of it: the board behind the question
   * is the same board the answer will be played on, and returning early here left
   * a black screen with nothing loaded underneath.
   */
  const showStartLevelIntro =
    mode === 'catalog' && playerStateSettled && ratingProvisional && !startLevelAnswered

  if (mode === 'mine' && !myPuzzlesSettled) {
    return (
      <section
        className="mx-auto w-full max-w-md rounded-2xl border border-[#403d39] bg-[#1B1B1F] p-6 text-center"
        data-testid="my-puzzles-loading"
      >
        <p className="text-sm text-[#E8E2D4]">در حال آماده‌سازی پازل‌های شما…</p>
      </section>
    )
  }

  if (mode === 'mine' && myPuzzles && !myPuzzles.unlocked) {
    return (
      <section
        className="mx-auto w-full max-w-md space-y-3 rounded-2xl border border-[#403d39] bg-[#1B1B1F] p-6 text-center"
        data-testid="my-puzzles-locked"
      >
        <p className="text-sm leading-6 text-[#E8E2D4]">
          هنوز پازلی از بازی‌های شما ساخته نشده است.
        </p>
        <p className="text-xs leading-5 text-[#b9b5ae]">
          بعد از تحلیل بازی‌هایتان، پازل‌های ساخته‌شده از آن‌ها اینجا نمایش داده می‌شوند.
        </p>
        <button
          type="button"
          onClick={() => setMode('catalog')}
          data-testid="my-puzzles-back"
          className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
        >
          بازگشت به پازل‌های عمومی
        </button>
      </section>
    )
  }

  if (mode === 'mine' && myPuzzlesSettled && activePuzzles.length === 0) {
    return (
      <section
        className="mx-auto w-full max-w-md space-y-3 rounded-2xl border border-[#403d39] bg-[#1B1B1F] p-6 text-center"
        data-testid="my-puzzles-empty"
      >
        <p className="text-sm text-[#E8E2D4]">فعلاً پازلی از بازی‌های شما باقی نمانده است.</p>
        <button
          type="button"
          onClick={() => setMode('catalog')}
          data-testid="my-puzzles-back"
          className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
        >
          بازگشت به پازل‌های عمومی
        </button>
      </section>
    )
  }

  // Both gates, deliberately. The catalogue decides whether there is a puzzle at
  // all; playerStateSettled decides whether this is the right puzzle for this
  // player. Showing a board before the second is true would hand a returning
  // player something they have already solved.
  if (status === 'loading' || !playerStateSettled || !chess) {
    return (
      <section
        className="mx-auto w-full max-w-md rounded-2xl border border-[#403d39] bg-[#1B1B1F] p-6 text-center"
        data-testid="puzzle-loading"
      >
        <p className="text-sm text-[#E8E2D4]" data-testid="puzzle-loading-message">
          در حال بارگذاری پازل‌ها…
        </p>
      </section>
    )
  }

  if (!puzzle) {
    return (
      <section
        className="mx-auto w-full max-w-md space-y-3 rounded-2xl border border-[#403d39] bg-[#1B1B1F] p-6 text-center"
        data-testid="puzzle-empty"
      >
        <p className="text-sm text-[#E8E2D4]">
          برای سطح «{difficultyLabel(difficultyId)}» در بازهٔ {servedWindow.min} تا{' '}
          {servedWindow.max} پازلی موجود نیست.
        </p>
        {difficultyId !== 'all' ? (
          <button
            type="button"
            onClick={() => setDifficultyId('all')}
            data-testid="puzzle-reset-difficulty"
            className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
          >
            {ALL_DIFFICULTIES_LABEL}
          </button>
        ) : null}
      </section>
    )
  }

  return (
    /* One column on a phone, two on a desktop, and the room's own two columns from lg up:
       the board keeps the flexible one and the move list takes the fixed 300px beside
       it — chess.com's own sidebar width, which is what the room's is too. This layout is RTL, so the first column is the one on the right — which puts
       the move list on the left, where a reader's other hand is, exactly where the room
       puts its own sidebar. Decided by the breakpoint rather than by a measured boolean,
       so the two-column layout is in the first paint instead of arriving a paint later.

       A flex row inside, for the board's own stack — the row above it, the board, the
       row below it — which is one object that has to be able to close its own gaps. A
       grid of the whole thing would keep a gap between every row of every column, and
       no margin on an item cancels that, so the header and the board would stay a
       grid-gap apart however hard they were pulled together. The grid is therefore only
       the outer pair of columns, and the board's stack stays a row inside its cell.

       The outer pair is the room's grid and not a flex row, because a flex row puts the
       leftover width wherever the board's width cap happens to leave it: past a certain
       window the board stopped growing, the slack fell at the end of the row, and the
       panel drifted off the left edge to sit against the board with a column of dead
       page down the side. A fixed track cannot do that — the panel holds the left edge
       at every width, and the board centres itself in what is left, which is what the
       room's board does. Nothing here needs `items-start` either: the default stretch is
       what gives the panel the board's height, where it used to be a 127px stub at the
       top of an 870px column with bare page under it. */
    <section
      className="w-full lg:grid lg:flex-1 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-x-4"
      data-testid="puzzle-content"
      data-mode={mode}
      // Where the fetch of the game's past has got to. On the section because the
      // state is the tab's and nothing else on the page draws it: what is waiting,
      // what arrived and what will never arrive are all silent, so this is what
      // makes them sayable to a test and to anyone reading the page's markup.
      data-game-history={gameHistoryForPuzzle}
    >
      {/* The room's board band, in the room's own terms: the whole flexible column in
          the board's own colour, with the board itself centred inside it rather than
          filling it. On a window with room to spare the slack in the column used to be
          bare page down both sides of the board, which put the board on a navy card
          instead of in the room it is played in — the same board in the game room sits
          in the room's band from lg up, and this tab is that room. `self-start` so the
          band is as tall as the board and its rows and stops there, which is what stops
          the colour carrying on past the foot of the board. */}
      {/* Width left at auto rather than `w-full` on purpose: in this right-to-left
          page a 100% width beside two negative margins is over-constrained, and
          the engine resolves it by recomputing the line's far end — the bleed
          would stick out only on one side. Auto width pays both -margins. */}
      <div className="min-w-0 space-y-3 -mx-4 lg:mx-0 lg:self-start lg:bg-[#1E1E1E]">
      {/* The -mx-4 is the phone's bezel: the shell keeps a `px-4` around this tab
          so its standalone cards never touch the glass, and the board band bleeds
          back over that padding so the board runs edge to edge, the way the bot
          room's board does on the same phone. From lg up the room's grid takes
          the column over and the bleed falls away. */}
      {/* The solver's own player row, in the same language as the one below the
          board: a dark bar, the side to move as its portrait, the identity in the
          bright white and everything else in the grey the row uses for it. Two bars
          that look alike around one board read as one object, which is how the same
          pair of tags reads around a game.

          Glued to the board the way the solver's own row is glued to its foot: the
          `-mb-3` cancels the stack's gap, and the corners are squared on the side
          that touches it so the board's own rounded edge is the only boundary
          between them. */}
      {/* Taller than one row only where it has to be. The level, the solver's rating, the
          piece, the side to move and the four counters come to about 590px, which is
          wider than the board column at a 1024-1200 window; fixed at 58px the row either
          clipped the counters or pushed the select off the end. So it wraps and grows
          there and stays one row from 1280 up. Centred rather than spread, because a
          wrapped row with its groups pushed to opposite ends reads as two rows that were
          not meant to be there. */}
      {/* The board's own measure and centring, so the header keeps the board's edges: the
          band is the whole column, but a row wider than the board above a narrower
          board is a bar that belongs to nothing. */}
      <header
        className={`-mb-3 mx-auto flex w-full min-h-[58px] flex-wrap items-center justify-center gap-x-3 gap-y-1.5 rounded-t-[4px] bg-[#1E1E1E] px-3 py-2 ${BOARD_COLUMN_CLASS}`}
      >
        {/* The level no longer rides this row either: it moved into the settings
            panel under the board, with the board and piece skins. The solver's
            rating sits under the board as well. The name and the portrait are not
            drawn here: this row opens with the piece that says which side the
            solver is on, so a second portrait beside it said the same thing twice.

            The two test ids travel with the moved copy, since they still assert the
            same on-screen text. */}
        <span
          className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#403d39]"
          aria-hidden="true"
        >
          <img
            src={pieceImagePath(pieceSkinId, solverColor === 'w' ? 'wK' : 'bK')}
            alt=""
            className="h-7 w-7"
            style={
              solverColor === 'b'
                ? {
                    // The dark set is black ink on a dark circle, so it needs the
                    // same thin light outline the move list gives it.
                    filter:
                      'drop-shadow(-0.5px -0.5px 0 white) drop-shadow(0.5px -0.5px 0 white) drop-shadow(-0.5px 0.5px 0 white) drop-shadow(0.5px 0.5px 0 white)',
                  }
                : undefined
            }
          />
        </span>

        <span className="min-w-0 truncate text-[16px] font-semibold leading-tight text-[#f0f0f0]">
          {/* Whose turn it is, on the screens with room for it. A phone gives this
              row the four counters and nothing else, and the side to move is
              already on the board: it is the colour of the pieces. Hidden rather
              than dropped, so the desktop bar and the tests see the same text. */}
          <span className="hidden lg:inline">نوبت {solverColor === 'w' ? 'سفید' : 'سیاه'}</span>
          {/* Not shown to the player: the id is a catalogue key and the rating
              says nothing mid-puzzle. Kept in the DOM for the tests that read
              them off the board. */}
          <span data-testid="puzzle-id" className="sr-only">
            {puzzle.id}
          </span>
          <span data-testid="puzzle-rating" className="sr-only">
            {puzzle.rating}
          </span>
        </span>

        <button
          type="button"
          onClick={() => setMode((current) => (current === 'mine' ? 'catalog' : 'mine'))}
          aria-pressed={mode === 'mine'}
          data-testid="puzzle-mode-toggle"
          className={[
            'shrink-0 rounded-[4px] px-2.5 py-1 text-[12px] font-bold transition-colors',
            mode === 'mine'
              ? 'bg-[#3A7D78] text-[#E8E2D4]'
              : 'bg-[#403d39] text-[#b9b5ae] hover:bg-[#4a4744] hover:text-[#f0f0f0]',
          ].join(' ')}
        >
          {mode === 'mine' ? 'پازل‌های عمومی' : 'پازل من'}
        </button>

        {/* The tally, in the row's own grey: these are what the session is, not what
            the position is, and they read the same way the rating reads in the row
            below. Wraps on a phone, where four counters and a control do not fit
            across one line. */}
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px] text-[#b9b5ae]">
          <span className="shrink-0">
            حل‌شده:{' '}
            <span data-testid="puzzle-solved-count" className="font-semibold text-[#f0f0f0]">
              {stats.solved}
            </span>
          </span>
          <span className="shrink-0">
            پیاپی:{' '}
            <span data-testid="puzzle-streak" className="font-semibold text-[#f0f0f0]">
              {stats.streak}
            </span>
          </span>
          <span data-testid="puzzle-skipped-count" className="shrink-0">
            رد شده:{' '}
            <span data-testid="puzzle-skipped" className="font-semibold text-[#f0f0f0]">
              {stats.skipped}
            </span>
          </span>
          <span
            data-testid="puzzle-mistakes"
            className={['shrink-0', stats.mistakes > 0 ? 'text-amber-300' : ''].join(' ').trim()}
          >
            خطا:{' '}
            <span data-testid="puzzle-mistake-count" className="font-semibold text-[#f0f0f0]">
              {stats.mistakes}
            </span>
          </span>
        </span>

        {/* Not shown: a theme is a label lichess puts on the puzzle for finding
            more like it, and mid-solve it says nothing the board has not already
            said. Kept in the DOM, and readable by a screen reader, because it is
            the only description of the position a puzzle has. */}
        <span className="sr-only">
          {puzzle.themes.slice(0, 6).map((theme) => (
            <span key={theme} data-testid={`puzzle-theme-${theme}`}>
              {themeLabel(theme)}
            </span>
          ))}
        </span>

        {/* Also not shown: which band the puzzles came from is a selection detail,
            not feedback. Kept for the tests that assert the window. */}
        <span data-testid="puzzle-serving-window" className="sr-only">
          {mode === 'mine'
            ? 'پازل‌های ساخته‌شده از بازی‌های شما'
            : `پازل‌ها از ${servedWindow.min} تا ${servedWindow.max}`}
        </span>
      </header>

      {/* No card around the board: the board is its own object and the solver's row
          is its other half, and a frame around the two puts a border between what
          is meant to read as one thing. The board's own edges and the row below it
          are the whole boundary.

          Held to the board's own measure and centred in the band, like the header
          above it. Nothing paints this one: the band behind it already draws the
          board's grey, and a dozen pixels of the page's navy used to come between the
          board's foot and the panel below it — the board is its own square and this
          box is not, so the space under it belonged to nobody. The board covers the
          box wherever the board is, so what shows is exactly the part the board does
          not reach. */}
      <div className={`mx-auto w-full ${BOARD_COLUMN_CLASS}`}>
        {/* ChessBoard pins itself to LTR, so the board stays oriented correctly.

            The selected piece's destinations feed the board the way the room's board
            has them: the room passes its `moveTargets` into `highlightedMoves` and the
            board draws a dot on each empty square and a ring on each capture. The
            puzzle calculated the same targets for its click logic and simply never
            passed them, so a tap lit nothing and the board read as dead glass. A hint
            keeps its call to the piece over an open slot's dots, because the hint
            square is a from-square and a destination mark under a piece would read as
            "take this". */}
        <div className="relative">
        <ChessBoard
          fen={chess.fen()}
          lastMove={lastMove}
          perspective={perspective}
          selectedSquare={selectedSquare}
          highlightedMoves={hintSquares.length > 0 ? hintSquares : moveTargets}
          animatedMove={moveAnimation}
          incorrectMove={incorrectMove}
          solvedSquare={solvedSquare}
          onSquareClick={handleSquareClick}
          disabled={status === 'won' || status === 'revealed'}
          /* The same column the online room draws, on the square the pawn
             arrived on, rather than the picker panel that used to sit under the
             board: the choice belongs to the move, and the panel moved it away
             from the board and showed the pieces in a grid where the size and
             colour the player knew did not match. */
          promotionPrompt={
            pendingPromotion
              ? {
                  to: pendingPromotion.to,
                  color: solverColor === 'w' ? 'white' : 'black',
                  options: pendingPromotion.options,
                  onSelect: (piece) => handlePromotionChoice(piece),
                  onCancel: () => resetBoardState(),
                }
              : null
          }
        />

        {/* The solved dialog, centred over the board. It appears the moment the
            last move of the line is played and says what the tick on the piece
            says once more, because the player asked for it in words: one card
            with the verdict and the two moves on from it — on to the next puzzle,
            or leave it on the solved position. Turning the board dark under the
            card keeps a half-covered chess position from reading as a mistake. */}
        {showWinModal ? (
          <div
            className="absolute inset-0 z-20 flex items-center justify-center"
            role="dialog"
            aria-modal="true"
            aria-label="پازل به درستی حل شد"
            data-testid="puzzle-win-modal"
          >
            <button
              type="button"
              aria-label="بستن"
              onClick={() => setWinModalDismissed(true)}
              data-testid="puzzle-win-modal-backdrop"
              className="absolute inset-0 cursor-default bg-black/60"
            />
            <div className="relative z-10 mx-4 w-full max-w-[260px] rounded-2xl border border-[#4a4744] bg-[#1E1E1E] p-5 text-center shadow-2xl">
              <div
                className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500/15"
                aria-hidden="true"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#34d399"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-6 w-6"
                >
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              </div>
              <p className="text-sm font-bold text-[#f0f0f0]">پازل به درستی حل شد</p>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  onClick={goToNextPuzzle}
                  data-testid="puzzle-win-modal-next"
                  className="flex-1 rounded-xl bg-cyan-400 px-3 py-2.5 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-300"
                >
                  پازل بعدی
                </button>
                <button
                  type="button"
                  onClick={() => setWinModalDismissed(true)}
                  data-testid="puzzle-win-modal-close"
                  className="flex-1 rounded-xl bg-[#403d39] px-3 py-2.5 text-xs font-bold text-[#b9b5ae] transition-colors hover:bg-[#4a4744] hover:text-[#f0f0f0]"
                >
                  بستن
                </button>
              </div>
            </div>
          </div>
        ) : null}
        </div>

        {/* One panel under the board: the solver's row and the three buttons are
            both about this puzzle rather than about the position above it, and on
            the page they were two blocks with the page's own background showing
            between them. The corner that used to be the strip's is now this
            panel's, because the strip is no longer its edge.

            The strip itself is the phone's: from lg up the header above the board
            carries the solver's identity, and what is left under the board is the
            buttons, so the strip is not drawn at all. It stays in the DOM because
            it is what the panel is asserted against, and a panel that is only there
            when something is in it is not one panel. On the phone the strip closes
            the panel, under the buttons. */}
        <div className="rounded-b-[4px] bg-[#1E1E1E] pb-3">
        {/* Nothing is said on a win. The tick on the piece that solved it says it
            once, on the board itself, and a banner repeating it in words is the
            second telling. */}
        {feedback && feedbackTone !== 'won' ? (
          <p
            className={[
              'mt-3 rounded-lg px-3 py-2 text-center text-sm font-semibold',
              feedbackTone === 'error' ? 'bg-red-500/15 text-red-200' : 'bg-cyan-500/10 text-cyan-200',
            ].join(' ')}
            data-testid="puzzle-feedback"
            data-tone={feedbackTone}
          >
            {feedback}
          </p>
        ) : null}

        {/* The solver's row, closing the panel under the board rather than
            parked at the bottom of the page, and as wide as the board with
            nothing beside it — on chess.com this row is not a card, it is the
            end of the board. */}
        <PlayerIdentityBar
          className="mt-3 lg:hidden"
          name={playerName}
          playerId={ratingKey ?? playerName}
          rating={playerRating}
          /* No test ids here: the header's copy above the board is the one the tests
             read, and it is on screen at the width they run at. Writing either id
             twice would make every lookup of it ambiguous about which copy it found. */
          provisional={ratingProvisional}
          start={
            <div className="flex shrink-0 items-center gap-1.5">
              {/* The cog, alone now: the level moved into the panel it opens, so
                  the strip carries only the control that opens it. How the board
                  looks is a preference, not a header control; the cog hangs off
                  the same row. The desktop row above the buttons carries the same
                  cog, and at the widths the tests run at that copy is the one on
                  screen — so the test ids ride it and this one stays without them. */}
              <div ref={mobileSettingsRef} className="relative">
                <button
                  type="button"
                  onClick={() => setIsSettingsOpen((prev) => !prev)}
                  aria-expanded={isSettingsOpen}
                  aria-haspopup="dialog"
                  aria-label="تنظیمات پازل"
                  title="تنظیمات پازل"
                  className={[
                    'block rounded-[4px] p-2 text-[#b9b5ae] transition-colors',
                    isSettingsOpen
                      ? 'bg-[#403d39] text-[#f0f0f0]'
                      : 'hover:bg-[#403d39] hover:text-[#f0f0f0]',
                  ].join(' ')}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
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
            </div>
          }
          testId="puzzle-player-strip"
          edge="bottom"
          // The same grey as the row above the board: one board, two rows, one
          // colour — and here the panel draws it rather than the row painting
          // itself, so the buttons below can sit on the same surface.
          surface="#1E1E1E"
        />

        {/* The same strip the phone closes the board with, from lg up: the
            solver's name and portrait ride beside the rating, the cog leads the
            row, so the desktop reads like the phone's own strip. The rating's
            two test ids stay with this copy, because this is the text on screen
            at the width the tests run at. */}
        <PlayerIdentityBar
          className="mt-3 hidden lg:flex"
          name={playerName}
          playerId={ratingKey ?? playerName}
          rating={playerRating}
          ratingTestId="puzzle-player-rating"
          provisional={ratingProvisional}
          provisionalTestId="puzzle-rating-provisional"
          surface="#1E1E1E"
          edge="none"
          start={
            <div className="flex shrink-0 items-center gap-1.5">
              {/* The cog rides alone, as on the phone: the level moved into the
                  panel. The test ids ride this copy — it is the one on screen at
                  the width the tests run at — so the phone's cog stays without
                  them. */}
              <div ref={settingsPanelRef} className="relative">
                <button
                  type="button"
                  onClick={() => setIsSettingsOpen((prev) => !prev)}
                  aria-expanded={isSettingsOpen}
                  aria-haspopup="dialog"
                  aria-label="تنظیمات پازل"
                  title="تنظیمات پازل"
                  data-testid="puzzle-settings-btn"
                  className={[
                    'block rounded-[4px] p-2 text-[#b9b5ae] transition-colors',
                    isSettingsOpen
                      ? 'bg-[#403d39] text-[#f0f0f0]'
                      : 'hover:bg-[#403d39] hover:text-[#f0f0f0]',
                  ].join(' ')}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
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
            </div>
          }
        />

        {/* Under the solver's strip now, so the row reads as the controls for the
            panel the identity closes rather than as part of the board above it. */}
        <div className="mt-3 grid grid-cols-[1fr_1fr_1fr_auto] gap-2 px-3">
          <button
            type="button"
            onClick={handleHint}
            disabled={status !== 'playing'}
            data-testid="puzzle-hint"
            className="rounded-xl bg-[#403d39] px-3 py-3 text-xs font-bold text-[#b9b5ae] transition-colors hover:bg-[#4a4744] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:bg-[#2c2a27] disabled:text-[#4a4744]"
          >
            راهنما
          </button>
          <button
            type="button"
            onClick={handleShowSolution}
            disabled={status !== 'playing'}
            data-testid="puzzle-show-solution"
            className="rounded-xl bg-[#403d39] px-3 py-3 text-xs font-bold text-[#b9b5ae] transition-colors hover:bg-[#4a4744] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:bg-[#2c2a27] disabled:text-[#4a4744]"
          >
            نمایش حل
          </button>
          {/* The one button a player comes here to press, so it sits a step brighter
              than the other two — the same tile, held down a shade, rather than the
              blue this row used to carry from somewhere else on the page. */}
          <button
            type="button"
            onClick={handleSkip}
            data-testid="puzzle-next"
            className="rounded-xl bg-[#4a4744] px-3 py-3 text-xs font-bold text-[#f0f0f0] transition-colors hover:bg-[#57544f]"
          >
            {status === 'won' ? 'پازل بعدی' : 'رد کردن'}
          </button>
          {/* The rules, on demand. Every one of these buttons does something to a
              rating the page does not otherwise account for, and a sentence under
              the board after the fact is read too late and once; this is read
              before, and as often as wanted. */}
          <button
            type="button"
            onClick={() => setHelpOpen((open) => !open)}
            aria-expanded={helpOpen}
            aria-controls="puzzle-rules"
            title="قوانین امتیاز"
            data-testid="puzzle-help-toggle"
            className={[
              // Full height of the row rather than its own: a help button a little
              // shorter than the three beside it reads as a different kind of control.
              'flex w-10 self-stretch items-center justify-center rounded-xl text-sm font-bold transition-colors',
              helpOpen ? 'bg-[#57544f] text-[#f0f0f0]' : 'bg-[#403d39] text-[#b9b5ae] hover:bg-[#4a4744] hover:text-[#f0f0f0]',
            ].join(' ')}
          >
            <span aria-hidden="true">؟</span>
          </button>
        </div>

        {/* The cog's panel, opened under the solver's controls because the cog that
            opens it lives in the strip above them: a section of the same surface,
            not a float over the board. The heading and the one-open-section-at-a-time
            fold are the room's panel's own. */}
        {isSettingsOpen ? (
          <section
            ref={settingsBodyRef}
            data-testid="puzzle-settings-panel"
            className="mt-3 rounded-[4px] border border-[#3f3b38] p-3"
          >
            <SoundToggle />
            {/* The level lives here now rather than in the player strip: it pins
                the rating range the next puzzles are drawn from, which is a
                setting of the tab, not a fact about the solver the strip names.
                It folds shut like the two pickers below, so the panel reads as
                one list of sections rather than a row of one kind and then two
                of another. */}
            {mode === 'catalog' ? (
              <>
                <button
                  type="button"
                  aria-expanded={settingsSection === 'level'}
                  data-testid="puzzle-difficulty-toggle"
                  onClick={() =>
                    setSettingsSection((current) => (current === 'level' ? null : 'level'))
                  }
                  className="flex w-full items-center justify-between gap-2 rounded-[4px] p-1.5 text-right transition hover:bg-[#403d39]"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-[#ffffff]">سطح پازل</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={`shrink-0 text-[#ffffff] transition-transform duration-200 ${
                      settingsSection === 'level' ? 'rotate-180' : ''
                    }`}
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="h-4 w-4"
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </span>
                </button>
                <FoldPanel open={settingsSection === 'level'}>
                  <div className="mt-2.5">
                    <PuzzleLevelSelect
                      difficultyId={difficultyId}
                      onChange={setDifficultyId}
                      testId="puzzle-difficulty"
                    />
                  </div>
                </FoldPanel>
              </>
            ) : (
              <p className="p-1.5 text-xs leading-5 text-[#b9b5ae]">
                پازل‌های شما از بازی‌های خودتان انتخاب می‌شوند و سطح عمومی روی آن‌ها اعمال
                نمی‌شود.
              </p>
            )}
            <BoardSkinPicker
              selectedSkinId={boardSkinId}
              onSelect={setBoardSkinId}
              open={settingsSection === 'board'}
              onToggle={() =>
                setSettingsSection((current) => (current === 'board' ? null : 'board'))
              }
            />
            {/* Under the board colours and not beside them, as in the room's panel:
                the second picker only means something once the first is chosen. */}
            <PieceSkinPicker
              selectedSkinId={pieceSkinId}
              onSelect={setPieceSkinId}
              light={activeBoardSkin.light}
              dark={activeBoardSkin.dark}
              open={settingsSection === 'piece'}
              onToggle={() =>
                setSettingsSection((current) => (current === 'piece' ? null : 'piece'))
              }
            />
          </section>
        ) : null}
        </div>

      {helpOpen ? <PuzzleRulesDialog onClose={() => setHelpOpen(false)} /> : null}
      </div>
      </div>

      {/* The room's move list, not a puzzle-specific one: the same panel, the same
          figurine rows and the same ghost controls, so a move list means the same
          thing wherever it appears on the site. Beside the board from lg up, and
          below it on a phone, which is the order the reader wants on a screen too
          narrow to give the list a column of its own. */}
      {/* The room's sidebar, in the room's own terms: one surface in the panel's
          colour, filling the grid's fixed 300px column and running the height of the
          board column.

          No width of its own and no `mx-auto`, both of which the room's aside carries.
          The track is the width: the room's aside is centred in a track it shares with
          nothing, where centring and filling are the same thing until a cap narrows it.
          The panel's track is a column the panel is meant to be flush with, and both
          of those turn into a gap down its outer side the moment anything narrows it —
          the one side of the page a sidebar cannot have a gap on. So the height cap the
          room's aside carries is not copied either: it exists to stop the panel
          outlasting a short window's board, which a column 300px wide cannot do.

          The panel is the board's own #1E1E1E chrome, not the warmer #262421 it
          carried for a while: beside the board the history should read as the same
          surface rather than as a second, warmer object next to it. */}
      <div
        className="flex w-full flex-col overflow-hidden bg-[#1E1E1E]"
        data-testid="puzzle-history"
      >
        {/* Centred like the row above the board, and inset by the panel rather than
            by a strip of its own: the controls belong to the list they sit over, not
            to either edge of it. The padding is the room's action row's padding, so
            the two bars stand the same distance off their own panel. */}
        <div
          className="flex w-full items-center justify-center gap-2 px-3 pb-4 pt-2"
          data-testid="puzzle-move-controls"
          /* The order of this row is a statement about the walk — start and back
             on the left, play in the middle, forward and end on the right — and it
             used to come out of the page's right-to-left direction, which silently
             reversed it. Said out loud here, the page cannot reverse it. */
          dir="ltr"
        >          <PuzzleNavButton
            onClick={handleGoToGameStart}
            disabled={gameHistoryForPuzzle === 'loading' || appliedCount <= 0}
            title={gameMoves.length > 0 ? 'شروع بازی' : 'بازگشت به شروع بازی'}
            icon={<PuzzleNavIcon name="first" />}
          />          <PuzzleNavButton
            onClick={() => stepBack(appliedCount - 1)}
            disabled={appliedCount <= 0}
            title="حرکت قبلی"
            icon={<PuzzleNavIcon name="prev" />}
          />          <PuzzleNavButton
            onClick={handleToggleAutoplay}
            disabled={!isAutoplaying && maxPly < 1}
            title={isAutoplaying ? 'توقف پخش خودکار' : 'پخش خودکار تا آخر'}
            icon={<PuzzleNavIcon name={isAutoplaying ? 'pause' : 'play'} />}
            active={isAutoplaying}
          />          <PuzzleNavButton
            onClick={() => goToPly(appliedCount + 1)}
            disabled={appliedCount >= maxPly}
            title="حرکت بعدی"
            icon={<PuzzleNavIcon name="next" />}
          />          <PuzzleNavButton
            onClick={() => goToPly(maxPly)}
            disabled={appliedCount >= maxPly}
            title="حرکت آخر"
            icon={<PuzzleNavIcon name="last" />}
          />        </div>

        {puzzle.moves.length === 0 ? (
          <div className="px-3 pb-4 text-center text-sm text-[#7e766f]">
            هنوز حرکتی انجام نشده.
          </div>
        ) : (
          <div className="flex min-h-0 w-full flex-1 flex-col">
            {/* Two columns, one per side, because a move is not only a move:
                whose it was is half of what it says. The old list said it in a
                word at the end of every row, which is a word to read on each of
                them; a column says it once, at the top, and then only shows the
                moves. The side a move is put in is read off the piece that made
                it, not off which half of the puzzle it is from, so the game's own
                moves above the puzzle land in their side's column too. */}
            {/* The side that moves first comes first in the row, which on a
                right-to-left page is the right-hand column: a list read in the
                reading direction is then read in the order the moves were
                played. */}
            {/* Outside the scroll, `shrink-0`, which is the room's own arrangement: the
                two headings say which column is whose, so they have to still be there
                once the moves have scrolled under them. Inside it they were the first
                thing to go, and a column of notation with nothing over it is a column
                of notation you have to count to read. */}
            <div
              className="grid shrink-0 grid-cols-[26px_1fr_1fr] gap-x-1 px-1 pb-1 pt-2 text-[11px] text-[#7e766f]"
              data-testid="puzzle-move-columns"
            >
              <span />
              {/* Over the left of each cell, where the figurine is: a heading
                  anywhere else in the box labels nothing. The cells read left to
                  right inside an RTL page, so "left" is where the notation
                  starts. */}
              <span className="px-2 text-left">حریف</span>
              <span className="px-2 text-left">شما</span>
            </div>
            {/* The cap is the phone's — under the board the list competes with it for
                the window — and from lg up it comes off, because the panel is the full
                height of the column and a capped list left bare panel under it.
                `min-h-0` because a flex child will not shrink below its content
                without it, which is what would push the list out of the panel instead
                of into a scroll. */}
            <div className="max-h-[38vh] overflow-y-auto px-1 pb-1 lg:max-h-none lg:min-h-0 lg:flex-1">
              {listRounds.map((round) => (
                <div
                  key={round.number}
                  className="grid grid-cols-[26px_1fr_1fr] items-center gap-x-1 px-1"
                >
                  <span className="pl-2 text-right text-[#7e766f]">{round.number}.</span>
                  {[round.theirs, round.mine].map((row, side) => (
                    <MoveCell key={side} row={row} activePly={appliedCount} onGoTo={stepBack} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {showStartLevelIntro ? (
        <PuzzleStartLevelIntro
          onPick={handleStartLevelPick}
          onLeave={
            // The fallback is the blunt one — a full trip through the address —
            // because with no page bell handed in there is nothing quiet to ring.
            onLeave ?? (() => window.location.assign('/?tab=game'))
          }
        />
      ) : null}
    </section>
  )
}

/**
 * The question a new solver is asked before their first puzzle arrives.
 *
 * Drawn as the waiting-room card is drawn — over a dimmed page, one centred
 * object under a large title, then the actions — because this is the same kind
 * of moment: the solver has arrived before the thing they came for is ready,
 * and what is wanted of them is one choice. The medallion is teal for the same
 * reason the waiting card's is: a question is not a result, and the reward
 * colour stays for results.
 *
 * The bands are the tab's own four, so choosing here means choosing exactly what
 * the level select beside the board would set — there is no second scale to keep
 * in step.
 *
 * The X in the corner is the home tab's own way in — `/?tab=game`, the same
 * address the sidebar's خانه pushes — because leaving has to land somewhere
 * recognisable rather than nowhere. A refresh answers it: the door costs nothing,
 * but the question is asked again next time, since a mimic can read it.
 */
function PuzzleStartLevelIntro({
  onPick,
  onLeave,
}: {
  onPick: (id: PuzzleDifficultyId) => void
  onLeave: () => void
}) {
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      data-testid="puzzle-start-level"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="puzzle-start-level-title"
        className="relative z-10 max-h-[calc(100dvh-3rem)] w-full max-w-sm overflow-y-auto rounded-2xl bg-[#262421] text-center shadow-[0_24px_80px_rgba(0,0,0,0.7)]"
      >
        {/* The glow belongs to the card, not the page: clipped by its radius and
            placed behind the content so the medallion reads as the source of light. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 h-52 w-52 -translate-x-1/2 rounded-[3rem] bg-[#3A7D78]/25 blur-3xl"
        />

        <div className="relative px-6 pb-6 pt-8">
          <div
            aria-hidden="true"
            className="mx-auto flex h-20 w-20 items-center justify-center rounded-[20px] bg-gradient-to-b from-[#6fbdb4] via-[#3A7D78] to-[#24514e] shadow-[0_10px_30px_rgba(58,125,120,0.35)]"
          >
            {/* The sidebar's own puzzle mark, not lucide's: the medallion is that
                entry point's face, so the icon it boots with is the one it wears
                here. The mark is taller than it is wide, so it is sized by height
                and left to keep its ratio. */}
            <img
              src="/icons/nav/puzzle.png"
              alt=""
              className="h-[72px] w-auto"
            />
          </div>

          <h2
            id="puzzle-start-level-title"
            className="mt-4 text-3xl font-black leading-tight text-[#f7f2e8]"
          >
            سطح خود را انتخاب کنید
          </h2>
          <p className="mt-3 text-sm leading-6 text-[#b9b5ae]">
            برای شروع یکی از سطوح زیر را انتخاب کنید.
          </p>

          {/* The room's own action buttons: a filled tile that sinks on the press,
              in the two-column shape the bands fall into naturally. "همه سطوح" is
              the quieter alternative under them, exactly as a secondary action
              stands in the waiting card's row. */}
          <div className="mt-6 grid grid-cols-2 gap-2">
            {DIFFICULTIES.map((difficulty) => (
              <button
                key={difficulty.id}
                type="button"
                onClick={() => onPick(difficulty.id)}
                data-testid={`puzzle-start-level-${difficulty.id}`}
                className="flex w-full flex-col items-center justify-center gap-0.5 rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)]"
              >
                <span>{difficulty.label}</span>
                <span
                  className="font-mono text-[10px] font-normal text-[#a8cdc9]"
                  dir="ltr"
                >
                  {difficultyRatingHint(difficulty)}
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => onLeave()}
            data-testid="puzzle-start-level-close"
            className="mt-3 flex w-full items-center justify-center rounded-[4px] bg-[#403d39] px-3 py-2.5 text-sm font-semibold text-[#e6e2da] shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-2px_3px_-2px_rgba(0,0,0,0.5),0_1px_1px_rgba(0,0,0,0.6),0_8px_18px_-10px_rgba(0,0,0,0.55)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#4a4744] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.06),inset_0_-1px_2px_-1px_rgba(0,0,0,0.45),0_1px_2px_rgba(0,0,0,0.5)]"
          >
            بازگشت
          </button>
        </div>
      </section>
    </div>
  )
}

/**
 * One of the controls above the move list.
 *
 * chess.com's own control row: a filled tile per step with a drawn glyph in it,
 * not a character typed at the keyboard. `|<` and `<` are legible but they are
 * typed, they sit at a different weight and size from everything around them, and
 * they cannot be drawn at the size the rest of the row wants. A disabled control
 * keeps its tile and loses its colour, which is how a disabled one reads as
 * "nothing to do here" rather than as a broken button.
 *
 * The tile is the room's own, down to the class list: a rounded square rather than a
 * flat one, sized off the width it is given rather than off a fixed height, shaded from
 * the panel's grey at the top down to its own darker colour at the foot, with a shadow
 * under it. A flat `rounded-xl` rectangle of one colour sat on the `#262421` panel at
 * almost exactly the panel's own value, so a row of five of them read as five holes
 * rather than as five controls — the lighter top, the gradient and the shadow are what
 * lift a tile off a surface it is nearly the same colour as. 47px tall whatever the
 * panel is, and as wide as the row divides into, with 47px as the floor so the
 * narrowest panel gives five squares rather than five slivers.
 */
function PuzzleNavButton({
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

/**
 * The glyphs of that control row.
 *
 * chess.com's shapes, drawn rather than typed, and not mirrored: the page is
 * right-to-left, but the row still reads "where the board goes next" the same way
 * the room's own controls do, so a solver who learned `<` here learns the same
 * thing there.
 */
function PuzzleNavIcon({ name }: { name: 'first' | 'prev' | 'play' | 'pause' | 'next' | 'last' }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-7 w-7 fill-current">
      {name === 'first' ? (
        <path d="m6.07 22h-.13c-1.6 0-1.93-.33-1.93-1.93v-16.13c0-1.6.33-1.93 1.93-1.93h.13c1.6 0 1.93.33 1.93 1.93v16.13c0 1.6-.33 1.93-1.93 1.93zm13.86-.87-.07.07c-1.13 1.13-1.6 1.13-2.73 0l-6.4-6.37c-1.73-1.77-1.73-3.9 0-5.67l6.4-6.37c1.13-1.13 1.6-1.13 2.73 0l.07.07c1.13 1.13 1.13 1.6 0 2.73l-6.37 6.4 6.37 6.4c1.13 1.13 1.13 1.6 0 2.73zm0 0" />
      ) : null}
      {name === 'prev' ? (
        <path d="m16.27 21.13-.07.07c-1.13 1.13-1.6 1.13-2.73 0l-6.4-6.37c-1.73-1.77-1.73-3.9 0-5.67l6.4-6.37c1.13-1.13 1.6-1.13 2.73 0l.07.07c1.13 1.13 1.13 1.6 0 2.73l-6.37 6.4 6.37 6.4c1.13 1.13 1.13 1.6 0 2.73zm0 0" />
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
