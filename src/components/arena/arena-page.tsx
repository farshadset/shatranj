'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowRight,
  Bell,
  BellOff,
  CalendarClock,
  Crown,
  HelpCircle,
  ListOrdered,
  Loader2,
  Medal,
  Swords,
  Trophy,
  Users,
  X,
} from 'lucide-react'

import { PageRail } from '@/components/home/page-rail'
import { useVisiblePoll } from '@/hooks/use-visible-poll'
import {
  ArenaClientError,
  claimArenaRoom,
  fetchArenaState,
  fetchArenaTimeline,
  joinArenaQueue,
  leaveArenaQueue,
  setArenaReminder,
} from '@/lib/arena/client'
import { writeArenaRoomContext } from '@/lib/arena/room-context'
import type {
  ArenaCategory,
  ArenaCategoryTimeline,
  ArenaEventView,
  ArenaMatchView,
  ArenaQueueView,
  ArenaState,
  ArenaStateResponse,
  ArenaTimeline,
} from '@/lib/arena/types'
import { findBoardSkin } from '@/lib/chess/board-skins'
import { useBoardSkin } from '@/lib/chess/board-skin-preference'
import { pieceFileName, pieceImagePath } from '@/lib/chess/piece-skins'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'
import { writeStoredSession, readStoredSession } from '@/lib/chess/session-storage'
import { formatArenaSchedule } from '@/lib/arena/schedule'
import { toPersianDigits } from '@/lib/news/format'

type ArenaPanel = 'standings' | 'games'
type ArenaListTab = 'active' | 'upcoming' | 'history'

const CATEGORY_LABEL: Record<ArenaCategory, string> = {
  bullet: 'بولت',
  blitz: 'بلیتز',
  rapid: 'راپید',
}

const CATEGORY_ICON: Record<ArenaCategory, string> = {
  bullet: '/icons/time-controls/bullet.webp',
  blitz: '/icons/time-controls/blitz.webp',
  rapid: '/icons/time-controls/rapid.webp',
}

const primaryButton =
  'inline-flex items-center justify-center gap-2 rounded-[4px] bg-[#2F6A66] px-4 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)] disabled:cursor-not-allowed disabled:opacity-50'
const secondaryButton =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-[#4d4d4d] hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-50'
const reminderActiveButton =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-300/60 bg-sky-400/10 px-3 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-400/20 disabled:cursor-not-allowed disabled:opacity-50'

const ARENA_LIST_TABS: Array<{ id: ArenaListTab; label: string }> = [
  { id: 'active', label: 'جاری' },
  { id: 'upcoming', label: 'به‌زودی' },
  { id: 'history', label: 'گذشته' },
]

function fa(value: string | number): string {
  return toPersianDigits(String(value))
}

function rawTimeControlLabel(ms: number, incrementMs: number): string {
  const minutes = ms / 60_000
  const base = Number.isInteger(minutes)
    ? String(minutes)
    : String(Number(minutes.toFixed(2)))
  return `${base}|${incrementMs / 1000}`
}

function ratingRangeLabel(min: number, max: number | null): string {
  return max === null ? `${fa(min)}+` : `${fa(min)} تا ${fa(max)}`
}

function scoreGlyph(value: number): string {
  if (value === 0.5) return '½'
  return String(value)
}

function countdownLabel(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) {
    return `${fa(hours)}:${fa(String(minutes).padStart(2, '0'))}:${fa(
      String(seconds).padStart(2, '0'),
    )}`
  }
  return `${fa(String(minutes).padStart(2, '0'))}:${fa(
    String(seconds).padStart(2, '0'),
  )}`
}

