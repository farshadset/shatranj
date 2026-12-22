'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Chess, type Square } from 'chess.js'
import {
  BookOpen,
  Check,
  Copy,
  Eraser,
  Flag,
  History,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  MoreVertical,
  Pencil,
  QrCode,
  RefreshCw,
  RotateCcw,
  Settings,
  Settings2,
  Swords,
  Trophy,
  Upload,
  Users,
} from 'lucide-react'
import QRCode from 'react-qr-code'

import { EvaluationBar } from '@/components/analysis/evaluation-bar'
import { CapturedPieces } from '@/components/chess/captured-pieces'
import { ConnectionBars, type ConnectionState } from '@/components/chess/connection-bars'
import { MoveList } from '@/components/chess/move-list'
import { ChatReportButton } from '@/components/chat/chat-report-button'
import { MoveNavButton, MoveNavIcon } from '@/components/chess/move-nav'
import { ClassroomBoard } from '@/components/classroom/classroom-board'
import { ClassroomConfirmDialog } from '@/components/classroom/classroom-confirm-dialog'
import { ClassroomLeaveDialog } from '@/components/classroom/classroom-leave-dialog'
import {
  ClassroomMemberMenu,
  MEMBER_MENU_WIDTH,
} from '@/components/classroom/classroom-member-menu'
import {
  ClassroomMatchDialog,
  type ClassroomMatchStart,
} from '@/components/classroom/classroom-match-dialog'
import { ClassroomQrDialog } from '@/components/classroom/classroom-qr-dialog'
import { ClassroomSettingsPanel } from '@/components/classroom/classroom-settings-panel'
import { LiveClock } from '@/components/chess/live-clock'
import { PlayerAvatar } from '@/components/chess/player-strip'
import { CLASSROOM_OPENINGS, OPENING_CATEGORY_LABELS } from '@/data/classroom-openings'
import type { ClassroomOpeningCategory } from '@/data/classroom-openings'
import type { ClassroomController } from '@/hooks/use-classroom'
import { useClassroomMedia } from '@/hooks/use-classroom-media'
import {
  drawingsEqual,
  hasDrawing,
  layerOf,
  withoutLayer,
} from '@/lib/classroom/drawing'
import { classroomCallLimit } from '@/lib/classroom/limits'
import { matchOrientationForViewer } from '@/lib/classroom/match'
import { canMoveForColour } from '@/lib/classroom/seats'
import { EMPTY_DRAWING, START_FEN } from '@/lib/classroom/types'
import type {
  ClassroomAnalysis,
  ClassroomControl,
  ClassroomDrawing,
  ClassroomMatch,
  ClassroomParticipant,
  ClassroomSession,
  ClassroomStateAction,
} from '@/lib/classroom/types'
import { materialByColour } from '@/lib/chess/captured'
import type { PieceCode, PlayerColor } from '@/lib/chess/types'
import { fetchBestMoveBrowserOnly } from '@/lib/chess/client'
import { evaluationAfterBestMove } from '@/lib/chess/analysis/engine-opinion'
import { formatLobbyTimeControl } from '@/lib/chess/time-control'

type PanelTab = 'moves' | 'members' | 'chat' | 'call' | 'tools' | 'openings' | 'settings'

const CONTROL_LABELS: Record<ClassroomControl, string> = {
  none: 'بدون کنترل',
  white: 'حرکت با سفید',
  black: 'حرکت با سیاه',
  full: 'کنترل کامل',
}

/** One autoplay step, paced for a class watching the board rather than one reader. */
const AUTOPLAY_STEP_MS = 1_200

/**
 * The depths a coach can pick between, and the balance each one buys.
 *
 * The live evaluation follows every move, so the search has to answer inside the
 * class's pause rather than a reviewer's patience. Eight is for a phone that cannot
 * afford more; twelve is the default because it is the deepest pass that still
 * returns before the next move is read; sixteen is for a laptop and a coach who
 * wants the engine's mind settled.
 */
const CLASSROOM_ENGINE_DEPTHS = [
  { depth: 8, label: 'سریع' },
  { depth: 12, label: 'متعادل' },
  { depth: 16, label: 'دقیق' },
] as const

type ClassroomEngineDepth = (typeof CLASSROOM_ENGINE_DEPTHS)[number]['depth']

const DEFAULT_CLASSROOM_ENGINE_DEPTH: ClassroomEngineDepth = 12
const ENGINE_DEPTH_STORAGE_KEY = 'chillichess:classroom-engine-depth'

function toPersianNumber(value: number): string {
  return value.toLocaleString('fa-IR')
}

function readStoredEngineDepth(): ClassroomEngineDepth {
  if (typeof window === 'undefined') return DEFAULT_CLASSROOM_ENGINE_DEPTH
  try {
    const raw = Number.parseInt(
      window.localStorage.getItem(ENGINE_DEPTH_STORAGE_KEY) ?? '',
      10,
    )
    return (
      CLASSROOM_ENGINE_DEPTHS.find((step) => step.depth === raw)?.depth ??
      DEFAULT_CLASSROOM_ENGINE_DEPTH
    )
  } catch {
    return DEFAULT_CLASSROOM_ENGINE_DEPTH
  }
}

function writeStoredEngineDepth(depth: ClassroomEngineDepth): void {
  try {
    window.localStorage.setItem(ENGINE_DEPTH_STORAGE_KEY, String(depth))
  } catch {
    // No storage in this browser: the choice holds for this visit and no longer.
  }
}

const UPLOAD_STORAGE_PREFIX = 'chillichess:classroom-uploads:'
const MAX_STORED_UPLOADS = 8

interface StoredUpload {
  key: string
  pgn?: string
  fen?: string
}

function uploadKey(payload: { pgn?: string; fen?: string }): string | null {
  return payload.pgn?.trim() || payload.fen?.trim() || null
}

function readStoredUploads(roomId: string): StoredUpload[] {
  try {
    const raw = window.localStorage.getItem(`${UPLOAD_STORAGE_PREFIX}${roomId}`)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .flatMap((entry) => {
        if (!entry || typeof entry !== 'object') return []
        const record = entry as Partial<StoredUpload>
        if (typeof record.key !== 'string') return []
        const pgn = typeof record.pgn === 'string' ? record.pgn : undefined
        const fen = typeof record.fen === 'string' ? record.fen : undefined
        if (!pgn && !fen) return []
        return [{ key: record.key, ...(pgn ? { pgn } : {}), ...(fen ? { fen } : {}) }]
      })
      .slice(0, MAX_STORED_UPLOADS)
  } catch {
    return []
  }
}

function writeStoredUploads(roomId: string, uploads: StoredUpload[]): void {
  try {
    window.localStorage.setItem(`${UPLOAD_STORAGE_PREFIX}${roomId}`, JSON.stringify(uploads))
  } catch {
    // Private mode or a full quota: the in-memory list still works for this session.
  }
}

function pgnSans(pgn?: string): string[] {
  if (!pgn) return []
  try {
    const chess = new Chess()
    chess.loadPgn(pgn)
    return chess.history()
  } catch {
    return []
  }
}

function uploadPreview(upload: StoredUpload): string {
  if (upload.fen) return upload.fen
  const san = pgnSans(upload.pgn)
  if (san.length > 0) return san.slice(0, 12).join(' ')
  return (upload.pgn ?? '').replace(/\s+/g, ' ').slice(0, 80)
}

function bestMoveFromUci(uci: string): { from: Square; to: Square } | null {
  if (uci.length < 4) return null
  const from = uci.slice(0, 2)
  const to = uci.slice(2, 4)
  if (!/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to)) return null
  return { from: from as Square, to: to as Square }
}

function EvaluationRail({
  cp,
  perspective,
}: {
  cp: number | null
  perspective: PlayerColor
}) {
  return (
    <EvaluationBar
      cp={cp}
      perspective={perspective}
      showNeutralWhenUnknown={false}
      className="w-[20px]"
    />
  )
}

function RemoteAudio({ stream }: { stream: MediaStream }) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  useEffect(() => {
    const element = audioRef.current
    if (!element) return
    element.srcObject = stream
    const play = () => void element.play().catch(() => undefined)
    element.addEventListener('loadedmetadata', play, { once: true })
    play()
    return () => {
      element.removeEventListener('loadedmetadata', play)
      element.srcObject = null
    }
  }, [stream])

  return <audio ref={audioRef} autoPlay playsInline className="hidden" />
}

