'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Crown, LogIn, Video } from 'lucide-react'

import { PageRail } from '@/components/home/page-rail'
import { ClassroomRoomView } from '@/components/classroom/classroom-room'
import { useClassroom } from '@/hooks/use-classroom'
import {
  ClassroomClientError,
  clearStoredClassroomToken,
  createClassroomRoom,
  fetchNearbyClassroom,
  joinClassroomRoom,
  joinNearbyClassroom,
  readStoredClassroomToken,
  storeClassroomToken,
} from '@/lib/classroom/client'
import { getGuestName } from '@/lib/chess/client'
import { PROFILE_USERNAME_STORAGE_KEY } from '@/lib/profile/constants'

function normalizeRoomId(value: string): string {
  return value.trim().toLowerCase()
}

const LOBBY_INPUT =
  'w-full rounded-[4px] border border-[#3f3b38] bg-[#2F2C29] px-3 py-2.5 text-sm text-[#f0f0f0] outline-none transition-colors placeholder:text-[#7e766f] focus:border-[#3A7D78]'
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

  useEffect(() => {
    const storedName =
      window.localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim() ?? ''
    setName(storedName || getGuestName())
    setToken(normalizedRoomId ? readStoredClassroomToken(normalizedRoomId) : null)
    setTokenReady(true)
  }, [normalizedRoomId])

  const controller = useClassroom(normalizedRoomId, tokenReady ? token : null)

  useEffect(() => {
    if (!token || !controller.error) return
    if (
      controller.errorCode === 'CLASSROOM_UNAUTHORIZED' ||
      controller.errorCode === 'CLASSROOM_NOT_FOUND'
    ) {
      clearStoredClassroomToken(normalizedRoomId)
      setToken(null)
      if (controller.errorCode === 'CLASSROOM_NOT_FOUND') {
        setLobbyNotice(
          'این کلاس بسته شده است. برای ساخت کلاس تازه یا پیوستن به کلاس دیگر، شناسه را وارد کنید.',
        )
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

  if (!normalizedRoomId) {
    return (
      <LobbyShell>
        <header className="border-b border-[#3f3b38] pb-5">
          <div className="flex items-start gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[4px] bg-[#2F6A66] text-[#E8E2D4]">
              <Video className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-bold lg:text-2xl">کلاس درس</h1>
              <p className="mt-1 max-w-2xl text-xs leading-6 text-[#b9b5ae] lg:text-sm">
                تحلیل لحظه‌ای، رسم روی تخته، چت گروهی، ارتباط صوتی و تصویری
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
                    ? 'border-sky-300 text-white'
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
            className="mt-5 grid gap-4 lg:grid-cols-2"
          >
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
            className="mt-5 grid gap-4 lg:grid-cols-2"
          >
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
          <p className="mt-1 break-all font-mono text-[11px] text-[#7e766f]" dir="ltr">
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