function MiniAvatar({
  name,
  size = 'sm',
}: {
  name: string
  size?: 'sm' | 'md' | 'lg'
}) {
  const seed = Array.from(name).reduce(
    (total, character) => (total * 31 + character.charCodeAt(0)) % 360,
    0,
  )
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-md border border-slate-600/60 font-black text-white ${
        size === 'lg'
          ? 'h-10 w-10 rounded-lg text-xs sm:h-12 sm:w-12 sm:text-sm'
          : size === 'md'
            ? 'h-7 w-7 text-[10px] sm:h-9 sm:w-9 sm:text-xs'
            : 'h-6 w-6 text-[10px]'
      }`}
      style={{ background: `hsl(${seed} 45% 22%)` }}
    >
      {Array.from(name.trim())[0]?.toUpperCase() ?? '?'}
    </span>
  )
}

function SeatMark({ seat }: { seat: 'white' | 'black' }) {
  return seat === 'white' ? (
    <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-[3px] bg-slate-100" />
  ) : (
    <span
      aria-hidden="true"
      className="h-3 w-3 shrink-0 rounded-[3px] border border-slate-400 bg-slate-950"
    />
  )
}

function PlayerLine({
  name,
  rating,
  seat,
}: {
  name: string
  rating: number
  seat: 'white' | 'black'
}) {
  return (
    <p className="flex min-w-0 items-center gap-2 text-xs text-slate-300">
      <MiniAvatar name={name} />
      <SeatMark seat={seat} />
      <span className="truncate font-semibold text-slate-200" dir="ltr">
        {name}
      </span>
      <span className="shrink-0 text-slate-400" dir="ltr">
        ({rating})
      </span>
    </p>
  )
}

function BoardPreviewSquares({ fen, color }: { fen: string; color: 'white' | 'black' }) {
  const { skinId: boardSkinId } = useBoardSkin()
  const board = findBoardSkin(boardSkinId)
  const { skinId: pieceSkinId } = usePieceSkin()
  const squares = useMemo(() => {
    const ranks = fen.split(' ')[0]?.split('/') ?? []
    const pieces: Array<{ color: string; kind: string; rank: number; file: number }> = []
    ranks.slice(0, 8).forEach((rank, rankIndex) => {
      let fileIndex = 0
      for (const ch of rank) {
        const digit = Number(ch)
        if (Number.isFinite(digit) && digit > 0) {
          fileIndex += digit
          continue
        }
        const isWhite = ch === ch.toUpperCase()
        pieces.push({
          color: isWhite ? 'w' : 'b',
          kind: ch.toLowerCase().toUpperCase(),
          rank: rankIndex,
          file: fileIndex,
        })
        fileIndex += 1
      }
    })
    return pieces
  }, [fen])

  const flip = color !== 'white'
  return (
    <div aria-hidden="true" className="relative h-full w-full overflow-hidden">
      <div className="grid h-full w-full grid-cols-8 grid-rows-8">
        {Array.from({ length: 64 }, (_, i) => {
          const rank = Math.floor(i / 8)
          const file = i % 8
          const light = (rank + file) % 2 === 0
          return <span key={i} style={{ background: light ? board.light : board.dark }} />
        })}
      </div>
      {squares.map((piece) => {
        const fromBottom = flip ? piece.rank : 7 - piece.rank
        const fromLeft = flip ? 7 - piece.file : piece.file
        return (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={`${piece.rank}-${piece.file}`}
            src={pieceImagePath(pieceSkinId, pieceFileName(`${piece.color}${piece.kind}`))}
            alt=""
            draggable={false}
            className="absolute select-none"
            style={{
              bottom: `${fromBottom * 12.5}%`,
              left: `${fromLeft * 12.5}%`,
              width: '12.5%',
              height: '12.5%',
            }}
          />
        )
      })}
    </div>
  )
}

function IconTile({
  children,
  tone,
}: {
  children: ReactNode
  tone: 'amber' | 'sky' | 'emerald'
}) {
  const tones: Record<string, string> = {
    amber: 'bg-amber-400/10 text-amber-300',
    sky: 'bg-sky-400/10 text-sky-300',
    emerald: 'bg-emerald-400/10 text-emerald-300',
  }
  return (
    <span
      className={`grid h-[34px] w-[34px] shrink-0 place-items-center rounded-lg ${tones[tone]}`}
    >
      {children}
    </span>
  )
}

function StatCard({
  icon,
  label,
  value,
  caption,
  captionClassName,
}: {
  icon: ReactNode
  label: string
  value: string
  caption?: string
  captionClassName?: string
}) {
  return (
    <div className="rounded-xl bg-[#2A2A2A] px-3 py-3">
      <div className="flex items-center justify-between gap-2.5" dir="ltr">
        {icon}
        <div className="min-w-0 text-right">
          <p className="text-[10px] font-bold text-slate-400">{label}</p>
          <p className="mt-0.5 text-base font-bold leading-tight text-slate-100">{value}</p>
        </div>
      </div>
      {caption ? (
        <p className={`mt-2 text-[10px] ${captionClassName ?? 'text-slate-500'}`}>{caption}</p>
      ) : null}
    </div>
  )
}

function ArenaTabButton({
  active,
  onClick,
  count,
  testId,
  children,
}: {
  active: boolean
  onClick: () => void
  count?: number
  testId: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      data-testid={testId}
      className={`-mb-px flex-1 whitespace-nowrap border-b-2 px-2 py-2 text-xs font-semibold transition sm:px-3 sm:text-sm ${
        active
          ? 'border-sky-300 text-white'
          : 'border-transparent text-slate-400 hover:text-slate-200'
      }`}
    >
      {children}
      {typeof count === 'number' ? (
        <span
          className={`ms-1.5 text-[10px] font-bold ${
            active ? 'text-sky-300' : 'text-slate-500'
          }`}
        >
          {fa(count)}
        </span>
      ) : null}
    </button>
  )
}

export function ArenaPage({ initialArenaId = null }: { initialArenaId?: string | null }) {
  const router = useRouter()
  const detailMode = initialArenaId !== null
  const [state, setState] = useState<ArenaState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [timeline, setTimeline] = useState<ArenaTimeline | null>(null)
  const [timelineLoading, setTimelineLoading] = useState(true)
  const [timelineError, setTimelineError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [claiming, setClaiming] = useState(false)
  const [nowMs, setNowMs] = useState(0)
  const [storedSeatReady, setStoredSeatReady] = useState(false)
  const [panel, setPanel] = useState<ArenaPanel>('standings')
  const [listTab, setListTab] = useState<ArenaListTab>('active')
  const selectedIdRef = useRef<string | null>(initialArenaId)
  const requestedArenaIdRef = useRef<string | null>(initialArenaId)
  const navigatedRef = useRef(false)
  const claimAttemptedRef = useRef<string | null>(null)
  const listTabInitializedRef = useRef(false)

  const applyResponse = useCallback(
    (response: ArenaStateResponse) => {
      setState(response.state)
      setNowMs(Date.now())
      if (response.state.selected) {
        const nextId = response.state.selected.arena.id
        if (selectedIdRef.current !== null && selectedIdRef.current !== nextId) {
          setPanel('standings')
        }
        selectedIdRef.current = nextId
      }
      const handoff = response.room
      if (handoff && !navigatedRef.current) {
        navigatedRef.current = true
        writeStoredSession({ roomId: handoff.roomId, session: handoff.session })
        writeArenaRoomContext({
          arenaId: handoff.arenaId,
          matchId: handoff.matchId,
          arenaTitle: handoff.arenaTitle,
          roomId: handoff.roomId,
        })
        router.push(`/online?room=${encodeURIComponent(handoff.roomId)}`)
      }
    },
    [router],
  )

  const load = useCallback(
    async (options: { silent?: boolean; arenaId?: string | null } = {}) => {
      const silent = options.silent ?? false
      const arenaId =
        options.arenaId !== undefined ? options.arenaId : selectedIdRef.current
      if (!silent) {
        setError(null)
        setLoading(true)
      }
      try {
        const response = await fetchArenaState(arenaId)
        applyResponse(response)
      } catch (loadError: unknown) {
        if (!silent) {
          setError(
            loadError instanceof ArenaClientError
              ? loadError.message
              : 'وضعیت آرنا خوانده نشد.',
          )
        }
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [applyResponse],
  )

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (initialArenaId === requestedArenaIdRef.current) return
    requestedArenaIdRef.current = initialArenaId
    if (initialArenaId && initialArenaId === selectedIdRef.current) return
    void load({ arenaId: initialArenaId })
  }, [initialArenaId, load])

  useEffect(() => {
    const tick = () => setNowMs(Date.now())
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [])

  useVisiblePoll(() => load({ silent: true }), 3_000)

  const loadTimeline = useCallback(async () => {
    try {
      const result = await fetchArenaTimeline()
      setTimeline(result)
      setTimelineError(null)
    } catch (timelineLoadError: unknown) {
      setTimelineError(
        timelineLoadError instanceof ArenaClientError
          ? timelineLoadError.message
          : 'بازیکنان برتر این ماه خوانده نشدند.',
      )
    } finally {
      setTimelineLoading(false)
    }
  }, [])

  useVisiblePoll(() => loadTimeline(), 60_000, {
    enabled: !detailMode,
    runOnStart: true,
  })

  const myMatch = state?.myMatch ?? null
  const activeQueue = state?.myQueues[0] ?? null

  useEffect(() => {
    setStoredSeatReady(
      Boolean(myMatch?.roomId && readStoredSession(myMatch.roomId)),
    )
  }, [myMatch?.roomId])

  useEffect(() => {
    if (!state || listTabInitializedRef.current) return
    listTabInitializedRef.current = true
    if (state.active.length === 0) {
      setListTab(state.upcoming.length > 0 ? 'upcoming' : 'history')
    }
  }, [state])

  useEffect(() => {
    if (!myMatch || !myMatch.roomId) {
      claimAttemptedRef.current = null
      return
    }
    if (myMatch.color !== 'black') return
    if (navigatedRef.current) return
    if (readStoredSession(myMatch.roomId)) return
    const attemptKey = `${myMatch.matchId}:${myMatch.roomId}`
    if (claimAttemptedRef.current === attemptKey) return
    claimAttemptedRef.current = attemptKey
    setClaiming(true)
    setError(null)
    void claimArenaRoom(myMatch.matchId)
      .then((result) => {
        writeStoredSession({ roomId: result.roomId, session: result.session })
        writeArenaRoomContext({
          arenaId: result.arenaId,
          matchId: myMatch.matchId,
          arenaTitle: result.arenaTitle,
          roomId: result.roomId,
        })
        navigatedRef.current = true
        router.push(`/online?room=${encodeURIComponent(result.roomId)}`)
      })
      .catch((claimError: unknown) => {
        setError(
          claimError instanceof ArenaClientError
            ? claimError.message
            : 'ورود به بازی آرنا ممکن نشد.',
        )
      })
      .finally(() => setClaiming(false))
  }, [myMatch, router])

  useEffect(() => {
    if (!activeQueue) return
    const timer = window.setInterval(() => {
      void joinArenaQueue(activeQueue.arenaId)
        .then((response) => applyResponse(response))
        .catch(() => undefined)
    }, 25_000)
    return () => window.clearInterval(timer)
  }, [activeQueue, applyResponse])

  const openArena = useCallback(
    (arenaId: string) => {
      router.push(`/arena?arenaId=${encodeURIComponent(arenaId)}`)
    },
    [router],
  )

  const join = useCallback(async () => {
    const arenaId = state?.selected?.arena.id
    if (!arenaId || busy) return
    setBusy('join')
    setError(null)
    try {
      const response = await joinArenaQueue(arenaId)
      selectedIdRef.current = arenaId
      applyResponse(response)
    } catch (joinError: unknown) {
      setError(
        joinError instanceof ArenaClientError
          ? joinError.message
          : 'ورود به صف ممکن نشد.',
      )
    } finally {
      setBusy(null)
    }
  }, [applyResponse, busy, state?.selected?.arena.id])

  const leave = useCallback(async () => {
    const arenaId = state?.selected?.myQueue?.arenaId ?? activeQueue?.arenaId
    if (!arenaId || busy) return
    setBusy('leave')
    setError(null)
    try {
      const response = await leaveArenaQueue(arenaId)
      applyResponse(response)
    } catch (leaveError: unknown) {
      setError(
        leaveError instanceof ArenaClientError
          ? leaveError.message
          : 'خروج از صف ممکن نشد.',
      )
    } finally {
      setBusy(null)
    }
  }, [activeQueue?.arenaId, applyResponse, busy, state?.selected?.myQueue?.arenaId])

  const toggleReminder = useCallback(async () => {
    const arena = state?.selected?.arena
    if (!arena || busy) return
    setBusy('reminder')
    setError(null)
    try {
      const next = await setArenaReminder(arena.id, !arena.isReminder)
      setState(next)
      setNowMs(Date.now())
    } catch (reminderError: unknown) {
      setError(
        reminderError instanceof ArenaClientError
          ? reminderError.message
          : 'یادآوری ذخیره نشد.',
      )
    } finally {
      setBusy(null)
    }
  }, [busy, state?.selected?.arena])

  const resumeMatch = useCallback(() => {
    if (!myMatch?.roomId) return
    navigatedRef.current = true
    router.push(`/online?room=${encodeURIComponent(myMatch.roomId)}`)
  }, [myMatch?.roomId, router])

  const selected = state?.selected ?? null
  const selectedArena = selected?.arena ?? null
  const clock = nowMs > 0 ? nowMs : state ? Date.parse(state.now) : Date.now()
  const selectedPanel =
    selected && state && selectedArena ? (
      <section
        className="overflow-hidden rounded-xl border border-[#3A3A3A] bg-gradient-to-b from-[#242424] to-[#1B1B1B]"
        data-testid="arena-selected"
      >
        <ArenaHero
          arena={selectedArena}
          clock={clock}
          busy={busy}
          canQueue={selected.canQueue}
          blockReason={selected.blockReason}
          myQueue={selected.myQueue}
          hasViewer={Boolean(state.viewer)}
          onJoin={() => void join()}
          onLeave={() => void leave()}
          onToggleReminder={() => void toggleReminder()}
        />

        <div
          className="flex border-b border-[#3A3A3A] px-2 sm:px-3"
          role="tablist"
          aria-label="بخش‌های آرنا"
          data-testid="arena-tabs"
        >
          <ArenaTabButton
            active={panel === 'games'}
            onClick={() => setPanel('games')}
            count={selected.finishedMatchCount}
            testId="arena-tab-games"
          >
            بازی‌ها
          </ArenaTabButton>
          <ArenaTabButton
            active={panel === 'standings'}
            onClick={() => setPanel('standings')}
            count={selected.standings.length}
            testId="arena-tab-standings"
          >
            جدول امتیازها
          </ArenaTabButton>
        </div>

        <div
          key={`${selectedArena.id}:${panel}`}
          className="profile-tab-pane p-3 sm:p-4"
        >
          {panel === 'standings' ? (
            <StandingsCard selected={selected} />
          ) : (
            <ArenaGames selected={selected} />
          )}
        </div>
      </section>
    ) : null

  return (
    <main
      dir="rtl"
      className="flex min-h-screen flex-col bg-[#161616] text-[#f0f0f0] lg:flex-row"
      data-testid="arena-page"
    >
      <PageRail activeDestinationId="arena" />

      <div className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6 lg:py-7">
          {error ? (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-xs leading-6 text-rose-200"
              data-testid="arena-error"
            >
              {error}
            </div>
          ) : null}

          {myMatch ? (
            <section
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/30 bg-gradient-to-b from-[#242424] to-[#1B1B1B] p-4"
              data-testid="arena-active-match-banner"
            >
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-emerald-400/30 bg-emerald-400/10 text-emerald-300">
                  <Swords className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-bold text-slate-100">
                    {myMatch.roomId
                      ? `بازی فعال در «${myMatch.arenaTitle}»`
                      : `در حال آماده‌سازی بازی در «${myMatch.arenaTitle}»`}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    حریف:{' '}
                    <span className="font-semibold text-slate-200">
                      {myMatch.opponentUsername}
                    </span>{' '}
                    · ریتینگ {fa(myMatch.opponentRating)} · رنگ تو:{' '}
                    {myMatch.color === 'white' ? 'سفید' : 'سیاه'}
                  </p>
                </div>
              </div>
              {storedSeatReady && myMatch.roomId ? (
                <button
                  type="button"
                  onClick={resumeMatch}
                  className={primaryButton}
                  data-testid="arena-resume-btn"
                >
                  بازگشت به بازی
                </button>
              ) : (
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-300">
                  {claiming ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {myMatch.color === 'black' ? 'در حال گرفتن صندلی...' : 'در حال آماده‌سازی تخته...'}
                </span>
              )}
            </section>
          ) : null}

          {activeQueue &&
          selected?.myQueue &&
          activeQueue.arenaId !== selected.myQueue.arenaId ? (
            <section
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-gradient-to-b from-[#242424] to-[#1B1B1B] p-4"
              data-testid="arena-other-queue-banner"
            >
              <p className="text-xs leading-6 text-slate-300">
                تو در صف «
                <span className="font-semibold text-amber-200">{activeQueue.arenaTitle}</span>
                » هستی. تا مشخص شدن بازی بعدی نمی‌توانی وارد صف آرنای دیگری شوی.
              </p>
              <button
                type="button"
                onClick={() => openArena(activeQueue.arenaId)}
                className={secondaryButton}
              >
                نمایش آن آرنا
              </button>
            </section>
          ) : null}

          {loading && !state ? (
            <div className="mt-10 flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              در حال خواندن آرناها...
            </div>
          ) : !state ? null : detailMode ? (
            <div className="mx-auto mt-5 w-full max-w-3xl">
              <Link
                href="/arena"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 transition hover:text-slate-200"
                data-testid="arena-detail-back"
              >
                <ArrowRight className="h-4 w-4" />
                بازگشت به آرنا
              </Link>
              <div className="mt-3">
                {selected && selectedArena && selectedArena.id === initialArenaId ? (
                  selectedPanel
                ) : (
                  <div className="rounded-xl border border-dashed border-[#3A3A3A] bg-[#1E1E1E] p-10 text-center text-xs leading-6 text-slate-500">
                    این آرنا پیدا نشد یا دیگر در دسترس نیست.
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              <ArenaTimelineSection
                timeline={timeline}
                loading={timelineLoading}
                error={timelineError}
              />
              <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
                <aside className="order-1 space-y-4 xl:order-2">
                  <ArenaListPanel
                    state={state}
                    selectedId={null}
                    busy={busy}
                    tab={listTab}
                    onTabChange={setListTab}
                    onSelect={(id) => openArena(id)}
                  />
                </aside>

                <div className="order-2 min-w-0 space-y-4 xl:order-1">
                  {state.active.length + state.upcoming.length + state.history.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#3A3A3A] bg-[#1E1E1E] p-10 text-center text-xs leading-6 text-slate-500">
                      هنوز آرنایی منتشر نشده است. به‌زودی رقابت‌های تازه اینجا
                      نمایش داده می‌شوند.
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-[#3A3A3A] bg-[#1E1E1E] p-10 text-center text-xs leading-6 text-slate-500">
                      برای دیدن جزئیات و تب‌های هر آرنا، آن را از فهرست انتخاب کن.
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </main>
  )
}

function ArenaHero({
  arena,
  clock,
  busy,
  canQueue,
  blockReason,
  myQueue,
  hasViewer,
  onJoin,
  onLeave,
  onToggleReminder,
}: {
  arena: ArenaEventView
  clock: number
  busy: string | null
  canQueue: boolean
  blockReason: string | null
  myQueue: ArenaQueueView | null
  hasViewer: boolean
  onJoin: () => void
  onLeave: () => void
  onToggleReminder: () => void
}) {
  const isUpcoming = arena.status === 'upcoming'
  const isActive = arena.status === 'active'
  const hasActions =
    (isActive && (myQueue !== null || canQueue || blockReason !== null)) ||
    (isUpcoming && hasViewer) ||
    arena.status === 'cancelled'

  return (
    <>
      {hasActions ? (
        <div className="flex flex-wrap items-center gap-3 border-t border-[#3A3A3A] px-4 py-3 sm:px-5">
          {isActive && myQueue ? (
            <div
              className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2"
              data-testid="arena-queue-status"
            >
              <span className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                در صف انتظار حریف...
              </span>
              <span className="font-mono text-[11px] text-amber-200/80" dir="ltr">
                اعتبار صف تا {countdownLabel(Date.parse(myQueue.expiresAt) - clock)}
              </span>
              <button
                type="button"
                onClick={onLeave}
                disabled={busy !== null}
                className={secondaryButton}
                data-testid="arena-leave-queue-btn"
              >
                خروج از صف
              </button>
            </div>
          ) : null}

          {isActive && !myQueue ? (
            <>
              {canQueue ? (
                <button
                  type="button"
                  onClick={onJoin}
                  disabled={busy !== null}
                  className={primaryButton}
                  data-testid="arena-join-queue-btn"
                >
                  {busy === 'join' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Swords className="h-4 w-4" />
                  )}
                  ورود به صف
                </button>
              ) : null}
              {blockReason ? (
                <p
                  className="max-w-xl text-xs leading-6 text-slate-400"
                  data-testid="arena-block-reason"
                >
                  {blockReason}
                </p>
              ) : null}
            </>
          ) : null}

          {isUpcoming && hasViewer ? (
            <button
              type="button"
              onClick={onToggleReminder}
              disabled={busy !== null}
              className={arena.isReminder ? reminderActiveButton : secondaryButton}
              data-testid="arena-reminder-btn"
            >
              {arena.isReminder ? (
                <BellOff className="h-3.5 w-3.5" />
              ) : (
                <Bell className="h-3.5 w-3.5" />
              )}
              {arena.isReminder ? 'یادآوری فعال است' : 'یادآوری شروع'}
            </button>
          ) : null}

          {arena.status === 'cancelled' ? (
            <p className="text-xs text-rose-300">این رقابت لغو شده است.</p>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

function ArenaMetaCards({ arena }: { arena: ArenaEventView }) {
  return (
    <dl className="grid grid-cols-2 gap-2">
      <StatCard
        icon={
          <span className="flex shrink-0 items-center gap-2" dir="ltr">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={CATEGORY_ICON[arena.category]}
              alt={CATEGORY_LABEL[arena.category]}
              width={32}
              height={32}
              className="h-8 w-8 shrink-0 object-contain"
            />
            <span className="text-xs font-bold text-slate-300">
              {rawTimeControlLabel(arena.timeControlMs, arena.incrementMs)}
            </span>
          </span>
        }
        label="بازهٔ ریتینگ"
        value={ratingRangeLabel(arena.minRating, arena.maxRating)}
      />
      <StatCard
        icon={
          <IconTile tone="sky">
            <Users className="h-[18px] w-[18px]" />
          </IconTile>
        }
        label="شرکت‌کنندگان"
        value={fa(arena.participantCount)}
      />
    </dl>
  )
}

function ArenaGames({
  selected,
}: {
  selected: NonNullable<ArenaState['selected']>
}) {
  const showLive =
    selected.arena.status === 'active' || selected.liveMatches.length > 0
  return (
    <div className="space-y-4">
      <ArenaMetaCards arena={selected.arena} />
      {showLive ? (
        <LiveMatchesCard arena={selected.arena} matches={selected.liveMatches} />
      ) : null}
      <RecentMatchesCard matches={selected.recentMatches} />
      {selected.recentMatchCount > selected.recentMatches.length ? (
        <p className="text-center text-[10px] leading-5 text-slate-500">
          نمایش {fa(selected.recentMatches.length)} بازی اخیر از{' '}
          {fa(selected.recentMatchCount)} بازی
        </p>
      ) : null}
    </div>
  )
}

function StandingsCard({
  selected,
}: {
  selected: NonNullable<ArenaState['selected']>
}) {
  return (
    <section
      className="overflow-hidden rounded-lg border border-[#3A3A3A] bg-[#1E1E1E]"
      data-testid="arena-standings"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#3A3A3A] px-3 py-2.5">
        <h2 className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <Trophy className="h-3.5 w-3.5 text-amber-300" />
          جدول امتیازها
        </h2>
        {selected.myStanding ? (
          <span className="text-[11px] text-slate-400">
            جایگاه تو:{' '}
            <span className="font-semibold text-slate-200">
              {fa(selected.myStanding.place)}
            </span>
            {' · '}
            <span className="font-semibold text-slate-200">
              {fa(selected.myStanding.points)}
            </span>{' '}
            امتیاز
          </span>
        ) : null}
      </div>
      {selected.standings.length === 0 ? (
        <p className="px-4 py-8 text-center text-xs text-slate-500">
          هنوز کسی وارد این آرنا نشده است. اولین نفر باش!
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full table-fixed text-right text-xs">
            <thead className="bg-[#1B1B1B] text-[10px] font-bold text-slate-500">
              <tr>
                <th className="w-[12%] px-[clamp(4px,1.5vw,12px)] py-2 text-center font-bold">
                  امتیاز
                </th>
                <th className="w-[36%] px-[clamp(4px,1.5vw,12px)] py-2 font-bold">بازیکن</th>
                <th className="w-[13%] px-[clamp(4px,1.5vw,12px)] py-2 text-center font-bold">
                  بازی
                </th>
                <th className="w-[13%] px-[clamp(4px,1.5vw,12px)] py-2 text-center font-bold">
                  برد
                </th>
                <th className="w-[13%] px-[clamp(4px,1.5vw,12px)] py-2 text-center font-bold">
                  مساوی
                </th>
                <th className="w-[13%] px-[clamp(4px,1.5vw,12px)] py-2 text-center font-bold">
                  باخت
                </th>
              </tr>
            </thead>
            <tbody>
              {selected.standings.map((row) => (
                <tr
                  key={row.profileId}
                  className={`border-t border-[#3A3A3A] transition ${
                    row.isMe ? 'bg-[#749bbf]/15' : 'hover:bg-[#2A2A2A]/60'
                  }`}
                  data-testid={row.isMe ? 'arena-my-standing-row' : undefined}
                >
                  <td className="px-[clamp(4px,1.5vw,12px)] py-2.5 text-center text-sm font-black text-sky-300">
                    {fa(row.points)}
                  </td>
                  <td className="px-[clamp(4px,1.5vw,12px)] py-2.5">
                    <span
                      className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-100 sm:gap-2"
                      title={row.username}
                    >
                      <MiniAvatar name={row.username} />
                      <span className="truncate">{row.username}</span>
                      {row.awardPoints > 0 ? (
                        <span
                          title="امتیاز ماهانه بابت مقام در این آرنا: نفر اول ۳، دوم ۲، سوم ۱"
                          data-testid="arena-award-badge"
                          className="shrink-0 rounded bg-amber-300/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-200"
                        >
                          +{fa(row.awardPoints)}
                        </span>
                      ) : null}
                      {row.isMe ? (
                        <span className="shrink-0 rounded bg-[#749bbf]/25 px-1.5 py-0.5 text-[9px] font-bold text-sky-200">
                          تو
                        </span>
                      ) : null}
                    </span>
                  </td>
                  <td className="px-[clamp(4px,1.5vw,12px)] py-2.5 text-center text-slate-400">
                    {fa(row.gamesPlayed)}
                  </td>
                  <td className="px-[clamp(4px,1.5vw,12px)] py-2.5 text-center text-emerald-300/90">
                    {fa(row.wins)}
                  </td>
                  <td className="px-[clamp(4px,1.5vw,12px)] py-2.5 text-center text-amber-300/90">
                    {fa(row.draws)}
                  </td>
                  <td className="px-[clamp(4px,1.5vw,12px)] py-2.5 text-center text-rose-300/90">
                    {fa(row.losses)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function ArenaMatchRow({
  match,
  watchable,
}: {
  match: ArenaMatchView
  watchable: boolean
}) {
  const router = useRouter()
  const cancelled = match.status === 'cancelled'
  const showScore = cancelled || match.status === 'finished'
  const open = watchable ? () => router.push(`/arena/watch/${match.id}`) : undefined
  return (
    <li
      dir="ltr"
      data-testid={`arena-match-row-${match.id}`}
      tabIndex={watchable ? 0 : undefined}
      title={watchable ? 'تماشای بازی' : undefined}
      onClick={open}
      onKeyDown={
        watchable
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                open?.()
              }
            }
          : undefined
      }
      className={`relative flex flex-wrap items-center gap-x-2 gap-y-2 px-3 py-4 text-left last:after:hidden after:absolute after:inset-x-3 lg:after:inset-x-5 after:bottom-0 after:h-px after:bg-gradient-to-r after:from-transparent after:via-[#3A3A3A] after:to-transparent lg:gap-x-4 lg:px-5 ${
        watchable
          ? 'cursor-pointer outline-none hover:after:via-[#7DD3FC] focus-visible:after:via-[#7DD3FC] hover:bg-[#749bbf]/20 focus-visible:bg-[#749bbf]/20'
          : ''
      }`}
    >
      {match.lastFen ? (
        <div
          aria-hidden="true"
          className="relative h-16 w-16 shrink-0 overflow-hidden rounded-sm border border-[#3A3A3A] lg:h-20 lg:w-20"
          data-testid="arena-board-preview"
        >
          <BoardPreviewSquares fen={match.lastFen} color={match.myColor ?? 'white'} />
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 min-h-16 lg:min-h-20">
        <PlayerLine name={match.whiteUsername} rating={match.whiteRating} seat="white" />
        <PlayerLine name={match.blackUsername} rating={match.blackRating} seat="black" />
      </div>

      <div className="flex shrink-0 flex-col items-center justify-center gap-1">
        <div
          className="flex flex-col justify-center gap-1 text-center text-sm font-bold leading-none text-slate-200"
          dir="ltr"
        >
          <span>{showScore && !cancelled ? scoreGlyph(match.whiteScore) : '–'}</span>
          <span>{showScore && !cancelled ? scoreGlyph(match.blackScore) : '–'}</span>
        </div>
      </div>

      {match.myColor !== null ? (
        <span
          className="shrink-0 rounded-md border border-[#3A3A3A] bg-[#2A2A2A] px-2 py-1 text-[10px] font-semibold text-slate-300"
          dir="rtl"
        >
          بازی تو
        </span>
      ) : null}
    </li>
  )
}

function LiveMatchesCard({
  arena,
  matches,
}: {
  arena: ArenaEventView
  matches: ArenaMatchView[]
}) {
  return (
    <section
      className="overflow-hidden rounded-lg border border-[#3A3A3A] bg-[#1E1E1E]"
      data-testid="arena-live-matches"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[#3A3A3A] px-3 py-2.5">
        <h2 className="truncate text-xs font-semibold text-slate-200">
          بازی‌های در حال انجام «{arena.title}»
        </h2>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
          {fa(matches.length)} تخته
        </span>
      </div>
      {matches.length === 0 ? (
        <p className="px-4 py-8 text-center text-xs text-slate-500">
          در حال حاضر بازی زنده‌ای در این آرنا نیست.
        </p>
      ) : (
        <ul>
          {matches.map((match) => (
            <ArenaMatchRow
              key={match.id}
              match={match}
              watchable={
                match.roomId !== null && match.status !== 'cancelled' && match.myColor === null
              }
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function RecentMatchesCard({
  matches,
  moreCount = 0,
  onShowAll,
}: {
  matches: ArenaMatchView[]
  moreCount?: number
  onShowAll?: () => void
}) {
  return (
    <section
      className="overflow-hidden rounded-lg border border-[#3A3A3A] bg-[#1E1E1E]"
      data-testid="arena-recent-matches"
    >
      {moreCount > 0 && onShowAll ? (
        <div className="flex items-center justify-end gap-2 border-b border-[#3A3A3A] px-3 py-2.5">
          <button
            type="button"
            onClick={onShowAll}
            className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-sky-300 transition hover:bg-[#2A2A2A] hover:text-sky-200"
          >
            همه ({fa(matches.length + moreCount)})
          </button>
        </div>
      ) : null}
      {matches.length === 0 ? (
        <p className="px-4 py-8 text-center text-xs text-slate-500">
          هنوز بازی‌ای در این آرنا تمام نشده است.
        </p>
      ) : (
        <ul>
          {matches.map((match) => (
            <ArenaMatchRow
              key={match.id}
              match={match}
              watchable={
                match.roomId !== null &&
                (match.status === 'finished' || match.status === 'cancelled') &&
                match.myColor === null
              }
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function ArenaTimelineCard({ timeline }: { timeline: ArenaCategoryTimeline }) {
  const { category, currentMonth } = timeline
  const podium = currentMonth.podium
  const label = CATEGORY_LABEL[category]
  return (
    <article
      className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-[#3A3A3A] bg-[#1B1B1B]"
      data-testid={`arena-timeline-${category}`}
    >
      <header className="flex items-center justify-between gap-1 border-b border-[#3A3A3A] px-1.5 py-1.5 sm:gap-2 sm:px-3 sm:py-2">
        <img
          src={CATEGORY_ICON[category]}
          alt={label}
          className="h-5 w-5 shrink-0 object-contain sm:h-7 sm:w-7"
        />
        <span className="shrink-0 whitespace-nowrap rounded-full border border-[#3A3A3A] bg-[#242424] px-1.5 py-0.5 text-[8px] font-semibold text-slate-300 sm:px-2 sm:text-[10px]">
          {currentMonth.label}
        </span>
      </header>

      <div className="flex-1 px-1.5 py-2 sm:px-3 sm:py-3">
        {podium.length > 0 ? (
          <div data-testid={`arena-timeline-winner-${category}`}>
            <div className="space-y-2 sm:space-y-3">
              {podium.map((leader, index) => {
                const placeLabel =
                  leader.place === 1
                    ? 'نفر اول ماه'
                    : leader.place === 2
                      ? 'نفر دوم ماه'
                      : 'نفر سوم ماه'
                const placeColor =
                  leader.place === 1
                    ? 'text-amber-300'
                    : leader.place === 2
                      ? 'text-slate-300'
                      : 'text-[#D99A6C]'
                return (
                <div
                  key={leader.profileId}
                  data-place={leader.place}
                  className={
                    index > 0 ? 'border-t border-[#3A3A3A] pt-2 sm:pt-3' : undefined
                  }
                >
                  <div className="mb-1 flex items-center justify-between gap-1">
                    <span className="flex min-w-0 items-center gap-1">
                      <Medal aria-hidden="true" className={`h-3 w-3 shrink-0 ${placeColor}`} />
                      <span
                        className={`truncate text-[8px] font-semibold sm:text-[10px] ${placeColor}`}
                      >
                        {placeLabel}
                      </span>
                    </span>
                    <span
                      title="امتیاز عملکرد ماه: هر مقام اول ۳، دوم ۲، سوم ۱"
                      className="shrink-0 rounded-full border border-[#3A3A3A] bg-[#242424] px-1 py-0.5 text-[7px] font-semibold text-slate-300 sm:px-1.5 sm:text-[9px]"
                    >
                      {fa(leader.performancePoints)} امتیاز
                    </span>
                  </div>
                  <div className="flex items-start gap-2" dir="ltr">
                    <MiniAvatar name={leader.username} size="lg" />
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1 sm:gap-2">
                        <p className="min-w-0 flex-1 truncate text-[10px] font-bold text-slate-100 sm:text-sm">
                          {leader.username}
                        </p>
                      </div>
                      <dl className="mt-1 flex items-center justify-start gap-2 text-center sm:gap-2.5">
                        <div className="flex min-w-0 flex-col items-center">
                          <dt title="مقام اول (۳ امتیاز)">
                            <Medal
                              aria-hidden="true"
                              className="h-3 w-3 text-amber-300 sm:h-3.5 sm:w-3.5"
                            />
                            <span className="sr-only">مقام اول</span>
                          </dt>
                          <dd className="mt-0.5 text-[9px] font-bold text-amber-200 sm:text-[10px]">
                            {fa(leader.firsts)}
                          </dd>
                        </div>
                        <div className="flex min-w-0 flex-col items-center">
                          <dt title="مقام دوم (۲ امتیاز)">
                            <Medal
                              aria-hidden="true"
                              className="h-3 w-3 text-slate-300 sm:h-3.5 sm:w-3.5"
                            />
                            <span className="sr-only">مقام دوم</span>
                          </dt>
                          <dd className="mt-0.5 text-[9px] font-bold text-slate-200 sm:text-[10px]">
                            {fa(leader.seconds)}
                          </dd>
                        </div>
                        <div className="flex min-w-0 flex-col items-center">
                          <dt title="مقام سوم (۱ امتیاز)">
                            <Medal
                              aria-hidden="true"
                              className="h-3 w-3 text-[#D99A6C] sm:h-3.5 sm:w-3.5"
                            />
                            <span className="sr-only">مقام سوم</span>
                          </dt>
                          <dd className="mt-0.5 text-[9px] font-bold text-orange-200 sm:text-[10px]">
                            {fa(leader.thirds)}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </div>
                </div>
                )
              })}
            </div>
          </div>
        ) : (
          <p
            className="px-0.5 py-4 text-center text-[9px] leading-4 text-slate-500 sm:py-5 sm:text-[11px] sm:leading-6"
            data-testid={`arena-timeline-empty-${category}`}
          >
            هنوز آرنایی از {label} در {currentMonth.label} تمام نشده است.
          </p>
        )}
      </div>
    </article>
  )
}

function ArenaTimelineHelpDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId()
  const closeRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
    }
  }, [onClose])

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="presentation"
      onClick={onClose}
      data-testid="arena-timeline-help-dialog"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        dir="rtl"
        className="max-h-[calc(100dvh-2rem)] w-full max-w-xl overflow-y-auto rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] p-4 text-right text-slate-300 shadow-2xl sm:p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2
            id={titleId}
            className="flex items-center gap-2 text-sm font-black text-slate-100"
          >
            <HelpCircle className="h-4 w-4 shrink-0 text-amber-300" />
            بازیکنان برتر این ماه چطور انتخاب می‌شوند؟
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="بستن توضیح"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-[#3A3A3A] bg-[#242424] text-slate-400 transition hover:border-slate-500 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 space-y-4 text-[11px] leading-6">
          <section>
            <h3 className="text-xs font-bold text-slate-200">
              ۱. کدام آرناها حساب می‌شوند؟
            </h3>
            <ul className="mt-1 list-disc space-y-1 pr-4 marker:text-slate-600">
              <li>
                فقط آرناهای منتشرشده و تمام‌شده (نهایی‌شده) که لغو نشده‌اند. آرنای
                در حال اجرا یا پیش‌نویس تا پایان و نهایی‌شدن در فهرست نمی‌آید.
                به‌محض بسته‌شدن آرنا، امتیاز نفرات اول تا سوم ثبت و به امتیاز
                ماهانهٔ آن‌ها اضافه می‌شود.
              </li>
              <li>
                ماه هر آرنا بر اساس زمان پایان آن به وقت تهران است؛ آرنایی که اواخر
                یک ماه شروع شود و در ماه بعد بسته شود، در ماه بعد حساب می‌شود.
                راپید، بلیتز و بولت جدا از هم محاسبه می‌شوند و هر سه کارت همیشه
                نمایش داده می‌شوند.
              </li>
            </ul>
          </section>

          <section>
            <h3 className="text-xs font-bold text-slate-200">
              ۲. رتبهٔ بازیکن در هر آرنا
            </h3>
            <ul className="mt-1 list-disc space-y-1 pr-4 marker:text-slate-600">
              <li>
                فقط بازیکنانی که در آن آرنا حداقل یک بازی انجام داده‌اند وارد
                محاسبه می‌شوند.
              </li>
              <li>
                رتبهٔ اول بر اساس امتیاز بیشتر و در صورت تساوی، برد بیشتر تعیین
                می‌شود.
              </li>
              <li>
                اگر دو یا چند بازیکن هم‌امتیاز و هم‌برد باشند، رتبهٔ مشترک می‌گیرند
                و نفر بعدی یک رتبه رد می‌شود؛ مثلاً دو نفر اول می‌شوند و نفر بعدی
                سوم.
              </li>
              <li>
                زمان ثبت‌نام یا عضویت در آرنا در رتبه‌بندی اثری ندارد.
              </li>
            </ul>
          </section>

          <section>
            <h3 className="text-xs font-bold text-slate-200">
              ۳. انتخاب سه بازیکن برتر ماه
            </h3>
            <p className="mt-1">
              برای هر تایم‌کنترل، امتیاز عملکرد هر بازیکن از روی جایگاه‌هایش در
              آرناهای همان ماه محاسبه می‌شود:
            </p>
            <ul className="mt-1 list-disc space-y-1 pr-4 marker:text-slate-600">
              <li>
                نفر اول هر آرنا ۳ امتیاز، نفر دوم ۲ امتیاز، نفر سوم ۱ امتیاز و
                نفر چهارم و پایین‌تر ۰ امتیاز می‌گیرد.
              </li>
              <li>
                امتیاز عملکرد ماه = (۳ × تعداد اولی‌ها) + (۲ × تعداد دومی‌ها) +
                (۱ × تعداد سومی‌ها).
              </li>
              <li>
                سه بازیکن با بیشترین امتیاز عملکرد، برترین‌های ماه‌اند؛ این امتیاز
                با امتیاز شطرنجی داخل آرنا فرق دارد.
              </li>
              <li>
                اگر امتیاز عملکرد دو یا چند بازیکن برابر باشد، همه در همان جایگاه
                مشترک نمایش داده می‌شوند و نفر بعدی با امتیاز کمتر جایگاه بعدی را
                می‌گیرد؛ مثلاً دو نفر مشترکاً دوم می‌شوند و نفر بعدی سوم. اگر هر سه
                جایگاه مشترک باشند، همهٔ نفرات آن جایگاه‌ها نمایش داده می‌شوند.
              </li>
            </ul>
          </section>

          <p className="border-t border-[#3A3A3A] pt-3 text-[10px] leading-5 text-slate-500">
            اگر در ماه جاری هنوز آرنای تمام‌شده‌ای در یک تایم‌کنترل نباشد، کارت
            همان تایم‌کنترل پیام خالی بودن را نشان می‌دهد. نتیجهٔ آرنای جاری بعد از
            پایان و نهایی‌شدنش به‌طور خودکار اضافه می‌شود.
          </p>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function ArenaTimelineSection({
  timeline,
  loading,
  error,
}: {
  timeline: ArenaTimeline | null
  loading: boolean
  error: string | null
}) {
  const [helpOpen, setHelpOpen] = useState(false)
  const closeHelp = useCallback(() => setHelpOpen(false), [])

  return (
    <section
      className="mt-5 overflow-hidden rounded-xl border border-[#3A3A3A] bg-[#1E1E1E]"
      data-testid="arena-timelines"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#3A3A3A] px-2 py-2 sm:px-4 sm:py-3">
        <h2 className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <Crown className="h-3.5 w-3.5 text-amber-300" />
          بازیکنان برتر این ماه
        </h2>
        <button
          type="button"
          onClick={() => setHelpOpen(true)}
          aria-label="توضیح انتخاب بازیکنان برتر این ماه"
          title="بازیکنان برتر چطور محاسبه می‌شوند؟"
          data-testid="arena-timeline-help"
          className="grid h-6 w-6 place-items-center rounded-full border border-[#3A3A3A] bg-[#242424] text-slate-400 transition hover:border-slate-500 hover:text-slate-100"
        >
          <HelpCircle className="h-3.5 w-3.5" />
        </button>
      </div>
      {helpOpen ? <ArenaTimelineHelpDialog onClose={closeHelp} /> : null}
      {loading && !timeline ? (
        <div className="flex items-center justify-center gap-2 px-4 py-8 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          در حال خواندن بازیکنان برتر این ماه...
        </div>
      ) : error && !timeline ? (
        <p
          className="px-4 py-8 text-center text-xs text-slate-500"
          data-testid="arena-timeline-error"
        >
          {error}
        </p>
      ) : timeline ? (
        <div className="grid grid-cols-3 gap-1.5 p-2 sm:gap-3 sm:p-4">
          {timeline.categories.map((entry) => (
            <ArenaTimelineCard key={entry.category} timeline={entry} />
          ))}
        </div>
      ) : null}
    </section>
  )
}

function ArenaListPanel({
  state,
  selectedId,
  busy,
  tab,
  onTabChange,
  onSelect,
}: {
  state: ArenaState
  selectedId: string | null
  busy: string | null
  tab: ArenaListTab
  onTabChange: (tab: ArenaListTab) => void
  onSelect: (arenaId: string) => void
}) {
  const events =
    tab === 'active' ? state.active : tab === 'upcoming' ? state.upcoming : state.history
  const counts: Record<ArenaListTab, number> = {
    active: state.active.length,
    upcoming: state.upcoming.length,
    history: state.history.length,
  }
  const total = counts.active + counts.upcoming + counts.history

  return (
    <section
      className="overflow-hidden rounded-xl border border-[#3A3A3A] bg-[#1E1E1E]"
      data-testid="arena-list-card"
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-3">
        <h2 className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <ListOrdered className="h-3.5 w-3.5 text-sky-300" />
          آرناها
        </h2>
        <span className="text-[10px] text-slate-500">{fa(total)} رقابت</span>
      </div>
      <div
        className="mt-1 flex border-b border-[#3A3A3A] px-1"
        role="tablist"
        aria-label="فهرست آرناها"
      >
        {ARENA_LIST_TABS.map((item) => {
          const active = item.id === tab
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onTabChange(item.id)}
              data-testid={`arena-list-tab-${item.id}`}
              className={`-mb-px flex-1 whitespace-nowrap border-b-2 px-1 py-2 text-[11px] font-semibold transition ${
                active
                  ? 'border-sky-300 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
              <span
                className={`ms-1 text-[10px] font-bold ${
                  active ? 'text-sky-300' : 'text-slate-500'
                }`}
              >
                {fa(counts[item.id])}
              </span>
            </button>
          )
        })}
      </div>
      {events.length === 0 ? (
        <p className="px-3 py-6 text-center text-[11px] text-slate-500">موردی نیست.</p>
      ) : (
        <ul className="divide-y divide-[#3A3A3A]" data-testid="arena-list">
          {events.map((event) => {
            const selected = event.id === selectedId
            return (
              <li key={event.id}>
                <button
                  type="button"
                  onClick={() => onSelect(event.id)}
                  disabled={busy !== null}
                  data-testid={`arena-list-item-${event.id}`}
                  className={`w-full px-3 py-2.5 text-right transition disabled:opacity-60 ${
                    selected ? 'bg-[#749bbf]/15' : 'hover:bg-[#2A2A2A]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`flex items-start gap-1.5 text-[11px] leading-5 ${
                        selected ? 'text-white' : 'text-slate-200'
                      }`}
                    >
                      <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                      <span>{formatArenaSchedule(event.startsAt, event.endsAt)}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2" dir="ltr">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={CATEGORY_ICON[event.category]}
                        alt={CATEGORY_LABEL[event.category]}
                        width={32}
                        height={32}
                        className="h-8 w-8 shrink-0 object-contain"
                      />
                      <span className="text-xs font-bold text-slate-300">
                        {rawTimeControlLabel(event.timeControlMs, event.incrementMs)}
                      </span>
                    </span>
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
