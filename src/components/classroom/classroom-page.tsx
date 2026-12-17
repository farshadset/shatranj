'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Crown, LogIn, Mic, QrCode, Timer } from 'lucide-react'

import { PageRail } from '@/components/home/page-rail'
import { ClassroomConfirmDialog } from '@/components/classroom/classroom-confirm-dialog'
import { ClassroomQrScanDialog } from '@/components/classroom/classroom-qr-scan-dialog'
import { ClassroomRoomView } from '@/components/classroom/classroom-room'
import { useClassroom } from '@/hooks/use-classroom'
import { CLASSROOM_IDLE_CLOSE_MS } from '@/lib/classroom/limits'
import {
  ClassroomClientError,
  clearStoredClassroomToken,
  createClassroomRoom,
  fetchNearbyClassroom,
  joinClassroomRoom,
  joinNearbyClassroom,
  leaveClassroomRoom,
  listStoredClassroomRoomIds,
  peekClassroomRoom,
  readStoredClassroomToken,
  storeClassroomToken,
  type ClassroomSeatSummary,
} from '@/lib/classroom/client'
import { getGuestName } from '@/lib/chess/client'
import { PROFILE_USERNAME_STORAGE_KEY } from '@/lib/profile/constants'

function normalizeRoomId(value: string): string {
  return value.trim().toLowerCase()
}

function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  const pad = (value: number) =>
    value.toLocaleString('fa-IR', { minimumIntegerDigits: 2, useGrouping: false })
  return `${pad(minutes)}:${pad(seconds)}`
}

const LOBBY_INPUT =
  'w-full rounded-[4px] border border-[#3f3b38] bg-[#2F2C29] px-3 py-2.5 text-sm text-[#f0f0f0] outline-none transition-colors placeholder:text-[#9f9a92] focus:border-[#3A7D78]'
const LOBBY_PRIMARY =
  'w-full rounded-[4px] bg-[#2F6A66] px-4 py-2.5 text-sm font-bold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78] disabled:cursor-not-allowed disabled:opacity-60'
const LOBBY_SECONDARY =
  'w-full rounded-[4px] border border-[#3f3b38] bg-[#2F2C29] px-4 py-2.5 text-sm font-bold text-[#c8c4bd] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:cursor-not-allowed disabled:opacity-60'
const LOBBY_LABEL = 'mb-1 block text-[11px] font-bold text-[#b9b5ae]'

function LobbyShell({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="flex min-h-screen flex-col bg-[#1e1e1e] text-[#f0f0f0] lg:flex-row lg:bg-[#262626]"
      dir="rtl"
    >
      <PageRail activeDestinationId="classroom" />
      <main className="mx-auto w-full max-w-5xl flex-1 px-3 py-4 lg:px-6 lg:py-8">
        {children}
      </main>
    </div>
  )
}