function AudioTile({ label, micOn }: { label: string; micOn?: boolean }) {
  return (
    <div className="flex items-center gap-2 rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] px-2.5 py-2">
      <span
        aria-hidden="true"
        className={[
          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
          micOn === false
            ? 'bg-red-950/70 text-red-200'
            : 'bg-[#2F6A66]/30 text-[#8fc4be]',
        ].join(' ')}
      >
        {micOn === false ? (
          <MicOff className="h-3.5 w-3.5" />
        ) : (
          <Mic className="h-3.5 w-3.5" />
        )}
      </span>
      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[#f0f0f0]">
        {label}
      </span>
      {micOn === false ? (
        <span className="shrink-0 text-[10px] text-[#9f9a92]">بی‌صدا</span>
      ) : null}
    </div>
  )
}

function LoadDialog({
  onClose,
  onLoad,
}: {
  onClose: () => void
  onLoad: (payload: { pgn?: string; fen?: string }) => void
}) {
  const [mode, setMode] = useState<'pgn' | 'fen'>('pgn')
  const [pgn, setPgn] = useState('')
  const [fen, setFen] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = () => {
    const value = mode === 'pgn' ? pgn.trim() : fen.trim()
    if (!value) {
      setError('یک PGN یا FEN وارد کنید.')
      return
    }
    if (mode === 'fen') {
      try {
        new Chess(value)
      } catch {
        setError('FEN وارد شده معتبر نیست.')
        return
      }
      onLoad({ fen: value })
    } else {
      try {
        const parsed = new Chess()
        parsed.loadPgn(value)
      } catch {
        setError('PGN وارد شده قابل خواندن نیست.')
        return
      }
      onLoad({ pgn: value })
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-[4px] border border-[#3f3b38] bg-[#262421] p-4 text-[#f0f0f0] shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold">بارگذاری بازی</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[4px] px-2 py-1 text-xs text-[#b9b5ae] hover:bg-[#403d39]"
          >
            بستن
          </button>
        </div>
        <div className="mb-3 flex gap-2">
          {(['pgn', 'fen'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setMode(value)
                setError(null)
              }}
              className={[
                'rounded-[4px] px-3 py-1.5 text-xs font-semibold transition',
                mode === value
                  ? 'bg-[#2F6A66] text-[#E8E2D4]'
                  : 'bg-[#2F2C29] text-[#b9b5ae] hover:bg-[#403d39]',
              ].join(' ')}
            >
              {value === 'pgn' ? 'PGN' : 'FEN'}
            </button>
          ))}
        </div>
        {mode === 'pgn' ? (
          <textarea
            value={pgn}
            onChange={(event) => setPgn(event.target.value)}
            rows={8}
            dir="ltr"
            placeholder="[Event ...] 1. e4 e5 2. Nf3 ..."
            className="w-full resize-y rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-3 text-left font-mono text-xs text-[#e8e6e3] outline-none focus:border-[#2F6A66]"
          />
        ) : (
          <input
            value={fen}
            onChange={(event) => setFen(event.target.value)}
            dir="ltr"
            placeholder="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
            className="w-full rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-3 text-left font-mono text-xs text-[#e8e6e3] outline-none focus:border-[#2F6A66]"
          />
        )}
        {error ? <p className="mt-2 text-xs text-red-300">{error}</p> : null}
        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[4px] px-3 py-2 text-xs text-[#b9b5ae] hover:bg-[#403d39]"
          >
            انصراف
          </button>
          <button
            type="button"
            onClick={submit}
            className="rounded-[4px] bg-[#2F6A66] px-4 py-2 text-xs font-semibold text-[#E8E2D4] hover:bg-[#3A7D78]"
          >
            بارگذاری
          </button>
        </div>
      </div>
    </div>
  )
}

function IconTabButton({
  active,
  onClick,
  label,
  badge,
  children,
}: {
  active: boolean
  onClick: () => void
  label: string
  badge?: number
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={[
        'flex h-9 w-9 items-center justify-center rounded-[4px] transition-colors',
        active
          ? 'bg-[#403d39] text-[#f0f0f0]'
          : 'text-[#b9b5ae] hover:bg-[#403d39] hover:text-[#f0f0f0]',
      ].join(' ')}
    >
      <span className="relative inline-flex">
        {children}
        {badge && badge > 0 ? (
          <span className="absolute -right-1.5 -top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[#2F6A66] px-0.5 text-[8px] font-bold leading-none text-[#f0f0f0]">
            {toPersianNumber(badge)}
          </span>
        ) : null}
      </span>
    </button>
  )
}

function ToolButton({
  onClick,
  active = false,
  disabled = false,
  icon,
  label,
}: {
  onClick: () => void
  active?: boolean
  disabled?: boolean
  icon: ReactNode
  label: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={[
        'flex min-h-9 items-center justify-center gap-1.5 rounded-[4px] px-2 py-2 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        active
          ? 'bg-[#3A7D78]/25 text-[#E8E2D4]'
          : 'bg-[#2F2C29] text-[#b9b5ae] hover:bg-[#403d39] hover:text-[#f0f0f0]',
      ].join(' ')}
    >
      {icon}
      <span className="truncate">{label}</span>
    </button>
  )
}

function ToolToggle({
  label,
  description,
  active,
  disabled = false,
  onClick,
}: {
  label: string
  description: string
  active: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className="flex w-full items-center justify-between gap-3 rounded-[4px] bg-[#2F2C29] px-2.5 py-2 text-right transition-colors hover:bg-[#403d39] disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span className="min-w-0">
        <span className="block text-xs font-semibold text-[#f0f0f0]">{label}</span>
        <span className="mt-0.5 block text-[10px] leading-4 text-[#9f9a92]">
          {description}
        </span>
      </span>
      <span
        className={[
          'relative h-4 w-7 shrink-0 rounded-full transition-colors',
          active ? 'bg-[#2F6A66]' : 'bg-[#4a4744]',
        ].join(' ')}
      >
        <span
          className={[
            'absolute top-0.5 h-3 w-3 rounded-full bg-[#f0f0f0] transition-all',
            active ? 'left-0.5' : 'left-3.5',
          ].join(' ')}
        />
      </span>
    </button>
  )
}

type ClassroomSeatResult = 'winner' | 'loser' | 'draw'

const SEAT_RESULT_LABELS: Record<ClassroomSeatResult, string> = {
  winner: 'برنده',
  loser: 'بازنده',
  draw: 'مساوی',
}

const SEAT_RESULT_STYLES: Record<ClassroomSeatResult, string> = {
  winner: 'border-[#7a623b] bg-[#3a3020] text-[#f0dca8]',
  loser: 'border-[#4a3a3a] bg-[#2b2323] text-[#c9a3a3]',
  draw: 'border-[#3f3b38] bg-[#2F2C29] text-[#b9b5ae]',
}

function seatMatchResult(
  match: ClassroomMatch | null,
  colour: 'white' | 'black',
): ClassroomSeatResult | null {
  if (!match || match.status !== 'finished' || match.endReason === 'ended') return null
  if (!match.winner) return 'draw'
  return match.winner === colour ? 'winner' : 'loser'
}

function ClassroomSeatStrip({
  name,
  playerId,
  online,
  slot,
  isOwn = false,
  connection: reportedConnection = null,
  captured = null,
  clock = null,
  result = null,
  drawingTools = null,
}: {
  name: string
  playerId: string | null
  online: boolean
  slot: 'host' | 'self'
  isOwn?: boolean
  connection?: ConnectionState | null
  captured?: {
    fen: string
    capturer: 'white' | 'black'
    moves: Array<{ san: string }>
    lead: number
  } | null
  clock?: {
    remainingMs: number
    activeSince: number | null
    running: boolean
  } | null
  result?: ClassroomSeatResult | null
  /**
   * The student's drawing controls, shown in the strip only while the coach has
   * opened drawing access. Their presence is how the class knows access is open,
   * and the buttons are how a touch screen draws and erases without a right click.
   */
  drawingTools?: {
    drawMode: boolean
    canClear: boolean
    onToggleDraw: () => void
    onClear: () => void
  } | null
}) {
  const connection: ConnectionState = reportedConnection ?? {
    lagMs: online ? 0 : null,
    down: false,
  }
  return (
    <div className="relative flex h-[56px] items-center gap-3 bg-[#1e1e1e] px-3">
      {clock ? (
        <LiveClock
          remainingMs={clock.remainingMs}
          activeSince={clock.activeSince}
          running={clock.running}
          testId={`classroom-clock-${slot}`}
        />
      ) : null}
      {drawingTools ? (
        <div className="flex shrink-0 items-center gap-1.5" data-testid={`classroom-drawing-tools-${slot}`}>
          <button
            type="button"
            onClick={drawingTools.onToggleDraw}
            aria-pressed={drawingTools.drawMode}
            aria-label="قلم رسم"
            title={
              drawingTools.drawMode
                ? 'قلم رسم روشن است؛ برای خاموش‌کردن دوباره بزنید'
                : 'قلم رسم'
            }
            className={[
              'flex h-9 w-9 items-center justify-center rounded-[5px] transition-colors',
              drawingTools.drawMode
                ? 'bg-[#3A7D78]/30 text-[#E8E2D4]'
                : 'bg-[#2F2C29] text-[#b9b5ae] hover:bg-[#403d39] hover:text-[#f0f0f0]',
            ].join(' ')}
          >
            <Pencil className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={drawingTools.onClear}
            disabled={!drawingTools.canClear}
            aria-label="پاک‌کردن رسم"
            title="پاک‌کردن رسم‌های شما"
            className="flex h-9 w-9 items-center justify-center rounded-[5px] bg-[#2F2C29] text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Eraser className="h-4 w-4" />
          </button>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-3">
        <div dir="ltr" className="flex min-w-0 flex-col items-start gap-0.5">
          <div className="flex min-w-0 max-w-full items-center gap-2">
            <span className="truncate text-base font-semibold leading-tight text-[#f0f0f0]">
              {name}
            </span>
            {result ? (
              <span
                className={[
                  'shrink-0 rounded-[3px] border px-1.5 py-0.5 text-[10px] font-semibold',
                  SEAT_RESULT_STYLES[result],
                ].join(' ')}
              >
                {SEAT_RESULT_LABELS[result]}
              </span>
            ) : null}
            <ConnectionBars
              state={connection}
              isOwn={isOwn}
              testId={`classroom-connection-${slot}`}
            />
          </div>
          <span className="flex h-5 max-w-full items-center">
            {captured ? (
              <CapturedPieces
                fen={captured.fen}
                capturer={captured.capturer}
                moves={captured.moves}
                lead={captured.lead}
                testId={`classroom-captured-${slot}`}
              />
            ) : null}
          </span>
        </div>
        <PlayerAvatar name={name} playerId={playerId} isBot={false} />
      </div>
    </div>
  )
}

const MATCH_END_LABELS: Record<NonNullable<ClassroomMatch['endReason']>, string> = {
  checkmate: 'کیش و مات',
  stalemate: 'پات',
  repetition: 'تکرار سه‌باره',
  material: 'مهره ناکافی',
  fifty: 'قانون ۵۰ حرکت',
  draw: 'تساوی',
  timeout: 'اتمام زمان',
  ended: 'پایان توسط مربی',
}

function matchResultText(match: ClassroomMatch): string {
  if (match.endReason === 'ended') return 'مسابقه پایان یافت'
  const reason = match.endReason ? MATCH_END_LABELS[match.endReason] : 'پایان مسابقه'
  if (!match.winner) return `مساوی · ${reason}`
  const winnerName = match.winner === 'white' ? match.whiteName : match.blackName
  return `${winnerName} برنده شد · ${reason}`
}

function ClassroomMatchBar({
  match,
  isHost,
  busy,
  coachPlaying,
  onEnd,
}: {
  match: ClassroomMatch
  isHost: boolean
  busy: boolean
  coachPlaying: boolean
  onEnd: () => void
}) {
  const active = match.status === 'active'
  return (
    <div className="mb-1 flex flex-wrap items-center gap-2 rounded-[5px] border border-[#3f3b38] bg-[#262421] px-2.5 py-2 text-[11px]">
      <span className="flex items-center gap-1.5 font-semibold text-[#f0f0f0]">
        {active ? (
          <Swords className="h-3.5 w-3.5 text-[#8fcfc8]" />
        ) : (
          <Trophy className="h-3.5 w-3.5 text-[#E8C77A]" />
        )}
        {match.whiteName} <span className="text-[#9f9a92]">(سفید)</span>
        <span className="text-[#9f9a92]">—</span>
        {match.blackName} <span className="text-[#9f9a92]">(سیاه)</span>
      </span>
      <span
        dir="ltr"
        className="rounded-[3px] bg-[#2F2C29] px-1.5 py-0.5 font-mono text-[10px] text-[#b9b5ae]"
      >
        {formatLobbyTimeControl(match.timeControlMs, match.incrementMs)}
      </span>
      {isHost && active && coachPlaying ? (
        <span className="rounded-[3px] border border-[#7a623b] bg-[#3a3020] px-1.5 py-0.5 text-[10px] font-semibold text-[#f0dca8]">
          تحلیل خاموش
        </span>
      ) : null}
      <span
        className={[
          'min-w-0 flex-1 truncate',
          active ? 'text-[#8fcfc8]' : 'text-[#d8d3cb]',
        ].join(' ')}
      >
        {active ? 'در جریان' : matchResultText(match)}
      </span>
      {isHost && active ? (
        <button
          type="button"
          onClick={onEnd}
          disabled={busy}
          className="flex shrink-0 items-center gap-1 rounded-[3px] border border-red-900/60 bg-red-950/40 px-2 py-1 text-[10px] font-semibold text-red-100 transition-colors hover:bg-red-950/70 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Flag className="h-3 w-3" />
          پایان مسابقه
        </button>
      ) : null}
    </div>
  )
}

export function ClassroomRoomView({
  session,
  controller,
  roomToken,
  onLeft,
}: {
  session: ClassroomSession
  controller: ClassroomController
  roomToken: string | null
  onLeft: (options?: { keepToken?: boolean; notice?: string }) => void
}) {
  const room = session.room
  const state = room.state
  const isHost = session.me.role === 'host'
  const media = useClassroomMedia(session, controller, roomToken)
  const callLimit = classroomCallLimit(room.maxParticipants)
  const inCallCount = session.participants.filter((entry) => entry.online && entry.inCall).length
  const callTooLarge = !session.me.inCall && inCallCount >= callLimit
  const [tab, setTab] = useState<PanelTab>('moves')
  const [drawMode, setDrawMode] = useState(false)
  const [localDrawing, setLocalDrawing] = useState<ClassroomDrawing>(EMPTY_DRAWING)
  const [autoPlay, setAutoPlay] = useState(false)
  const [loadOpen, setLoadOpen] = useState(false)
  const [openingQuery, setOpeningQuery] = useState('')
  const [uploads, setUploads] = useState<StoredUpload[]>([])
  const [chatText, setChatText] = useState('')
  const [copied, setCopied] = useState(false)
  const [copiedId, setCopiedId] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [roomLink, setRoomLink] = useState(`/classroom?room=${room.roomId}`)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [leaveBusy, setLeaveBusy] = useState(false)
  const [leaveError, setLeaveError] = useState<string | null>(null)
  const [evaluation, setEvaluation] = useState<number | null>(null)
  const [bestMove, setBestMove] = useState<{ from: Square; to: Square } | null>(null)
  const [engineDepth, setEngineDepth] = useState<ClassroomEngineDepth>(
    DEFAULT_CLASSROOM_ENGINE_DEPTH,
  )
  const [engineUnsupported, setEngineUnsupported] = useState(false)
  const [isMac, setIsMac] = useState(false)
  const [memberMenu, setMemberMenu] = useState<{
    participantId: string
    top: number
    left: number
  } | null>(null)
  const [memberBusy, setMemberBusy] = useState(false)
  const [matchTargetId, setMatchTargetId] = useState<string | null>(null)
  const [matchBusy, setMatchBusy] = useState(false)
  const [confirmAction, setConfirmAction] = useState<'endMatch' | 'resetBoard' | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const chatEndRef = useRef<HTMLDivElement | null>(null)
  const act = controller.act
  const match = state.match
  const matchActive = match?.status === 'active'
  const coachPlayingMatch =
    isHost && matchActive && (match?.whiteId === session.me.id || match?.blackId === session.me.id)
  const isCoachLevel = isHost || session.me.control === 'full'

  const stateFenRef = useRef(state.fen)
  stateFenRef.current = state.fen
  const localDrawingRef = useRef<ClassroomDrawing>(EMPTY_DRAWING)
  const confirmedDrawingRef = useRef<ClassroomDrawing>(EMPTY_DRAWING)
  const pendingStudentDrawingRef = useRef<ClassroomDrawing | null>(null)
  const publishingStudentDrawingRef = useRef(false)
  const studentAccessRef = useRef(state.studentDrawing)
  const seenDrawingPositionRef = useRef({ fen: state.fen, epoch: state.drawingEpoch })

  const publishStudentDrawing = useCallback(
    (drawing: ClassroomDrawing) => {
      pendingStudentDrawingRef.current = drawing
      const pump = () => {
        if (publishingStudentDrawingRef.current) return
        const next = pendingStudentDrawingRef.current
        if (!next) return
        pendingStudentDrawingRef.current = null
        publishingStudentDrawingRef.current = true
        void act({ type: 'drawing', drawing: next, fen: stateFenRef.current }, { silent: true })
          .then((ok) => {
            if (ok && localDrawingRef.current === next) {
              confirmedDrawingRef.current = next
            }
          })
          .finally(() => {
            publishingStudentDrawingRef.current = false
            if (pendingStudentDrawingRef.current) pump()
          })
      }
      pump()
    },
    [act],
  )

  /**
   * Keeps a student's own layer in step with the room. While access is closed the
   * layer lives only in this tab; the moment the coach opens access (or the board
   * is refreshed) whatever was drawn privately is published so the class sees it.
   */
  useEffect(() => {
    if (isCoachLevel) return
    const wasAccess = studentAccessRef.current
    studentAccessRef.current = state.studentDrawing

    const seen = seenDrawingPositionRef.current
    const positionChanged = seen.fen !== state.fen || seen.epoch !== state.drawingEpoch
    if (positionChanged) {
      seenDrawingPositionRef.current = { fen: state.fen, epoch: state.drawingEpoch }
      pendingStudentDrawingRef.current = null
      localDrawingRef.current = EMPTY_DRAWING
      confirmedDrawingRef.current = EMPTY_DRAWING
      setLocalDrawing(EMPTY_DRAWING)
    }

    if (!state.studentDrawing) return

    if (!wasAccess || positionChanged) {
      const local = localDrawingRef.current
      if (hasDrawing(local)) {
        publishStudentDrawing(local)
        return
      }
    }

    if (publishingStudentDrawingRef.current || pendingStudentDrawingRef.current) return

    const serverOwn = layerOf(state.drawing, session.me.id)
    const local = localDrawingRef.current
    if (drawingsEqual(serverOwn, local)) {
      confirmedDrawingRef.current = local
      return
    }

    if (local === confirmedDrawingRef.current) {
      // Someone else cleared the shared board (the coach's eraser): follow it.
      localDrawingRef.current = serverOwn
      confirmedDrawingRef.current = serverOwn
      setLocalDrawing(serverOwn)
      return
    }

    publishStudentDrawing(local)
  }, [
    isCoachLevel,
    publishStudentDrawing,
    session.me.id,
    state.drawing,
    state.drawingEpoch,
    state.fen,
    state.studentDrawing,
  ])

  const ownDrawing = useMemo<ClassroomDrawing>(
    () => (isCoachLevel ? layerOf(state.drawing, null) : localDrawing),
    [isCoachLevel, localDrawing, state.drawing],
  )

  const otherDrawing = useMemo<ClassroomDrawing>(() => {
    if (isCoachLevel) return withoutLayer(state.drawing, null)
    return {
      arrows: state.drawing.arrows.filter(
        (arrow) => !arrow.ownerId || arrow.ownerId !== session.me.id,
      ),
      highlights: state.drawing.highlights.filter(
        (highlight) => !highlight.ownerId || highlight.ownerId !== session.me.id,
      ),
    }
  }, [isCoachLevel, session.me.id, state.drawing])

  const sharedAnalysis = useMemo(
    () =>
      !isHost && state.shareAnalysis && state.analysis?.fen === state.fen
        ? state.analysis
        : null,
    [isHost, state.shareAnalysis, state.analysis, state.fen],
  )

  const displayEvaluation = isHost
    ? !coachPlayingMatch && state.onlyCoach
      ? evaluation
      : null
    : (sharedAnalysis?.cp ?? null)
  const displayBestMove = isHost
    ? !coachPlayingMatch && state.onlyCoach
      ? bestMove
      : null
    : sharedAnalysis
      ? { from: sharedAnalysis.bestFrom, to: sharedAnalysis.bestTo }
      : null

  const publishAnalysis = useCallback(
    async (analysis: ClassroomAnalysis) => {
      const action = { type: 'analysis' as const, analysis }
      if (await act(action, { silent: true })) return
      await new Promise((resolve) => window.setTimeout(resolve, 250))
      await act(action, { silent: true })
    },
    [act],
  )

  const chatEvents = useMemo(
    () => session.events.filter((event) => event.kind === 'chat'),
    [session.events],
  )

  const moveHistory = useMemo(
    () =>
      state.moves.map((move) => ({
        from: move.from,
        to: move.to,
        san: move.san,
        piece: move.piece as PieceCode,
        createdAt: 0,
        whiteTimeMs: 0,
        blackTimeMs: 0,
      })),
    [state.moves],
  )

  const currentSan = useMemo(() => state.moves.map((move) => move.san), [state.moves])

  const playedMoves = useMemo(() => state.moves.slice(0, state.ply), [state.moves, state.ply])

  const material = useMemo(() => {
    const standardPlacement = START_FEN.split(' ')[0]
    if (state.startFen.split(/\s+/)[0] !== standardPlacement) return null
    return materialByColour(state.fen, playedMoves)
  }, [state.fen, state.startFen, playedMoves])

  const viewOrientation = matchOrientationForViewer(
    state.orientation,
    match,
    session.me.id,
  )
  const topColor = viewOrientation === 'white' ? 'black' : 'white'
  const bottomColor = viewOrientation
  const capturedFor = (color: 'white' | 'black') => {
    if (!material) return null
    return {
      fen: state.fen,
      capturer: color,
      moves: playedMoves,
      lead: color === 'white' ? material.white - material.black : material.black - material.white,
    }
  }

  const openings = useMemo(
    () =>
      CLASSROOM_OPENINGS.map((opening) => {
        const chess = new Chess()
        chess.loadPgn(opening.pgn)
        const san = chess.history()
        return { ...opening, san, plies: san.length }
      }),
    [],
  )

  const filteredOpenings = useMemo(() => {
    const query = openingQuery.trim().toLowerCase()
    if (!query) return openings
    return openings.filter((opening) =>
      [opening.name, opening.nameEn, opening.eco].some((value) =>
        value.toLowerCase().includes(query),
      ),
    )
  }, [openings, openingQuery])

  const openingGroups = useMemo(() => {
    const order: ClassroomOpeningCategory[] = ['e4', 'd4', 'other']
    return order
      .map((category) => ({
        category,
        label: OPENING_CATEGORY_LABELS[category],
        items: filteredOpenings.filter((opening) => opening.category === category),
      }))
      .filter((group) => group.items.length > 0)
  }, [filteredOpenings])

  const activeOpeningId = useMemo(() => {
    const active = openings.find(
      (opening) =>
        opening.san.length === currentSan.length &&
        opening.san.every((san, index) => san === currentSan[index]),
    )
    return active?.id ?? null
  }, [currentSan, openings])

  const uploadsRef = useRef<StoredUpload[]>([])

  const uploadItems = useMemo(
    () =>
      uploads.map((upload) => ({
        ...upload,
        preview: uploadPreview(upload),
        san: pgnSans(upload.pgn),
      })),
    [uploads],
  )

  const activeUploadKey = useMemo(() => {
    const active = uploadItems.find((upload) =>
      upload.fen
        ? state.startFen === upload.fen && currentSan.length === 0
        : upload.san.length > 0 &&
          upload.san.length === currentSan.length &&
          upload.san.every((san, index) => san === currentSan[index]),
    )
    return active?.key ?? null
  }, [currentSan, state.startFen, uploadItems])

  const rememberUpload = useCallback(
    (payload: { pgn?: string; fen?: string }) => {
      const pgn = payload.pgn?.trim()
      let fen = payload.fen?.trim()
      if (!pgn && fen) {
        try {
          fen = new Chess(fen).fen()
        } catch {
          return
        }
      }
      const key = uploadKey({ pgn, fen })
      if (!key) return
      const record: StoredUpload = { key }
      if (pgn) record.pgn = pgn
      if (!pgn && fen) record.fen = fen
      const next = [record, ...uploadsRef.current.filter((upload) => upload.key !== key)].slice(
        0,
        MAX_STORED_UPLOADS,
      )
      uploadsRef.current = next
      setUploads(next)
      writeStoredUploads(room.roomId, next)
    },
    [room.roomId],
  )

  useEffect(() => {
    const stored = readStoredUploads(room.roomId)
    uploadsRef.current = stored
    setUploads(stored)
  }, [room.roomId])

  const lastChatIdRef = useRef(0)
  useEffect(() => {
    if (tab !== 'chat') return
    const newest = chatEvents.length > 0 ? chatEvents[chatEvents.length - 1].id : 0
    if (newest === lastChatIdRef.current) return
    lastChatIdRef.current = newest
    chatEndRef.current?.scrollIntoView({ block: 'end' })
  }, [chatEvents, tab])

  useEffect(() => {
    setIsMac(/Macintosh|Mac OS X/.test(navigator.userAgent))
  }, [])

  useEffect(() => {
    setRoomLink(`${window.location.origin}/classroom?room=${room.roomId}`)
  }, [room.roomId])

  useEffect(() => {
    if (!isHost || room.mode !== 'offline') return
    const seenKey = `chillichess:classroom-qr-opened:${room.roomId}`
    try {
      if (window.sessionStorage.getItem(seenKey)) return
      window.sessionStorage.setItem(seenKey, '1')
    } catch {
      // No storage: showing the QR on every mount is still better than hiding it.
    }
    setQrOpen(true)
  }, [isHost, room.mode, room.roomId])

  useEffect(() => {
    setEngineDepth(readStoredEngineDepth())
  }, [])

  useEffect(() => {
    const wantsEngine = isHost && !coachPlayingMatch && (state.onlyCoach || state.shareAnalysis)
    if (!wantsEngine) {
      setEvaluation(null)
      setBestMove(null)
      setEngineUnsupported(false)
      return
    }
    const fen = state.fen
    const share = state.shareAnalysis
    // Keep the last reading while the engine answers the new position. Clearing it
    // here made the bar drop to the floor and climb back after every move, because
    // an unknown evaluation is drawn with no white share; it should travel once from
    // where it stood to the new value instead.
    setBestMove(null)
    let cancelled = false
    const timer = window.setTimeout(() => {
      fetchBestMoveBrowserOnly({ fen, depth: engineDepth })
        .then((opinion) => {
          if (cancelled) return
          setEngineUnsupported(false)
          if (!opinion) return
          const cp = evaluationAfterBestMove(opinion)
          const best = bestMoveFromUci(opinion.best.uci)
          setEvaluation(cp)
          setBestMove(best)
          if (share && best) {
            void publishAnalysis({
              fen,
              cp,
              bestFrom: best.from,
              bestTo: best.to,
              bestSan: opinion.best.san,
            })
          }
        })
        .catch((error: unknown) => {
          if (!cancelled) {
            console.warn('[classroom] browser analysis unavailable', error)
            setEvaluation(null)
            setBestMove(null)
            setEngineUnsupported(true)
          }
        })
    }, 350)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [
    isHost,
    coachPlayingMatch,
    state.onlyCoach,
    state.shareAnalysis,
    state.fen,
    engineDepth,
    publishAnalysis,
  ])

  const handleMove = useCallback(
    (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => {
      setAutoPlay(false)
      void act({ type: 'move', from, to, ...(promotion ? { promotion } : {}) })
    },
    [act],
  )

  const handleDrawingChange = useCallback(
    (drawing: ClassroomDrawing) => {
      if (isCoachLevel) {
        void controller.act({ type: 'drawing', drawing, fen: stateFenRef.current })
        return
      }
      localDrawingRef.current = drawing
      setLocalDrawing(drawing)
      if (studentAccessRef.current) publishStudentDrawing(drawing)
    },
    [controller, isCoachLevel, publishStudentDrawing],
  )

  const clearOwnDrawing = useCallback(() => {
    if (isCoachLevel) {
      void controller.act({ type: 'clearDrawing' })
      return
    }
    localDrawingRef.current = EMPTY_DRAWING
    setLocalDrawing(EMPTY_DRAWING)
    confirmedDrawingRef.current = EMPTY_DRAWING
    if (studentAccessRef.current) {
      publishStudentDrawing(EMPTY_DRAWING)
    } else {
      pendingStudentDrawingRef.current = null
    }
  }, [controller, isCoachLevel, publishStudentDrawing])

  const navigate = useCallback(
    (ply: number) => {
      setAutoPlay(false)
      void act({ type: 'navigate', ply })
    },
    [act],
  )

  const chooseEngineDepth = useCallback((depth: ClassroomEngineDepth) => {
    setEngineDepth(depth)
    writeStoredEngineDepth(depth)
  }, [])

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(roomLink)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1_800)
    } catch {
      setCopied(false)
    }
  }

  const copyRoomId = async () => {
    try {
      await navigator.clipboard.writeText(room.roomId)
      setCopiedId(true)
      window.setTimeout(() => setCopiedId(false), 1_800)
    } catch {
      setCopiedId(false)
    }
  }

  const leave = async (mode: 'leave' | 'close') => {
    if (leaveBusy) return
    setLeaveBusy(true)
    setLeaveError(null)

    if (mode === 'close') {
      try {
        await controller.close()
      } catch (error: unknown) {
        setLeaveError(
          error instanceof Error && error.message
            ? error.message
            : 'بستن کلاس ممکن نشد. دوباره تلاش کنید.',
        )
        setLeaveBusy(false)
        return
      }
      await media.leaveCall()
      setLeaveOpen(false)
      setLeaveBusy(false)
      onLeft()
      return
    }

    await media.leaveCall()
    await controller.leave()
    setLeaveOpen(false)
    setLeaveBusy(false)
    onLeft({
      keepToken: isHost,
      notice: isHost
        ? 'از کلاس خارج شدید. کلاس حدود ۳۰ دقیقه بدون مربی باز می‌ماند؛ تا پیش از بسته‌شدن با همان لینک می‌توانید برگردید.'
        : undefined,
    })
  }

  const sendChat = async () => {
    const text = chatText.trim()
    if (!text) return
    setChatText('')
    await controller.chat(text)
  }

  const atStart = state.ply <= 0
  const atEnd = state.ply >= state.moves.length

  useEffect(() => {
    if (!autoPlay) return
    if (!isHost || atEnd || matchActive) {
      setAutoPlay(false)
      return
    }
    const timer = window.setTimeout(() => {
      void act({ type: 'navigate', ply: state.ply + 1 }).then((moved) => {
        if (!moved) setAutoPlay(false)
      })
    }, AUTOPLAY_STEP_MS)
    return () => window.clearTimeout(timer)
  }, [act, atEnd, autoPlay, isHost, matchActive, state.ply])

  useEffect(() => {
    if (!isHost) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return
      if (event.altKey || event.metaKey || event.ctrlKey) return
      const target = event.target as HTMLElement | null
      if (target && (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || target.isContentEditable)) {
        return
      }
      if (loadOpen || matchActive) return
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        if (!atStart) navigate(state.ply - 1)
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        if (!atEnd) navigate(state.ply + 1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [atEnd, atStart, isHost, loadOpen, matchActive, navigate, state.ply])

  const students = session.participants.filter((participant) => participant.role === 'student')
  const host = session.participants.find((participant) => participant.role === 'host')
  const showEvaluation = isHost
    ? !coachPlayingMatch && state.onlyCoach
    : sharedAnalysis !== null
  const turnColour = state.fen.split(/\s+/)[1] === 'b' ? 'black' : 'white'
  const canMoveThisTurn = canMoveForColour(
    session.me,
    session.participants,
    turnColour,
    state.match,
  )
  const topMatchPlayer = match
    ? topColor === 'white'
      ? { id: match.whiteId, name: match.whiteName }
      : { id: match.blackId, name: match.blackName }
    : null
  const bottomMatchPlayer = match
    ? bottomColor === 'white'
      ? { id: match.whiteId, name: match.whiteName }
      : { id: match.blackId, name: match.blackName }
    : null
  const topClock = match
    ? {
        remainingMs: topColor === 'white' ? match.whiteTimeMs : match.blackTimeMs,
        activeSince: match.turnStartedAt,
        running: matchActive && turnColour === topColor,
      }
    : null
  const bottomClock = match
    ? {
        remainingMs: bottomColor === 'white' ? match.whiteTimeMs : match.blackTimeMs,
        activeSince: match.turnStartedAt,
        running: matchActive && turnColour === bottomColor,
      }
    : null
  const topPlayerOnline = topMatchPlayer
    ? session.participants.find((participant) => participant.id === topMatchPlayer.id)?.online ?? false
    : host?.online ?? true
  const bottomPlayerOnline = bottomMatchPlayer
    ? session.participants.find((participant) => participant.id === bottomMatchPlayer.id)?.online ?? false
    : session.me.online
  const topSeatIsOwn = topMatchPlayer ? topMatchPlayer.id === session.me.id : isHost
  const bottomSeatIsOwn = bottomMatchPlayer ? bottomMatchPlayer.id === session.me.id : true
  const ownConnection: ConnectionState = {
    lagMs: controller.connection === 'live' ? 0 : null,
    down: false,
  }

  const openMemberMenu = (
    participant: ClassroomParticipant,
    button: HTMLButtonElement,
  ) => {
    if (memberMenu?.participantId === participant.id) {
      setMemberMenu(null)
      return
    }
    const rect = button.getBoundingClientRect()
    const maxLeft = Math.max(8, window.innerWidth - MEMBER_MENU_WIDTH - 8)
    const left = Math.min(Math.max(8, rect.right - MEMBER_MENU_WIDTH), maxLeft)
    const estimatedHeight = 360
    const top =
      rect.bottom + estimatedHeight + 8 > window.innerHeight
        ? Math.max(8, rect.top - estimatedHeight - 8)
        : rect.bottom + 6
    setMemberMenu({ participantId: participant.id, top, left })
  }

  const applyMemberAction = async (
    action: ClassroomStateAction,
    options?: { keepMenuOpen?: boolean },
  ) => {
    if (memberBusy) return
    setMemberBusy(true)
    const ok = await controller.act(action)
    setMemberBusy(false)
    if (ok && !options?.keepMenuOpen) setMemberMenu(null)
  }

  const menuParticipant = memberMenu
    ? session.participants.find((participant) => participant.id === memberMenu.participantId) ?? null
    : null
  const matchTarget = matchTargetId
    ? session.participants.find((participant) => participant.id === matchTargetId) ?? null
    : null

  useEffect(() => {
    if (memberMenu && !menuParticipant) setMemberMenu(null)
  }, [memberMenu, menuParticipant])

  useEffect(() => {
    if (matchTargetId && !matchTarget) setMatchTargetId(null)
  }, [matchTarget, matchTargetId])

  const startMatch = async (input: ClassroomMatchStart) => {
    if (matchBusy) return
    setMatchBusy(true)
    const ok = await controller.act({ type: 'startMatch', ...input })
    setMatchBusy(false)
    if (ok) setMatchTargetId(null)
  }

  const endMatch = async () => {
    setConfirmBusy(true)
    await controller.act({ type: 'endMatch' })
    setConfirmBusy(false)
    setConfirmAction(null)
  }

  const resetBoard = async () => {
    setConfirmBusy(true)
    setAutoPlay(false)
    await controller.act({ type: 'reset' })
    setConfirmBusy(false)
    setConfirmAction(null)
  }

  return (
    <div className="flex min-h-screen w-full bg-[#1e1e1e] text-[#f0f0f0] lg:bg-[#262626]" dir="rtl">
      {Object.entries(media.remoteStreams).map(([participantId, stream]) => (
        <RemoteAudio key={participantId} stream={stream} />
      ))}
      <div className="mx-auto flex w-full max-w-none flex-1 flex-col lg:min-w-0 lg:overflow-y-auto">
        {controller.error ? (
          <p className="mx-3 mb-2 rounded-[4px] bg-[#b91b1b]/40 px-3 py-2 text-xs text-red-100">
            {controller.error}
          </p>
        ) : null}

        <section className="grid grid-cols-[minmax(0,1fr)] flex-1 gap-x-4 gap-y-3 px-3 pb-4 lg:grid-cols-[minmax(0,1fr)_300px] lg:px-0 lg:pb-2">
          <div className="flex min-w-0 flex-col items-center gap-2 bg-[#1e1e1e] pt-0.5 lg:order-first lg:self-start">
            {isHost &&
            engineUnsupported &&
            !coachPlayingMatch &&
            (state.onlyCoach || state.shareAnalysis) ? (
              <p
                role="alert"
                className="mx-auto w-full rounded-[4px] border border-[#7a623b] bg-[#3a3020] px-3 py-2 text-center text-[11px] leading-5 text-[#f0dca8]"
                style={{ maxWidth: 'min(100%, calc(100dvh - 140px))' }}
              >
                متاسفانه این مورد روی دستگاه شما پشتیبانی نمیشه . در صورت امکان از یک دستگاه دیگه
                استفاده کنید .
              </p>
            ) : null}
            <div
              className="relative mx-auto w-full"
              style={{ maxWidth: 'min(100%, calc(100dvh - 140px))' }}
            >
              {match ? (
                <ClassroomMatchBar
                  match={match}
                  isHost={isHost}
                  busy={false}
                  coachPlaying={coachPlayingMatch}
                  onEnd={() => setConfirmAction('endMatch')}
                />
              ) : null}
              <ClassroomSeatStrip
                name={topMatchPlayer?.name ?? room.hostName}
                playerId={topMatchPlayer?.id ?? host?.id ?? null}
                online={topPlayerOnline}
                slot="host"
                isOwn={topSeatIsOwn}
                connection={topSeatIsOwn ? ownConnection : null}
                captured={capturedFor(topColor)}
                clock={topClock}
                result={seatMatchResult(match, topColor)}
              />
              <div className="flex items-stretch">
                <div className="relative min-w-0 flex-1">
                  <ClassroomBoard
                    state={state}
                    orientation={viewOrientation}
                    canMoveThisTurn={canMoveThisTurn}
                    drawMode={drawMode}
                    engineArrow={displayBestMove}
                    ownDrawing={ownDrawing}
                    otherDrawing={otherDrawing}
                    onMove={handleMove}
                    onDrawingChange={handleDrawingChange}
                  />
                </div>
                {showEvaluation ? (
                  <EvaluationRail cp={displayEvaluation} perspective={viewOrientation} />
                ) : null}
              </div>
              <ClassroomSeatStrip
                name={bottomMatchPlayer?.name ?? session.me.name}
                playerId={bottomMatchPlayer?.id ?? session.me.id}
                online={bottomPlayerOnline}
                slot="self"
                isOwn={bottomSeatIsOwn}
                connection={bottomSeatIsOwn ? ownConnection : null}
                captured={capturedFor(bottomColor)}
                clock={bottomClock}
                result={seatMatchResult(match, bottomColor)}
                drawingTools={
                  !isCoachLevel && state.studentDrawing
                    ? {
                        drawMode,
                        canClear: hasDrawing(localDrawing),
                        onToggleDraw: () => setDrawMode((value) => !value),
                        onClear: clearOwnDrawing,
                      }
                    : null
                }
              />
              {!isCoachLevel && !state.studentDrawing ? (
                <div
                  dir="rtl"
                  className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-[4px] bg-[#262626] p-1.5"
                >
                  <div className="flex shrink-0 items-center gap-1.5">
                    <ToolButton
                      onClick={() => setDrawMode((value) => !value)}
                      active={drawMode}
                      icon={<Pencil className="h-3.5 w-3.5" />}
                      label="قلم"
                    />
                    <ToolButton
                      onClick={clearOwnDrawing}
                      disabled={!hasDrawing(localDrawing)}
                      icon={<Eraser className="h-3.5 w-3.5" />}
                      label="پاک‌کردن رسم"
                    />
                  </div>
                  <p role="status" className="min-w-0 flex-1 px-1 text-[10px] leading-4 text-[#9f9a92]">
                    دسترسی رسم برای دانش‌آموزان بسته است؛ رسم شما فقط روی صفحهٔ خودتان دیده
                    می‌شود. رنگ: پیش‌فرض / Shift سبز / Option یا Alt آبی.
                  </p>
                </div>
              ) : null}
            </div>

          </div>

          <aside
            className="mx-auto flex w-full flex-col overflow-hidden bg-[#1e1e1e] lg:order-last"
            style={{ maxWidth: 'min(100%, calc(100dvh - 140px))' }}
          >
            <div className="border-b border-[#3f3b38] px-2 py-2">
              {isHost ? (
                <div className="flex w-full items-center justify-center gap-2" dir="ltr">
                  <MoveNavButton
                    onClick={() => navigate(0)}
                    disabled={matchActive || atStart}
                    title="حرکت اول"
                    icon={<MoveNavIcon name="first" />}
                  />
                  <MoveNavButton
                    onClick={() => navigate(state.ply - 1)}
                    disabled={matchActive || atStart}
                    title="حرکت قبلی"
                    icon={<MoveNavIcon name="prev" />}
                  />
                  <MoveNavButton
                    onClick={() => setAutoPlay((value) => !value)}
                    disabled={matchActive || atEnd}
                    title={autoPlay ? 'توقف پخش خودکار' : 'پخش خودکار تا آخر'}
                    icon={<MoveNavIcon name={autoPlay ? 'pause' : 'play'} />}
                    active={autoPlay}
                  />
                  <MoveNavButton
                    onClick={() => navigate(state.ply + 1)}
                    disabled={matchActive || atEnd}
                    title="حرکت بعدی"
                    icon={<MoveNavIcon name="next" />}
                  />
                  <MoveNavButton
                    onClick={() => navigate(state.moves.length)}
                    disabled={matchActive || atEnd}
                    title="حرکت آخر"
                    icon={<MoveNavIcon name="last" />}
                  />
                </div>
              ) : (
                <p className="py-1 text-center text-[11px] text-[#9f9a92]">
                  حرکت {toPersianNumber(state.ply)} از {toPersianNumber(state.moves.length)}
                </p>
              )}
              <div className="mt-1 flex items-center gap-1">
                <IconTabButton
                  active={tab === 'moves'}
                  onClick={() => setTab('moves')}
                  label="حرکات"
                >
                  <History className="h-4 w-4" />
                </IconTabButton>
                <IconTabButton
                  active={tab === 'members'}
                  onClick={() => setTab('members')}
                  label="اعضا"
                  badge={room.participantCount}
                >
                  <Users className="h-4 w-4" />
                </IconTabButton>
                <IconTabButton
                  active={tab === 'chat'}
                  onClick={() => setTab('chat')}
                  label="گفتگو"
                >
                  <MessageSquare className="h-4 w-4" />
                </IconTabButton>
                <IconTabButton
                  active={tab === 'call'}
                  onClick={() => setTab('call')}
                  label="تماس"
                >
                  <Mic className="h-4 w-4" />
                </IconTabButton>
                <IconTabButton
                  active={tab === 'settings'}
                  onClick={() => setTab('settings')}
                  label="تنظیمات"
                >
                  <Settings className="h-4 w-4" />
                </IconTabButton>
                {isHost ? (
                  <>
                    <IconTabButton
                      active={tab === 'tools'}
                      onClick={() => setTab('tools')}
                      label="ابزار مربی"
                    >
                      <Settings2 className="h-4 w-4" />
                    </IconTabButton>
                    <IconTabButton
                      active={tab === 'openings'}
                      onClick={() => setTab('openings')}
                      label="آغازهای معروف"
                    >
                      <BookOpen className="h-4 w-4" />
                    </IconTabButton>
                  </>
                ) : null}
                {isHost && room.mode === 'offline' ? (
                  <button
                    type="button"
                    onClick={() => setQrOpen(true)}
                    aria-label="نمایش QR کلاس"
                    title="نمایش QR کلاس"
                    className="flex h-9 w-9 items-center justify-center rounded-[4px] text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]"
                  >
                    <QrCode className="h-4 w-4" />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setLeaveError(null)
                    setLeaveOpen(true)
                  }}
                  aria-label="خروج از کلاس"
                  title="خروج از کلاس"
                  className="flex h-9 w-9 items-center justify-center rounded-[4px] text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col">
            {tab === 'moves' ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <MoveList
                  moves={moveHistory}
                  activeIndex={state.ply > 0 ? state.ply - 1 : null}
                  showClock={false}
                  surface="#1e1e1e"
                  fill
                  onSelectMove={isHost ? (index) => navigate(index + 1) : undefined}
                />
                {state.moves.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-[#9f9a92]">
                    برای شروع، حرکات را روی تخته انجام دهید یا یک بازی بارگذاری کنید.
                  </p>
                ) : null}
              </div>
            ) : null}

            {tab === 'members' ? (
              <div className="space-y-2 p-2">
                <ul className="divide-y divide-[#3f3b38]">
                  {session.participants.map((participant) => (
                    <li key={participant.id} className="py-2">
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="flex shrink-0 items-center gap-[2px]"
                        >
                          {[0, 1, 2, 3].map((bar) => (
                            <span
                              key={bar}
                              className="rounded-[1px]"
                              style={{
                                height: 12,
                                width: 3,
                                backgroundColor: participant.online
                                  ? '#f0f0f0'
                                  : '#4a4744',
                              }}
                            />
                          ))}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-left text-sm font-semibold text-[#f0f0f0]">
                          {participant.name}
                          {participant.id === session.me.id ? ' (شما)' : ''}
                        </span>
                        {participant.micMuted ? (
                          <span
                            title="بی‌صدا"
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] bg-red-950/60 text-red-200"
                          >
                            <MicOff className="h-3 w-3" />
                          </span>
                        ) : null}
                        {participant.role === 'host' || participant.control === 'none' ? null : (
                          <span className="shrink-0 rounded-[3px] bg-[#2F2C29] px-1.5 py-0.5 text-[10px] text-[#b9b5ae]">
                            {CONTROL_LABELS[participant.control]}
                          </span>
                        )}
                        {isHost && participant.role === 'student' ? (
                          <button
                            type="button"
                            aria-haspopup="menu"
                            aria-expanded={memberMenu?.participantId === participant.id}
                            aria-label={`مدیریت ${participant.name}`}
                            title={`مدیریت ${participant.name}`}
                            onClick={(event) =>
                              openMemberMenu(participant, event.currentTarget)
                            }
                            className={[
                              'flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] transition-colors',
                              memberMenu?.participantId === participant.id
                                ? 'bg-[#403d39] text-[#f0f0f0]'
                                : 'text-[#b9b5ae] hover:bg-[#403d39] hover:text-[#f0f0f0]',
                            ].join(' ')}
                          >
                            <MoreVertical className="h-4 w-4" />
                          </button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
                <p className="px-1 text-[10px] text-[#9f9a92]">
                  ظرفیت این کلاس:{' '}
                  {session.participants.length.toLocaleString('fa-IR')} از{' '}
                  {(room.maxParticipants ?? session.participants.length).toLocaleString('fa-IR')}{' '}
                  نفر
                </p>
                {isHost ? (
                  <>
                    <ToolToggle
                      label="ورود آزاد دانش‌آموزان"
                      description={
                        room.mode === 'offline'
                          ? 'هر کسی روی این شبکه می‌تواند وارد شود.'
                          : 'هر کسی با لینک کلاس می‌تواند وارد شود.'
                      }
                      active={room.openEnrollment}
                      onClick={() =>
                        void controller.act({
                          type: 'set',
                          openEnrollment: !room.openEnrollment,
                        })
                      }
                    />
                    {room.mode === 'offline' ? (
                      <div className="rounded-[4px] bg-[#2F2C29] px-2.5 py-3 text-center">
                        <span className="block text-[10px] font-bold text-[#b9b5ae]">
                          ورود با QR
                        </span>
                        <div className="mx-auto mt-2 w-fit rounded-[3px] bg-white p-2">
                          <QRCode
                            value={roomLink}
                            size={136}
                            bgColor="#ffffff"
                            fgColor="#1e1e1e"
                          />
                        </div>
                        <p className="mt-2 text-[10px] leading-5 text-[#9f9a92]">
                          دانش‌آموزان QR را اسکن کنند یا در تب «آفلاین» روی «پیوستن به
                          کلاس» بزنند.
                        </p>
                        <button
                          type="button"
                          onClick={() => setQrOpen(true)}
                          className="mt-1 text-[10px] font-semibold text-[#E8E2D4] underline-offset-4 hover:underline"
                        >
                          نمایش بزرگ QR
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="rounded-[4px] bg-[#2F2C29] px-2.5 py-2 text-right">
                          <span className="block text-[10px] text-[#9f9a92]">
                            شناسه کلاس
                          </span>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <span
                              dir="ltr"
                              className="min-w-0 break-all font-mono text-xs text-[#E8E2D4]"
                            >
                              {room.roomId}
                            </span>
                            <button
                              type="button"
                              onClick={() => void copyRoomId()}
                              aria-label={copiedId ? 'شناسه کپی شد' : 'کپی شناسه کلاس'}
                              title={copiedId ? 'شناسه کپی شد' : 'کپی شناسه کلاس'}
                              className="grid h-6 w-6 shrink-0 place-items-center rounded-[3px] text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]"
                            >
                              {copiedId ? (
                                <Check className="h-3.5 w-3.5" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void copyLink()}
                          className="flex w-full items-center justify-center gap-2 rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] px-2.5 py-2 text-xs font-semibold text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0]"
                          title="کپی لینک کلاس"
                        >
                          {copied ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span>{copied ? 'لینک کپی شد' : 'کپی لینک کلاس'}</span>
                        </button>
                      </>
                    )}
                  </>
                ) : null}
                {students.length === 0 ? (
                  <p className="px-1 text-[11px] text-[#9f9a92]">
                    هنوز دانش‌آموزی وارد نشده است.
                  </p>
                ) : null}
              </div>
            ) : null}

            {tab === 'chat' ? (
              <div className="flex h-[min(60vh,520px)] flex-col">
                <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
                  {controller.hasOlderChats && chatEvents.length > 0 ? (
                    <div className="flex justify-center pb-1">
                      <button
                        type="button"
                        onClick={() => void controller.loadOlderChats()}
                        disabled={controller.loadingOlderChats}
                        className="rounded-[4px] border border-[#3f3b38] px-3 py-1.5 text-[10px] font-semibold text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:opacity-50"
                      >
                        {controller.loadingOlderChats
                          ? 'در حال بارگذاری…'
                          : 'بارگذاری پیام‌های قدیمی‌تر'}
                      </button>
                    </div>
                  ) : null}
                  {chatEvents.length === 0 ? (
                    <p className="pt-2 text-center text-xs text-[#9f9a92]">
                      هنوز پیامی نیست.
                    </p>
                  ) : (
                    chatEvents.map((event) => {
                      const text = typeof event.payload.text === 'string' ? event.payload.text : ''
                      const mine = event.senderId === session.me.id
                      return (
                        <div
                          key={event.id}
                          className={[
                            'max-w-[92%] rounded-[4px] px-3 py-2 text-xs',
                            mine
                              ? 'mr-auto bg-[#4a4744] text-[#f0f0f0]'
                              : 'bg-[#403d39] text-[#f0f0f0]',
                          ].join(' ')}
                        >
                          {!mine ? (
                            <p className="mb-0.5 text-[10px] font-semibold text-[#b9b5ae]">
                              {event.senderName}
                            </p>
                          ) : null}
                          <p className="whitespace-pre-wrap break-words">{text}</p>
                          {!mine ? (
                            <ChatReportButton
                              scope="classroom"
                              roomId={room.roomId}
                              messageId={String(event.id)}
                              reportedUsername={event.senderName ?? undefined}
                              excerpt={text}
                            />
                          ) : null}
                        </div>
                      )
                    })
                  )}
                  <div ref={chatEndRef} />
                </div>
                {session.me.chatMuted ? (
                  <p className="border-t border-[#3f3b38] px-3 py-2 text-[11px] text-[#f0b4b4]">
                    مربی ارسال پیام شما را بسته است.
                  </p>
                ) : null}
                <div className="flex gap-1.5 border-t border-[#3f3b38] p-2">
                  <input
                    value={chatText}
                    onChange={(event) => setChatText(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void sendChat()
                      }
                    }}
                    disabled={session.me.chatMuted}
                    placeholder={
                      session.me.chatMuted ? 'ارسال پیام بسته است' : 'پیام به کلاس…'
                    }
                    className="min-w-0 flex-1 rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] px-2.5 py-2 text-xs text-[#f0f0f0] outline-none placeholder:text-[#9f9a92] focus:border-[#2F6A66] disabled:cursor-not-allowed disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => void sendChat()}
                    disabled={session.me.chatMuted}
                    className="rounded-[4px] bg-[#2F6A66] px-3 py-2 text-xs font-semibold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    ارسال
                  </button>
                </div>
              </div>
            ) : null}

            {tab === 'call' ? (
              <div className="p-3">
                <p className="mb-2 rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] px-2.5 py-2 text-[10px] leading-5 text-[#9f9a92]">
                  صدای شما فقط به‌صورت هم‌زمان برای اعضای همین کلاس پخش می‌شود و
                  تماس ضبط یا ذخیره نمی‌شود. با پیوستن، این پخش هم‌زمان را می‌پذیرید.
                </p>
                {!media.inCall ? (
                  <div className="rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-3">
                    <p className="text-sm font-semibold text-[#f0f0f0]">
                      تماس صوتی کلاس
                    </p>
                    <p className="mt-1 text-[11px] leading-5 text-[#9f9a92]">
                      برای شنیدن صدای مربی، به تماس صوتی بپیوندید. مرورگر فقط برای میکروفون
                      اجازه می‌خواهد.
                    </p>
                    {media.permissionError ? (
                      <p className="mt-2 text-[11px] text-red-300">{media.permissionError}</p>
                    ) : null}
                    {callTooLarge ? (
                      <p className="mt-2 rounded-[4px] border border-[#7a623b] bg-[#3a3020] px-2.5 py-2 text-[10px] leading-5 text-[#f0dca8]">
                        تماس هم‌زمان برای حداکثر{' '}
                        {callLimit.toLocaleString('fa-IR')} نفر است.
                        کلاس بزرگ‌تر به SFU نیاز دارد؛ فعلاً فقط تخته و چت را استفاده کنید.
                      </p>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void media.joinCall()}
                      disabled={media.joining || callTooLarge}
                      className="mt-3 w-full rounded-[4px] bg-[#2F6A66] px-3 py-2 text-sm font-semibold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78] disabled:opacity-60"
                    >
                      {media.joining ? 'در حال باز کردن میکروفون…' : 'پیوستن به تماس صوتی'}
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5">
                      {media.localStream ? (
                        <AudioTile label="شما" micOn={media.micOn} />
                      ) : null}
                      {Object.keys(media.remoteStreams).map((participantId) => {
                        const participant = session.participants.find(
                          (entry) => entry.id === participantId,
                        )
                        return (
                          <AudioTile
                            key={participantId}
                            label={participant?.name ?? 'شرکت‌کننده'}
                            micOn={participant?.micMuted ? false : media.remoteAudio[participantId]}
                          />
                        )
                      })}
                    </div>
                    {Object.keys(media.remoteStreams).length === 0 ? (
                      <p className="mt-2 rounded-[4px] border border-dashed border-[#3f3b38] px-3 py-4 text-center text-[11px] text-[#9f9a92]">
                        در انتظار پیوستن بقیه به تماس…
                      </p>
                    ) : null}
                    <div className="mt-2 flex gap-1.5">
                      <button
                        type="button"
                        onClick={media.toggleMic}
                        disabled={session.me.micMuted}
                        title={
                          session.me.micMuted
                            ? 'صدای شما توسط مربی بسته شده است.'
                            : undefined
                        }
                        className={[
                          'flex-1 rounded-[4px] px-2 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                          media.micOn
                            ? 'bg-[#2F2C29] text-[#b9b5ae] hover:bg-[#403d39]'
                            : 'bg-red-950/70 text-red-200 hover:bg-red-900/60',
                        ].join(' ')}
                      >
                        {session.me.micMuted
                          ? 'صدا بسته شده'
                          : media.micOn
                            ? 'قطع میکروفون'
                            : 'وصل میکروفون'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void media.leaveCall()}
                        className="flex-1 rounded-[4px] bg-red-900/70 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-800/80"
                      >
                        خروج
                      </button>
                    </div>
                    <p className="mt-1.5 text-center text-[10px] text-[#9f9a92]">
                      تماس ضبط یا ذخیره نمی‌شود.
                    </p>
                  </>
                )}
              </div>
            ) : null}

            {tab === 'tools' && isHost ? (
              <div className="space-y-3 p-3">
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold text-[#b9b5ae]">تحلیل</p>
                  {coachPlayingMatch ? (
                    <p
                      role="status"
                      className="mb-1.5 rounded-[4px] border border-[#7a623b] bg-[#3a3020] px-2.5 py-2 text-[11px] leading-5 text-[#f0dca8]"
                    >
                      شما در این مسابقه بازی می‌کنید؛ ارزیابی و فلش موتور تا پایان مسابقه خاموش
                      است.
                    </p>
                  ) : null}
                  <div className="space-y-1">
                    <ToolToggle
                      label="ارزیابی مربی"
                      description={
                        coachPlayingMatch
                          ? 'در مسابقهٔ فعال، تحلیل برای حفظ انصاف خاموش است.'
                          : 'ارزیابی موتور فقط روی مرورگر شما محاسبه می‌شود.'
                      }
                      active={!coachPlayingMatch && state.onlyCoach}
                      disabled={coachPlayingMatch}
                      onClick={() =>
                        void controller.act({
                          type: 'set',
                          onlyCoach: !state.onlyCoach,
                        })
                      }
                    />
                    <ToolToggle
                      label="نمایش تحلیل به کلاس"
                      description={
                        coachPlayingMatch
                          ? 'در مسابقهٔ فعال، تحلیل برای حفظ انصاف خاموش است.'
                          : state.onlyCoach
                            ? 'ارزیابی و بهترین حرکت برای دانش‌آموزان نمایش داده می‌شود.'
                            : 'ابتدا ارزیابی مربی را روشن کنید.'
                      }
                      active={!coachPlayingMatch && state.shareAnalysis}
                      disabled={coachPlayingMatch || !state.onlyCoach}
                      onClick={() =>
                        void controller.act({
                          type: 'set',
                          shareAnalysis: !state.shareAnalysis,
                        })
                      }
                    />
                  </div>
                  {!coachPlayingMatch ? (
                    <div className="mt-1.5 rounded-[4px] bg-[#2F2C29] px-2.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#f0f0f0]">عمق تحلیل</span>
                        <span className="text-[10px] text-[#9f9a92]">
                          عمق فعلی: {toPersianNumber(engineDepth)}
                        </span>
                      </div>
                      <div className="mt-1.5 grid grid-cols-3 gap-1">
                        {CLASSROOM_ENGINE_DEPTHS.map((step) => {
                          const selected = engineDepth === step.depth
                          return (
                            <button
                              key={step.depth}
                              type="button"
                              onClick={() => chooseEngineDepth(step.depth)}
                              aria-pressed={selected}
                              className={[
                                'flex flex-col items-center rounded-[3px] px-1 py-1.5 text-[11px] font-semibold transition-colors',
                                selected
                                  ? 'bg-[#3A7D78]/25 text-[#E8E2D4]'
                                  : 'bg-[#262626] text-[#b9b5ae] hover:bg-[#403d39] hover:text-[#f0f0f0]',
                              ].join(' ')}
                            >
                              <span>{step.label}</span>
                              <span className="text-[9px] font-normal opacity-70">
                                {toPersianNumber(step.depth)}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>

                <div>
                  <p className="mb-1.5 text-[11px] font-semibold text-[#b9b5ae]">تخته</p>
                  <div className="mb-1.5">
                    <ToolToggle
                      label="دسترسی دانش‌آموزان"
                      description={
                        state.studentDrawing
                          ? 'دانش‌آموزان می‌توانند روی تخته رسم کنند و همه آن را می‌بینند.'
                          : 'رسم دانش‌آموزان فقط روی صفحهٔ خودشان است و برای کلاس نمایش داده نمی‌شود.'
                      }
                      active={state.studentDrawing}
                      onClick={() =>
                        void controller.act({
                          type: 'set',
                          studentDrawing: !state.studentDrawing,
                        })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <ToolButton
                      onClick={() =>
                        void controller.act({
                          type: 'set',
                          orientation: state.orientation === 'white' ? 'black' : 'white',
                        })
                      }
                      icon={<RefreshCw className="h-3.5 w-3.5" />}
                      label="چرخش تخته"
                    />
                    <ToolButton
                      onClick={() => setDrawMode((value) => !value)}
                      active={drawMode}
                      icon={<Pencil className="h-3.5 w-3.5" />}
                      label="قلم"
                    />
                    <ToolButton
                      onClick={clearOwnDrawing}
                      disabled={!hasDrawing(ownDrawing) && !hasDrawing(otherDrawing)}
                      icon={<Eraser className="h-3.5 w-3.5" />}
                      label="پاک‌کردن رسم"
                    />
                    <ToolButton
                      onClick={() => setConfirmAction('resetBoard')}
                      disabled={matchActive}
                      icon={<RotateCcw className="h-3.5 w-3.5" />}
                      label="شروع دوباره"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-center text-[10px] leading-5 text-[#9f9a92]">
                    {isMac
                      ? 'برای رسم: Control+کلیک یا کلیک دوانگشتی روی تاچ‌پد؛ یا قلم.'
                      : 'برای رسم: راست‌کلیک یا کلیک دوانگشتی روی تاچ‌پد؛ یا قلم.'}
                  </p>
                  <p className="text-center text-[10px] leading-5 text-[#9f9a92]">
                    برای جلو و عقب بردن بازی، کلیدهای ← و → را هم می‌توانید بزنید.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 text-[10px] text-[#9f9a92]">
                    <span>رنگ:</span>
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-[2px] bg-[#f5b842]/60" /> پیش‌فرض
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-[2px] bg-[#8bc63f]/60" /> Shift
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-[2px] bg-[#3b82f6]/60" />{' '}
                      {isMac ? 'Option (⌥)' : 'Alt'}
                    </span>
                  </div>
                </div>
              </div>
            ) : null}

            {tab === 'openings' && isHost ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="border-b border-[#3f3b38] px-3 py-2">
                  <p className="text-xs font-bold text-[#f0f0f0]">آغازهای معروف</p>
                  <p className="mt-0.5 text-[10px] text-[#9f9a92]">
                    {toPersianNumber(openings.length)} آغاز برای نمایش روی تخته؛ یکی را
                    انتخاب کنید.
                  </p>
                </div>
                <div className="border-b border-[#3f3b38] px-2 py-2">
                  <input
                    value={openingQuery}
                    onChange={(event) => setOpeningQuery(event.target.value)}
                    placeholder="جست‌وجوی آغاز…"
                    className="w-full rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] px-2.5 py-2 text-xs text-[#f0f0f0] outline-none placeholder:text-[#9f9a92] focus:border-[#2F6A66]"
                  />
                </div>
                <div
                  className={[
                    'min-h-0 flex-1 space-y-2 overflow-y-auto p-2',
                    matchActive ? 'pointer-events-none opacity-50' : '',
                  ].join(' ')}
                >
                  {uploadItems.length > 0 ? (
                    <div>
                      <p className="mb-1.5 px-1 text-[10px] font-semibold text-[#b9b5ae]">
                        بازی‌های بارگذاری‌شده
                      </p>
                      <div className="space-y-1">
                        {uploadItems.map((upload) => {
                          const active = activeUploadKey === upload.key
                          return (
                            <button
                              key={upload.key}
                              type="button"
                              aria-pressed={active}
                              onClick={() => {
                                setAutoPlay(false)
                                void controller.act({
                                  type: 'load',
                                  ...(upload.pgn ? { pgn: upload.pgn } : { fen: upload.fen }),
                                })
                              }}
                              className={[
                                'w-full rounded-[4px] border p-2 text-right transition-colors',
                                active
                                  ? 'border-[#2F6A66] bg-[#2F6A66]/15'
                                  : 'border-transparent bg-[#2F2C29] hover:bg-[#403d39]',
                              ].join(' ')}
                            >
                              <span className="flex items-center gap-2">
                                <span
                                  className={[
                                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px]',
                                    active
                                      ? 'bg-[#2F6A66] text-[#E8E2D4]'
                                      : 'bg-[#1e1e1e] text-[#b9b5ae]',
                                  ].join(' ')}
                                >
                                  <Upload className="h-3.5 w-3.5" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block text-xs font-semibold text-[#f0f0f0]">
                                    بازی بارگذاری‌شده
                                  </span>
                                  <span
                                    className="mt-0.5 block truncate text-[10px] text-[#9f9a92]"
                                    dir="ltr"
                                  >
                                    {upload.preview}
                                  </span>
                                </span>
                                <span className="shrink-0 rounded-[3px] bg-[#2F2C29] px-1.5 py-0.5 font-mono text-[9px] text-[#b9b5ae]">
                                  {upload.pgn ? 'PGN' : 'FEN'}
                                </span>
                                {active ? (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-[#2F6A66]" />
                                ) : null}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : null}

                  {openingGroups.map((group) => (
                    <div key={group.category} className="space-y-1">
                      <p className="mb-1.5 px-1 text-[10px] font-semibold text-[#b9b5ae]">
                        {group.label}
                      </p>
                      {group.items.map((opening) => {
                        const active = activeOpeningId === opening.id
                        return (
                          <button
                            key={opening.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              setAutoPlay(false)
                              void controller.act({ type: 'load', pgn: opening.pgn })
                            }}
                            className={[
                              'w-full rounded-[4px] border px-2 py-2 text-right transition-colors',
                              active
                                ? 'border-[#2F6A66] bg-[#2F6A66]/15'
                                : 'border-transparent bg-[#2F2C29] hover:bg-[#403d39]',
                            ].join(' ')}
                          >
                            <span className="flex items-center gap-2">
                              <span
                                className={[
                                  'flex h-6 w-9 shrink-0 items-center justify-center rounded-[3px] font-mono text-[9px]',
                                  active
                                    ? 'bg-[#2F6A66] text-[#E8E2D4]'
                                    : 'bg-[#1e1e1e] text-[#b9b5ae]',
                                ].join(' ')}
                              >
                                {opening.eco}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs font-semibold text-[#f0f0f0]">
                                  {opening.name}
                                </span>
                                <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[#9f9a92]">
                                  <span className="truncate" dir="ltr">
                                    {opening.nameEn}
                                  </span>
                                  <span className="shrink-0">·</span>
                                  <span className="shrink-0">
                                    {opening.side === 'white' ? 'سفید' : 'سیاه'}
                                  </span>
                                  <span className="shrink-0">·</span>
                                  <span className="shrink-0">
                                    {toPersianNumber(opening.plies)} حرکت
                                  </span>
                                </span>
                              </span>
                              {active ? (
                                <Check className="h-3.5 w-3.5 shrink-0 text-[#2F6A66]" />
                              ) : null}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  ))}

                  {filteredOpenings.length === 0 ? (
                    <p className="rounded-[4px] border border-dashed border-[#3f3b38] px-2.5 py-3 text-center text-[10px] text-[#9f9a92]">
                      آغازی با این نام پیدا نشد.
                    </p>
                  ) : null}
                </div>
                <div className="border-t border-[#3f3b38] p-2">
                  <button
                    type="button"
                    onClick={() => setLoadOpen(true)}
                    disabled={matchActive}
                    className="flex w-full items-center justify-center gap-1.5 rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-xs font-semibold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>بارگذاری بازی</span>
                  </button>
                </div>
              </div>
            ) : null}

            {tab === 'settings' ? <ClassroomSettingsPanel /> : null}
            </div>
          </aside>
        </section>
      </div>

      {loadOpen ? (
        <LoadDialog
          onClose={() => setLoadOpen(false)}
          onLoad={(payload) => {
            setAutoPlay(false)
            setLoadOpen(false)
            void controller.act({ type: 'load', ...payload }).then((loaded) => {
              if (!loaded) return
              rememberUpload(payload)
              setTab('openings')
            })
          }}
        />
      ) : null}

      <ClassroomQrDialog
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        url={roomLink}
        title={room.title}
      />

      <ClassroomConfirmDialog
        open={confirmAction !== null}
        title={confirmAction === 'endMatch' ? 'پایان مسابقه' : 'شروع دوباره تخته'}
        message={
          confirmAction === 'endMatch'
            ? 'مسابقهٔ فعلی پایان یابد؟ نتیجهٔ مسابقه ثبت می‌شود و تخته در همان وضعیت می‌ماند.'
            : 'تخته به وضعیت شروع برگردد؟ حرکات و رسم‌های فعلی پاک می‌شوند.'
        }
        confirmLabel={confirmAction === 'endMatch' ? 'پایان مسابقه' : 'شروع دوباره'}
        busy={confirmBusy}
        danger={confirmAction === 'resetBoard'}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          if (confirmAction === 'endMatch') void endMatch()
          else if (confirmAction === 'resetBoard') void resetBoard()
        }}
      />

      <ClassroomLeaveDialog
        open={leaveOpen}
        isHost={isHost}
        busy={leaveBusy}
        error={leaveError}
        onClose={() => setLeaveOpen(false)}
        onLeave={() => void leave('leave')}
        onCloseClass={() => void leave('close')}
      />

      {matchTarget ? (
        <ClassroomMatchDialog
          participant={matchTarget}
          participants={session.participants}
          busy={matchBusy}
          onClose={() => setMatchTargetId(null)}
          onStart={(input) => void startMatch(input)}
        />
      ) : null}

      {memberMenu && menuParticipant ? (
        <ClassroomMemberMenu
          participant={menuParticipant}
          top={memberMenu.top}
          left={memberMenu.left}
          busy={memberBusy}
          matchActive={matchActive}
          onClose={() => setMemberMenu(null)}
          onControl={(control) =>
            void applyMemberAction({
              type: 'control',
              participantId: menuParticipant.id,
              control,
            })
          }
          onModerate={(patch) =>
            void applyMemberAction(
              {
                type: 'moderate',
                participantId: menuParticipant.id,
                ...patch,
              },
              { keepMenuOpen: true },
            )
          }
          onKick={(durationMs) =>
            void applyMemberAction({
              type: 'kick',
              participantId: menuParticipant.id,
              durationMs,
            })
          }
          onStartMatch={() => {
            setMemberMenu(null)
            setMatchTargetId(menuParticipant.id)
          }}
        />
      ) : null}
    </div>
  )
}