export function ClassroomPage({ roomId }: { roomId: string }) {
  const router = useRouter()
  const normalizedRoomId = normalizeRoomId(roomId)
  const [name, setName] = useState('')
  const [title, setTitle] = useState('کلاس درس')
  const [joinId, setJoinId] = useState('')
  const [lobbyMode, setLobbyMode] = useState<'online' | 'offline'>('online')
  const [token, setToken] = useState<string | null>(null)
  const [tokenReady, setTokenReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [lobbyNotice, setLobbyNotice] = useState<string | null>(null)
  const [hostedRooms, setHostedRooms] = useState<ClassroomSeatSummary[]>([])
  const [hostedBusy, setHostedBusy] = useState<string | null>(null)
  const [pendingClose, setPendingClose] = useState<ClassroomSeatSummary | null>(null)
  const [scanOpen, setScanOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const autoClosingRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const storedName =
      window.localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim() ?? ''
    setName(storedName || getGuestName())
    setToken(normalizedRoomId ? readStoredClassroomToken(normalizedRoomId) : null)
    setTokenReady(true)
  }, [normalizedRoomId])

  const controller = useClassroom(normalizedRoomId, tokenReady ? token : null)

  useEffect(() => {
    if (!tokenReady || normalizedRoomId) return
    let stopped = false
    const scan = async () => {
      const candidates = listStoredClassroomRoomIds()
        .map((id) => ({ id, token: readStoredClassroomToken(id) }))
        .filter((entry): entry is { id: string; token: string } => Boolean(entry.token))
      const summaries = await Promise.all(
        candidates.slice(0, 8).map(async (entry) => {
          try {
            const summary = await peekClassroomRoom(entry.id, entry.token)
            return summary.myRole === 'host' ? summary : null
          } catch (error: unknown) {
            if (
              error instanceof ClassroomClientError &&
              (error.status === 401 || error.status === 404)
            ) {
              clearStoredClassroomToken(entry.id)
            }
            return null
          }
        }),
      )
      if (stopped) return
      setHostedRooms(
        summaries
          .filter((entry): entry is ClassroomSeatSummary => entry !== null)
          .sort((left, right) => right.updatedAt - left.updatedAt),
      )
    }
    void scan()
    // The prune sweep can close a hosted room while this lobby stays open; a slow
    // re-peek drops the stale card instead of offering entry to a closed class.
    const refresh = window.setInterval(() => void scan(), 60_000)
    return () => {
      stopped = true
      window.clearInterval(refresh)
    }
  }, [normalizedRoomId, tokenReady])

  useEffect(() => {
    if (hostedRooms.length === 0) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [hostedRooms.length])

  const closeHostedRoom = useCallback(async (room: ClassroomSeatSummary) => {
    if (hostedBusy) return
    const storedToken = readStoredClassroomToken(room.roomId)
    if (!storedToken) {
      setHostedRooms((previous) => previous.filter((entry) => entry.roomId !== room.roomId))
      setPendingClose(null)
      return
    }
    setHostedBusy(room.roomId)
    setFormError(null)
    setLobbyNotice(null)
    try {
      await leaveClassroomRoom(room.roomId, storedToken, 'close')
      clearStoredClassroomToken(room.roomId)
      setHostedRooms((previous) => previous.filter((entry) => entry.roomId !== room.roomId))
      setLobbyNotice('کلاس بسته شد.')
    } catch (error: unknown) {
      if (error instanceof ClassroomClientError && (error.status === 401 || error.status === 404)) {
        clearStoredClassroomToken(room.roomId)
        setHostedRooms((previous) => previous.filter((entry) => entry.roomId !== room.roomId))
        setLobbyNotice('این کلاس از قبل بسته شده بود.')
      } else {
        setFormError(
          error instanceof ClassroomClientError
            ? error.message
            : 'بستن کلاس ممکن نشد. دوباره تلاش کنید.',
        )
      }
    } finally {
      setHostedBusy(null)
      setPendingClose(null)
    }
  }, [hostedBusy])

  /**
   * The lobby used to wait for the 15-minute prune sweep after the countdown hit
   * zero, so a refreshed page could still offer a class that was already past its
   * idle window. The host's stored token is enough to close it now; the sweep stays
   * as the fallback for a host who is not looking at the lobby.
   */
  useEffect(() => {
    if (hostedBusy) return
    const expired = hostedRooms.find((room) => {
      if (room.hostLastSeenAt === null) return false
      if (room.hostLastSeenAt + CLASSROOM_IDLE_CLOSE_MS > now) return false
      return !autoClosingRef.current.has(room.roomId)
    })
    if (!expired) return
    autoClosingRef.current.add(expired.roomId)
    void closeHostedRoom(expired)
  }, [hostedRooms, hostedBusy, now, closeHostedRoom])

  useEffect(() => {
    if (!token || !controller.error) return
    if (
      controller.errorCode === 'CLASSROOM_UNAUTHORIZED' ||
      controller.errorCode === 'CLASSROOM_NOT_FOUND' ||
      controller.errorCode === 'CLASSROOM_BANNED'
    ) {
      clearStoredClassroomToken(normalizedRoomId)
      setToken(null)
      if (controller.errorCode === 'CLASSROOM_NOT_FOUND') {
        setLobbyNotice(
          'این کلاس بسته شده است. برای ساخت کلاس تازه یا پیوستن به کلاس دیگر، شناسه را وارد کنید.',
        )
      } else if (controller.errorCode === 'CLASSROOM_BANNED') {
        setLobbyNotice(controller.error)
      }
    }
  }, [token, controller.error, controller.errorCode, normalizedRoomId])

  const handleCreate = useCallback(
    async (mode: 'online' | 'offline') => {
      if (busy) return
      setBusy(true)
      setFormError(null)
      setLobbyNotice(null)
      try {
        const result = await createClassroomRoom({
          title,
          name: name.trim() || getGuestName(),
          mode,
        })
        storeClassroomToken(result.session.room.roomId, result.token)
        router.push(`/classroom?room=${result.session.room.roomId}`)
      } catch (error: unknown) {
        setFormError(
          error instanceof ClassroomClientError ? error.message : 'ساخت کلاس ممکن نشد.',
        )
      } finally {
        setBusy(false)
      }
    },
    [busy, title, name, router],
  )

  const handleJoinNearby = useCallback(async () => {
    if (busy) return
    setBusy(true)
    setFormError(null)
    setLobbyNotice(null)
    try {
      const nearby = await fetchNearbyClassroom()
      if (!nearby.room) {
        throw new ClassroomClientError(
          'کلاسی روی این شبکه پیدا نشد. مطمئن شوید به وای‌فای مشترک با مربی وصل هستید یا QR کلاس را اسکن کنید.',
          { code: 'CLASSROOM_NEARBY_NOT_FOUND', status: 404 },
        )
      }
      if (readStoredClassroomToken(nearby.room.roomId)) {
        router.push(`/classroom?room=${nearby.room.roomId}`)
        return
      }
      const result = await joinNearbyClassroom({
        name: name.trim() || getGuestName(),
      })
      storeClassroomToken(result.session.room.roomId, result.token)
      router.push(`/classroom?room=${result.session.room.roomId}`)
    } catch (error: unknown) {
      setFormError(
        error instanceof ClassroomClientError
          ? error.message
          : 'پیوستن به کلاس حضوری ممکن نشد.',
      )
    } finally {
      setBusy(false)
    }
  }, [busy, name, router])

  const chooseLobbyMode = useCallback((next: 'online' | 'offline') => {
    setLobbyMode(next)
    setFormError(null)
  }, [])

  const handleJoin = useCallback(
    async (targetRoomId: string) => {
      if (busy) return
      const id = normalizeRoomId(targetRoomId)
      if (!id) {
        setFormError('شناسه کلاس را وارد کنید.')
        return
      }
      setBusy(true)
      setFormError(null)
      setLobbyNotice(null)
      try {
        const existing = readStoredClassroomToken(id)
        if (existing) {
          if (id === normalizedRoomId) {
            setToken(existing)
          } else {
            router.push(`/classroom?room=${id}`)
          }
          return
        }
        const result = await joinClassroomRoom(id, {
          name: name.trim() || getGuestName(),
        })
        storeClassroomToken(id, result.token)
        if (id === normalizedRoomId) {
          setToken(result.token)
        } else {
          router.push(`/classroom?room=${id}`)
        }
      } catch (error: unknown) {
        setFormError(
          error instanceof ClassroomClientError ? error.message : 'ورود به کلاس ممکن نشد.',
        )
      } finally {
        setBusy(false)
      }
    },
    [busy, name, router, normalizedRoomId],
  )

  const handleScan = useCallback(
    (scannedRoomId: string) => {
      setScanOpen(false)
      void handleJoin(scannedRoomId)
    },
    [handleJoin],
  )

  const left = useCallback(
    (options?: { keepToken?: boolean; notice?: string }) => {
      if (!options?.keepToken) clearStoredClassroomToken(normalizedRoomId)
      setToken(null)
      setLobbyNotice(options?.notice ?? null)
      setFormError(null)
      router.push('/classroom')
    },
    [normalizedRoomId, router],
  )

  const roomLink = useMemo(
    () =>
      typeof window === 'undefined'
        ? `/classroom?room=${normalizedRoomId}`
        : `${window.location.origin}/classroom?room=${normalizedRoomId}`,
    [normalizedRoomId],
  )

  const hostedClassCard = (
    <section className="flex flex-col rounded-[4px] border border-[#3f5f5b] bg-[#223634]/60 p-4">
      <h2 className="text-sm font-bold text-[#e8f0ee]">کلاس باز شما</h2>
      <p className="mt-0.5 text-[11px] leading-5 text-[#a9c4c0]">
        کلاس شما هنوز بسته نشده است. می‌توانید با همان جایگاه برگردید یا آن را ببندید.
      </p>
      <div className="mt-auto space-y-2 pt-3">
        {hostedRooms.map((hosted) => {
          const remaining =
            hosted.hostLastSeenAt === null
              ? null
              : hosted.hostLastSeenAt + CLASSROOM_IDLE_CLOSE_MS - now
          return (
          <div key={hosted.roomId} className="space-y-1.5">
            {remaining !== null ? (
              <p
                className={`flex items-center gap-1.5 text-sm font-bold ${
                  remaining > 0 ? 'text-[#a9c4c0]' : 'text-[#f0dca8]'
                }`}
              >
                <Timer className="h-4 w-4 shrink-0" />
                {remaining > 0
                  ? `بسته‌شدن خودکار تا ${formatCountdown(remaining)}`
                  : 'در انتظار بسته شدن خودکار'}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] px-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-[#f0f0f0]">
                  {hosted.title || 'کلاس درس'}
                </p>
                <p className="mt-0.5 text-[10px] text-[#9f9a92]">
                  <span dir="ltr" className="font-mono">
                    {hosted.roomId}
                  </span>
                  {' · '}
                  {hosted.participantCount.toLocaleString('fa-IR')} نفر حاضر
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => router.push(`/classroom?room=${hosted.roomId}`)}
                  className="rounded-[4px] bg-[#2F6A66] px-3 py-2 text-[11px] font-bold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78]"
                >
                  ورود به کلاس
                </button>
                <button
                  type="button"
                  onClick={() => setPendingClose(hosted)}
                  disabled={hostedBusy === hosted.roomId}
                  className="rounded-[4px] border border-[#6d3535] bg-[#3a2020] px-3 py-2 text-[11px] font-bold text-[#f0b4b4] transition-colors hover:border-[#8f4444] hover:bg-[#472626] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {hostedBusy === hosted.roomId ? 'در حال بستن…' : 'بستن کلاس'}
                </button>
              </div>
            </div>
          </div>
          )
        })}
      </div>
    </section>
  )

  if (!normalizedRoomId) {
    return (
      <LobbyShell>
        <header className="border-b border-[#3f3b38] pb-5">
          <div className="flex items-start gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[4px] bg-[#2F6A66] text-[#E8E2D4]">
              <Mic className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-bold lg:text-2xl">کلاس درس</h1>
              <p className="mt-1 max-w-2xl text-xs leading-6 text-[#b9b5ae] lg:text-sm">
                تحلیل لحظه‌ای، رسم روی تخته، چت گروهی، ارتباط صوتی
              </p>
            </div>
          </div>
        </header>

        {formError ? (
          <div className="mt-4 rounded-[4px] border border-[#7a3b3b] bg-[#3a2020] px-3 py-2 text-xs text-[#f0b4b4]">
            {formError}
          </div>
        ) : null}

        {lobbyNotice ? (
          <div className="mt-4 rounded-[4px] border border-[#3f5f5b] bg-[#223634] px-3 py-2 text-xs leading-6 text-[#c8e0dc]">
            {lobbyNotice}
          </div>
        ) : null}

        <ClassroomConfirmDialog
          open={pendingClose !== null}
          title="بستن کلاس"
          message="با بستن کلاس، ارتباط همهٔ دانش‌آموزان قطع می‌شود و تخته و گفتگوهای کلاس از بین می‌روند. این کار قابل بازگشت نیست."
          confirmLabel="بله، کلاس بسته شود"
          busy={hostedBusy !== null}
          danger
          onCancel={() => {
            if (!hostedBusy) setPendingClose(null)
          }}
          onConfirm={() => {
            if (pendingClose) void closeHostedRoom(pendingClose)
          }}
        />

        <ClassroomQrScanDialog
          open={scanOpen}
          onClose={() => setScanOpen(false)}
          onScan={handleScan}
        />

        <div
          className="mt-5 flex border-b border-[#3A3A3A]"
          role="tablist"
          aria-label="حالت کلاس"
        >
          {(
            [
              { id: 'online', label: 'آنلاین' },
              { id: 'offline', label: 'آفلاین' },
            ] as const
          ).map((entry) => {
            const selected = lobbyMode === entry.id
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                id={`classroom-tab-${entry.id}`}
                aria-selected={selected}
                aria-controls={`classroom-panel-${entry.id}`}
                data-testid={`classroom-tab-${entry.id}`}
                onClick={() => chooseLobbyMode(entry.id)}
                className={[
                  '-mb-px flex-1 border-b-2 whitespace-nowrap px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm',
                  selected
                    ? 'border-[#3A7D78] text-[#E8E2D4]'
                    : 'border-transparent text-slate-400 hover:text-slate-200',
                ].join(' ')}
              >
                {entry.label}
              </button>
            )
          })}
        </div>

        {lobbyMode === 'online' ? (
          <div
            id="classroom-panel-online"
            role="tabpanel"
            aria-labelledby="classroom-tab-online"
            className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2"
          >
            {hostedRooms.length > 0 ? (
              hostedClassCard
            ) : (
              <section className="flex flex-col rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4">
                <div className="flex items-start gap-2">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[4px] bg-[#2F6A66]/25 text-[#E8E2D4]">
                    <Crown className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold">ساخت کلاس جدید</h2>
                    <p className="mt-0.5 text-[11px] leading-5 text-[#9f9a92]">
                      پس از ساخت کلاس، شناسه یا لینک را در اختیار دانش‌آموزان قرار دهید.
                    </p>
                  </div>
                </div>
                <div className="mt-auto space-y-3 pt-4">
                  <label className="block">
                    <span className={LOBBY_LABEL}>عنوان کلاس</span>
                    <input
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                      maxLength={80}
                      className={LOBBY_INPUT}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleCreate('online')}
                    disabled={busy}
                    className={LOBBY_PRIMARY}
                  >
                    {busy ? 'در حال ساخت…' : 'ساخت کلاس'}
                  </button>
                </div>
              </section>
            )}

            <section className="rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4">
              <div className="flex items-start gap-2">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[4px] bg-[#2F6A66]/25 text-[#E8E2D4]">
                  <LogIn className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold">ورود به کلاس</h2>
                  <p className="mt-0.5 text-[11px] leading-5 text-[#9f9a92]">
                    برای ورود، شناسه یا لینک کلاس را از مربی دریافت کنید.
                  </p>
                </div>
              </div>
              <div className="mt-4 space-y-3">
                <label className="block">
                  <span className={LOBBY_LABEL}>شناسه کلاس</span>
                  <input
                    value={joinId}
                    onChange={(event) => setJoinId(event.target.value)}
                    dir="ltr"
                    placeholder="calm-castle-a1b2c3"
                    className={`${LOBBY_INPUT} text-left font-mono`}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void handleJoin(joinId)}
                  disabled={busy}
                  className={LOBBY_SECONDARY}
                >
                  {busy ? 'در حال ورود…' : 'ورود به کلاس'}
                </button>
              </div>
            </section>
          </div>
        ) : (
          <div
            id="classroom-panel-offline"
            role="tabpanel"
            aria-labelledby="classroom-tab-offline"
            className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2"
          >
            {hostedRooms.length > 0 ? (
              hostedClassCard
            ) : (
              <section className="flex flex-col rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4">
                <div className="flex items-start gap-2">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[4px] bg-[#2F6A66]/25 text-[#E8E2D4]">
                    <Crown className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold">ساخت کلاس آفلاین</h2>
                    <p className="mt-0.5 text-[11px] leading-5 text-[#9f9a92]">
                      به یک وای‌فای مشترک متصل شوید و گزینهٔ ساخت کلاس را انتخاب کنید.
                    </p>
                  </div>
                </div>
                <div className="mt-auto space-y-3 pt-4">
                  <label className="block">
                    <span className={LOBBY_LABEL}>عنوان کلاس</span>
                    <input
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                      maxLength={80}
                      className={LOBBY_INPUT}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleCreate('offline')}
                    disabled={busy}
                    className={LOBBY_PRIMARY}
                  >
                    {busy ? 'در حال ساخت…' : 'ساخت کلاس آفلاین'}
                  </button>
                </div>
              </section>
            )}

            <section className="flex flex-col rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4">
              <div className="flex items-start gap-2">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[4px] bg-[#2F6A66]/25 text-[#E8E2D4]">
                  <LogIn className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold">پیوستن به کلاس حضوری</h2>
                  <p className="mt-0.5 text-[11px] leading-5 text-[#9f9a92]">
                    به یک وای‌فای مشترک متصل شوید و گزینهٔ پیوستن به کلاس را انتخاب کنید.
                  </p>
                </div>
              </div>
              <div className="mt-auto space-y-3 pt-4">
                <button
                  type="button"
                  onClick={() => setScanOpen(true)}
                  disabled={busy}
                  className={LOBBY_SECONDARY}
                >
                  <span className="flex items-center justify-center gap-1.5">
                    <QrCode className="h-4 w-4" />
                    اسکن QR کلاس
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleJoinNearby()}
                  disabled={busy}
                  className={LOBBY_PRIMARY}
                >
                  {busy ? 'در حال جستجوی کلاس…' : 'پیوستن به کلاس'}
                </button>
              </div>
            </section>
          </div>
        )}

        <section className="mt-4 rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-4 text-xs leading-6 text-[#9f9a92]">
          <p className="font-bold text-[#c8c4bd]">کلاس چگونه کار می‌کند؟</p>
          <p className="mt-1 max-w-3xl">
            مربی حرکت می‌کند، بازی بارگذاری می‌کند، روی تخته رسم می‌کند و می‌تواند به هر
            دانش‌آموز کنترل سفید، سیاه یا کامل بدهد. ارزیابی موتور روی مرورگر مربی محاسبه
            می‌شود و اگر مربی بخواهد، همان تحلیل برای دانش‌آموزان هم نمایش داده می‌شود؛
            خاموش‌کردن ارزیابی، نمایش آن را برای همه قطع می‌کند. همهٔ قابلیت‌های کلاس درس
            فعلاً برای پلن رایگان هم باز است.
          </p>
        </section>
      </LobbyShell>
    )
  }

  if (!tokenReady) {
    return (
      <LobbyShell>
        <p className="text-sm text-[#b9b5ae]">در حال باز کردن کلاس…</p>
      </LobbyShell>
    )
  }

  if (token && controller.session) {
    return (
      <div
        className="flex min-h-screen flex-col bg-[#1e1e1e] lg:flex-row lg:gap-4 lg:bg-[#262626]"
        dir="rtl"
      >
        <PageRail activeDestinationId="classroom" />
        <main className="min-w-0 flex-1">
          <ClassroomRoomView
            session={controller.session}
            controller={controller}
            roomToken={token}
            onLeft={left}
          />
        </main>
      </div>
    )
  }

  if (token && controller.loading) {
    return (
      <LobbyShell>
        <div className="mx-auto w-full max-w-md rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-5">
          <p className="text-sm font-bold text-[#c8c4bd]">در حال اتصال به کلاس…</p>
          <p className="mt-1 break-all font-mono text-[11px] text-[#9f9a92]" dir="ltr">
            {roomLink}
          </p>
        </div>
      </LobbyShell>
    )
  }

  if (token && !controller.session && controller.connection === 'retrying') {
    return (
      <LobbyShell>
        <div className="mx-auto w-full max-w-md rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-5">
          <p className="text-sm font-bold">ارتباط با کلاس برقرار نشد.</p>
          <p className="mt-1 text-xs leading-6 text-[#9f9a92]">
            {controller.error ?? 'آیا کلاس هنوز باز است؟'}
          </p>
          <button
            type="button"
            onClick={() => setToken(readStoredClassroomToken(normalizedRoomId))}
            className={`${LOBBY_SECONDARY} mt-3`}
          >
            تلاش دوباره
          </button>
        </div>
      </LobbyShell>
    )
  }

  return (
    <LobbyShell>
      <div className="mx-auto w-full max-w-md rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] p-5">
        <h1 className="text-lg font-bold">ورود به کلاس</h1>
        <p className="mt-1 text-xs text-[#9f9a92]">
          شناسه کلاس:{' '}
          <span dir="ltr" className="font-mono text-[#E8E2D4]">
            {normalizedRoomId}
          </span>
        </p>
        {lobbyNotice ? (
          <p className="mt-3 rounded-[4px] border border-[#3f5f5b] bg-[#223634] px-3 py-2 text-xs leading-6 text-[#c8e0dc]">
            {lobbyNotice}
          </p>
        ) : null}
        {formError ? (
          <p className="mt-3 rounded-[4px] border border-[#7a3b3b] bg-[#3a2020] px-3 py-2 text-xs text-[#f0b4b4]">
            {formError}
          </p>
        ) : null}
        {controller.error ? (
          <p className="mt-3 rounded-[4px] border border-[#7a623b] bg-[#3a3020] px-3 py-2 text-xs text-[#f0dca8]">
            {controller.error}
          </p>
        ) : null}
        <div className="mt-4 space-y-3">
          <button
            type="button"
            onClick={() => void handleJoin(normalizedRoomId)}
            disabled={busy}
            className={LOBBY_PRIMARY}
          >
            {busy ? 'در حال ورود…' : 'ورود به کلاس'}
          </button>
          <button
            type="button"
            onClick={() => router.push('/classroom')}
            className={LOBBY_SECONDARY}
          >
            بازگشت
          </button>
        </div>
      </div>
    </LobbyShell>
  )
}
