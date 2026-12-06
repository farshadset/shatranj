'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Crown,
  HelpCircle,
  Hourglass,
  Loader2,
  LogIn,
  Radio,
  RefreshCw,
  Swords,
  Zap,
} from 'lucide-react'

import { ClubPageShell } from '@/components/clubs/club-shell'
import { ClubEmblem } from '@/components/clubs/club-emblem'
import {
  ClubGuideDialog,
  type ClubGuideRule,
} from '@/components/clubs/club-guide-dialog'
import {
  ClubClientError,
  claimWarRoom,
  fetchWarState,
  joinWarQueue,
  leaveWarQueue,
} from '@/lib/clubs/client'
import { useVisiblePoll } from '@/hooks/use-visible-poll'
import { readStoredSession, writeStoredSession } from '@/lib/chess/session-storage'
import type { RoomSession } from '@/lib/chess/types'
import type {
  WarChallenge,
  WarContributor,
  WarMatchView,
  WarState,
  WarStateResponse,
  WarStatus,
} from '@/lib/clubs/types'

const primaryButton =
  'inline-flex items-center justify-center gap-1.5 rounded-xl bg-[linear-gradient(180deg,#f3cf71,#c58b2b)] px-4 py-2.5 text-sm font-black text-[#241504] shadow-[0_3px_0_#7a4c12] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50'
const secondaryButton =
  'inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#c9a24a]/35 bg-[#08182d] px-3 py-2 text-xs font-bold text-[#f2dfae] transition hover:border-[#e2b34a]/70 hover:text-white disabled:cursor-not-allowed disabled:opacity-50'

const CHALLENGE_THEME: Record<
  WarChallenge['category'],
  { card: string; badge: string; button: string; icon: string; fallback: React.ReactNode }
> = {
  bullet: {
    card: 'border-[#3d77c9]/60 bg-[linear-gradient(160deg,#123a78,#07142a_72%)]',
    badge: 'bg-[#1b4d9b] text-[#d7e7ff]',
    button: 'bg-[linear-gradient(180deg,#3f8cff,#1d55ae)] text-white',
    icon: 'text-[#8fc0ff]',
    fallback: <Zap className="h-8 w-8" />,
  },
  blitz: {
    card: 'border-[#c9a24a]/65 bg-[linear-gradient(160deg,#5a3a10,#1e1406_72%)]',
    badge: 'bg-[#6b4512] text-[#ffe6a8]',
    button: 'bg-[linear-gradient(180deg,#f3cf71,#b97822)] text-[#241504]',
    icon: 'text-[#ffd980]',
    fallback: <Clock className="h-8 w-8" />,
  },
  rapid: {
    card: 'border-[#7c5bb8]/60 bg-[linear-gradient(160deg,#3e2a67,#130e24_72%)]',
    badge: 'bg-[#4e3487] text-[#eadcff]',
    button: 'bg-[linear-gradient(180deg,#a98bff,#6542b8)] text-white',
    icon: 'text-[#c8b4ff]',
    fallback: <Hourglass className="h-8 w-8" />,
  },
}

const STATUS_LABEL: Record<WarStatus, string> = {
  upcoming: 'شروع نشده',
  active: 'در حال برگزاری',
  finished: 'پایان‌یافته',
}

const WAR_GUIDE_RULES: ClubGuideRule[] = [
  {
    title: 'یک باشگاه، یک تیم',
    body: 'هر بازیکن فقط عضو یک باشگاه است و هر باشگاه تا ۵۰ عضو دارد؛ برای شرکت در جنگ، مدیر باید آن را فعال کند.',
  },
  {
    title: 'گروه‌بندی هم‌سطح',
    body: 'باشگاه‌های فعال بر اساس ریتینگ مرتب و در گروه‌های ۲ تا ۴ تایی هم‌سطح قرار می‌گیرند تا رقابت عادلانه باشد.',
  },
  {
    title: 'چهار چالش',
    body: 'اعضا در بولت ۱|۰، بولت ۲|۱، بلیتز ۳|۲ و بلیتز ۵|۳ به مصاف هم می‌روند و هر دو بازیکن در هر چالش فقط یک بار مقابل هم قرار می‌گیرند.',
  },
  {
    title: 'امتیاز و رتبه',
    body: 'هر برد ۳، مساوی ۱ و باخت ۰ امتیاز دارد؛ در پایان هفته رتبهٔ گروه مشخص می‌شود و ریتینگ باشگاه بین ۴۰+ تا ۴۰− جابه‌جا می‌شود.',
  },
]

export function WarPage() {
  const router = useRouter()
  const [state, setState] = useState<WarState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyChallenge, setBusyChallenge] = useState<string | null>(null)
  const [claiming, setClaiming] = useState(false)
  const [showGuide, setShowGuide] = useState(false)
  const [hasStoredSeat, setHasStoredSeat] = useState(false)
  const navigatedRef = useRef(false)

  const applyState = useCallback(
    (next: WarStateResponse | WarState) => {
      setState(next)
      const session =
        'session' in next ? (next as WarStateResponse).session : null
      if (session && next.myMatch?.roomId && !navigatedRef.current) {
        navigatedRef.current = true
        writeStoredSession({ roomId: next.myMatch.roomId, session })
        router.push(`/online?room=${encodeURIComponent(next.myMatch.roomId)}`)
      }
    },
    [router],
  )

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setError(null)
      try {
        const next = await fetchWarState()
        if (!silent) applyState(next)
        else setState(next)
      } catch (loadError: unknown) {
        if (!silent) {
          setError(
            loadError instanceof ClubClientError
              ? loadError.message
              : 'وضعیت جنگ خوانده نشد.',
          )
        }
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [applyState],
  )

  useEffect(() => {
    void load()
  }, [load])

  // A battle state is not worth asking about in a tab nobody is watching. The
  // return reads immediately, so hiding it never delays a match notice past the
  // first frame back; the queue's own 45-second registration is left alone because
  // pausing it would take a waiting club out of the pairing pool.
  useVisiblePoll(() => load(true), 4_000)

  const queueChallengeId = state?.myQueue?.challengeId ?? null
  const queueId = state?.myQueue?.id ?? null

  useEffect(() => {
    if (!queueChallengeId) return
    const timer = window.setInterval(() => {
      void joinWarQueue(queueChallengeId)
        .then((next) => applyState(next))
        .catch(() => undefined)
    }, 45_000)
    return () => window.clearInterval(timer)
  }, [queueChallengeId, queueId, applyState])

  const matchRoomId = state?.myMatch?.roomId ?? null
  useEffect(() => {
    if (!matchRoomId) {
      setHasStoredSeat(false)
      return
    }
    setHasStoredSeat(readStoredSession(matchRoomId) !== null)
  }, [matchRoomId])

  const enterQueue = useCallback(
    async (challenge: WarChallenge) => {
      if (busyChallenge) return
      setBusyChallenge(challenge.id)
      setError(null)
      try {
        applyState(await joinWarQueue(challenge.id))
      } catch (queueError: unknown) {
        setError(
          queueError instanceof ClubClientError
            ? queueError.message
            : 'ورود به صف ممکن نشد.',
        )
      } finally {
        setBusyChallenge(null)
      }
    },
    [busyChallenge, applyState],
  )

  const cancelQueue = useCallback(
    async (challengeId: string) => {
      if (busyChallenge) return
      setBusyChallenge(challengeId)
      setError(null)
      try {
        applyState(await leaveWarQueue(challengeId))
      } catch (queueError: unknown) {
        setError(
          queueError instanceof ClubClientError
            ? queueError.message
            : 'لغو صف ممکن نشد.',
        )
      } finally {
        setBusyChallenge(null)
      }
    },
    [busyChallenge, applyState],
  )

  const claim = useCallback(async () => {
    if (!state?.myMatch || claiming) return
    setClaiming(true)
    setError(null)
    try {
      const result = await claimWarRoom(state.myMatch.id)
      writeStoredSession({ roomId: result.roomId, session: result.session })
      router.push(`/online?room=${encodeURIComponent(result.roomId)}`)
    } catch (claimError: unknown) {
      setError(
        claimError instanceof ClubClientError
          ? claimError.message
          : 'ورود به بازی ممکن نشد.',
      )
      setClaiming(false)
    }
  }, [state, claiming, router])


  if (loading) {
    return (
      <ClubPageShell sidebarVariant="glass">
        <div className="flex items-center justify-center rounded-2xl border border-[#343434] bg-[#242424] py-20 text-sm text-[#b9b5ae]">
          <Loader2 className="ml-2 h-5 w-5 animate-spin" />
          در حال خواندن جنگ…
        </div>
      </ClubPageShell>
    )
  }

  if (!state) {
    return (
      <ClubPageShell sidebarVariant="glass">
        <div className="rounded-2xl border border-[#343434] bg-[#242424] px-6 py-16 text-center">
          <p className="text-sm font-bold text-rose-300">
            {error ?? 'جنگ خوانده نشد.'}
          </p>
          <button type="button" onClick={() => void load()} className={`${secondaryButton} mt-4`}>
            <RefreshCw className="h-4 w-4" />
            تلاش دوباره
          </button>
        </div>
      </ClubPageShell>
    )
  }

  const war = state.war
  const standings = [...(state.myGroup?.standings ?? [])].sort(
    (left, right) =>
      right.points - left.points ||
      right.wins - left.wins ||
      right.draws - left.draws ||
      left.name.localeCompare(right.name, 'fa'),
  )
  const myStanding = standings.find((standing) => standing.isMine) ?? null
  const rivalStanding = standings.find((standing) => !standing.isMine) ?? null
  const myClubId = myStanding?.clubId ?? state.myClub?.id ?? null
  const rivalClubId = rivalStanding?.clubId ?? null
  const myContributors = state.contributors.filter(
    (contributor) => contributor.clubId === myClubId,
  )
  const rivalContributors = state.contributors.filter(
    (contributor) => contributor.clubId === rivalClubId,
  )

  return (
    <ClubPageShell sidebarVariant="glass">
      <div className="relative -mx-3 -my-5 overflow-hidden bg-[#040b17] px-3 py-5 text-[#f4e7c3] lg:-mx-8 lg:-my-10 lg:px-8 lg:py-8">
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 bg-[#040b17] bg-cover bg-center bg-no-repeat bg-[url('/images/clubs/war/paszamine-deckstop.webp')] max-sm:bg-[url('/images/clubs/war/paszamine-mobile.webp')]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0"
          style={{
            backdropFilter: 'blur(3px)',
            WebkitBackdropFilter: 'blur(3px)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0"
          style={{ backgroundColor: 'rgba(0,0,0,0.04)' }}
        />
        <div className="relative z-10 mx-auto max-w-5xl">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <Link
              href="/clubs"
              className="inline-flex items-center gap-1 rounded-full border border-[#c9a24a]/30 bg-[#08182d]/80 px-3 py-1.5 text-[11px] font-bold text-[#f2dfae] transition hover:border-[#e2b34a]/70 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              همهٔ باشگاه‌ها
            </Link>
            <span className="rounded-full border border-[#c9a24a]/20 bg-[#08182d]/70 px-3 py-1.5 text-[10px] text-[#8fa9c9]">
              {war?.name ?? 'جنگ باشگاه‌ها'}
            </span>
          </div>
          <header className="text-center">
            <div className="flex justify-center">
              <Crown
                className="h-14 w-14 text-[#f5cf6a] drop-shadow-[0_0_18px_rgba(245,207,106,0.45)] lg:h-20 lg:w-20"
                strokeWidth={1.4}
              />
            </div>
            <p className="text-[10px] font-black tracking-[0.45em] text-[#87b3ee]">
              جنگ باشگاه‌ها
            </p>
            <h1 className="mt-1 bg-gradient-to-b from-[#fff8d2] via-[#f4ce68] to-[#b97822] bg-clip-text text-3xl font-black leading-tight text-transparent drop-shadow-[0_3px_0_rgba(73,38,0,0.55)] lg:text-5xl">
              جنگ باشگاه‌ها
              <span className="mx-2 text-[#f7e3a4]">—</span>
              هفتهٔ اول
            </h1>
            <p className="mx-auto mt-2 max-w-2xl text-[11px] leading-6 text-[#a9c3e3] lg:text-xs">
              {war ? `از ${formatDate(war.startsAt)} تا ${formatDate(war.endsAt)}` : 'جنگ این ماه'}
              {state.myGroup ? ` · گروه ${state.myGroup.name}` : ''}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <StatusPill status={war?.status ?? 'upcoming'} />
              <button
                type="button"
                onClick={() => void load()}
                className={secondaryButton}
                title="تازه‌سازی"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowGuide(true)}
                className={secondaryButton}
                aria-label="راهنمای جنگ باشگاه‌ها"
                title="راهنمای جنگ باشگاه‌ها"
              >
                <HelpCircle className="h-4 w-4" />
              </button>
            </div>
            <div className="mx-auto mt-3 flex w-fit max-w-full items-center gap-3 rounded-xl border-2 border-[#c9a24a]/70 bg-[linear-gradient(180deg,#4a2d0d,#1b1104)] px-4 py-2 shadow-[0_0_26px_rgba(217,164,65,0.22)]">
              <Hourglass className="h-4 w-4 text-[#f5cf6a]" />
              <span className="text-[11px] font-bold text-[#d9c08e]">
                {war?.status === 'upcoming' ? 'شروع تا:' : 'پایان تا:'}
              </span>
              <WarCountdown
                target={
                  war?.status === 'upcoming'
                    ? (war?.startsAt ?? null)
                    : (war?.endsAt ?? null)
                }
                status={war?.status ?? 'upcoming'}
              />
            </div>
          </header>

          {error ? (
            <div className="mt-5 rounded-xl border border-rose-700/60 bg-rose-950/40 px-4 py-3 text-sm text-rose-100">
              {error}
            </div>
          ) : null}

          {!state.viewer ? (
            <Notice
              tone="amber"
              title="برای شرکت در جنگ وارد شو"
              body="جنگ فقط برای اعضای باشگاه‌هاست. یک باشگاه بساز یا به یکی بپیوند."
              action={
                <Link href="/login" className={primaryButton}>
                  <LogIn className="h-4 w-4" />
                  ورود به حساب
                </Link>
              }
            />
          ) : !state.myClub ? (
            <Notice
              tone="amber"
              title="هنوز عضو باشگاهی نیستی"
              body="برای اینکه بتوانی در جنگ ماهانه بازی کنی، اول عضو یک باشگاه شو."
              action={
                <Link href="/clubs" className={primaryButton}>
                  <ArrowLeft className="h-4 w-4" />
                  دیدن باشگاه‌ها
                </Link>
              }
            />
          ) : state.myMatch ? (
            <MatchPanel
              match={state.myMatch}
              hasStoredSeat={hasStoredSeat}
              claiming={claiming}
              onClaim={() => void claim()}
            />
          ) : state.blockReason ? (
            <Notice
              tone="slate"
              title="در این لحظه نمی‌توانی صف بزنی"
              body={state.blockReason}
              action={
                !state.myClub?.warEnabled ? (
                  <Link href={`/clubs/${state.myClub.id}`} className={secondaryButton}>
                    تنظیمات باشگاه
                  </Link>
                ) : null
              }
            />
          ) : null}

          {state.myQueue && !state.myMatch ? (
            <section className="mt-4 rounded-2xl border border-[#5eb0ff]/40 bg-[#0b2a50]/85 p-4 shadow-[0_0_24px_rgba(94,176,255,0.12)]">
              <div className="flex flex-wrap items-center gap-3">
                <span className="relative flex h-10 w-10 items-center justify-center rounded-full border border-[#5eb0ff]/30 bg-[#5eb0ff]/10">
                  <Radio className="h-5 w-5 animate-pulse text-[#8fd0ff]" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-black text-[#e3f2ff]">
                    در صف «{challengeName(state.challenges, state.myQueue.challengeId)}» هستی
                  </p>
                  <p className="mt-0.5 text-xs text-[#9fc3e8]">
                    نفر {state.myQueue.position.toLocaleString('fa-IR')} صف · این صفحه هر چند
                    ثانیه تازه می‌شود و صف خودکار تمدید می‌شود.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void cancelQueue(state.myQueue?.challengeId ?? '')}
                  disabled={busyChallenge !== null}
                  className={secondaryButton}
                >
                  لغو صف
                </button>
              </div>
            </section>
          ) : null}

          {state.myGroup ? (
            <WarDuel
              myName={myStanding?.name ?? state.myClub?.name ?? 'باشگاه من'}
              myTag={myStanding?.tag ?? state.myClub?.tag ?? '—'}
              myPoints={myStanding?.points ?? 0}
              myEmblem={myStanding?.emblem ?? state.myClub?.emblem ?? 'shield'}
              rivalName={rivalStanding?.name ?? 'حریف'}
              rivalTag={rivalStanding?.tag ?? '—'}
              rivalPoints={rivalStanding?.points ?? 0}
              rivalEmblem={rivalStanding?.emblem ?? 'shield'}
              myContributors={myContributors}
              rivalContributors={rivalContributors}
            />
          ) : (
            <WarLobby
              groupedAt={state.war?.groupedAt ?? null}
              hasClub={Boolean(state.myClub)}
            />
          )}

          <section className="mt-6">
            <SectionTitle>نبردت را انتخاب کن</SectionTitle>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {state.challenges.map((challenge) => (
                <ChallengeCard
                  key={challenge.id}
                  challenge={challenge}
                  inQueue={state.myQueue?.challengeId === challenge.id}
                  hasQueue={Boolean(state.myQueue)}
                  disabled={
                    !state.canQueue ||
                    Boolean(state.myMatch) ||
                    (busyChallenge !== null && busyChallenge !== challenge.id)
                  }
                  busy={busyChallenge === challenge.id}
                  onJoin={() => void enterQueue(challenge)}
                  onCancel={() => void cancelQueue(challenge.id)}
                />
              ))}
            </div>
            {state.myMatch ? (
              <p className="mt-3 text-center text-[11px] text-[#d9a441]">
                تا بازی بازت تمام نشود نمی‌توانی صف جدید بزنی.
              </p>
            ) : null}
          </section>

          {state.myGroup ? (
            <section className="mt-6 overflow-hidden rounded-[1.5rem] border border-[#c9a24a]/30 bg-[#071326]/90">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#c9a24a]/20 px-4 py-3">
                <div>
                  <h2 className="text-base font-black text-[#f6d988]">
                    جدول {state.myGroup.name}
                  </h2>
                  <p className="text-[11px] text-[#8fa9c9]">
                    هر برد ۳، مساوی ۱ و باخت ۰ امتیاز. رتبه‌بندی نهایی در پایان هفته
                    مشخص می‌شود.
                  </p>
                </div>
                <span className="text-[11px] text-[#8fa9c9]">
                  {state.myGroup.standings.length.toLocaleString('fa-IR')} باشگاه
                </span>
              </div>
              <div className="divide-y divide-[#173052] md:hidden">
                {state.myGroup.standings.map((standing, index) => (
                  <div
                    key={standing.clubId}
                    className={[
                      'flex items-center justify-between gap-3 px-4 py-3',
                      standing.isMine ? 'bg-[#14315a]/55' : '',
                    ].join(' ')}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="w-5 shrink-0 text-center font-black text-[#8fa9c9]">
                        {standing.place ?? index + 1}
                      </span>
                      <ClubEmblem emblem={standing.emblem} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-[#f4e7c3]">
                          {standing.name}
                          {standing.isMine ? (
                            <span className="mr-1 text-[10px] text-[#f0c96d]">
                              (باشگاه تو)
                            </span>
                          ) : null}
                        </p>
                        <p className="text-[10px] text-[#8fa9c9]" dir="ltr">
                          [{standing.tag}]
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 text-left">
                      <p className="text-sm font-black text-[#f0c96d]">
                        {standing.points.toLocaleString('fa-IR')}
                        <span className="mr-1 text-[10px] font-normal text-[#8fa9c9]">
                          امتیاز
                        </span>
                      </p>
                      <p className="mt-0.5 text-[10px] text-[#8fa9c9]">
                        {standing.wins.toLocaleString('fa-IR')} برد ·{' '}
                        {standing.draws.toLocaleString('fa-IR')} مساوی ·{' '}
                        {standing.losses.toLocaleString('fa-IR')} باخت
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[640px] text-right text-xs">
                  <thead className="bg-[#0a1b33] text-[#8fa9c9]">
                    <tr>
                      <th className="px-3 py-2 font-bold">رتبه</th>
                      <th className="px-3 py-2 font-bold">باشگاه</th>
                      <th className="px-3 py-2 font-bold">امتیاز</th>
                      <th className="px-3 py-2 font-bold">برد</th>
                      <th className="px-3 py-2 font-bold">مساوی</th>
                      <th className="px-3 py-2 font-bold">باخت</th>
                      <th className="px-3 py-2 font-bold">بازی</th>
                      <th className="px-3 py-2 font-bold">تغییر ریتینگ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.myGroup.standings.map((standing, index) => (
                      <tr
                        key={standing.clubId}
                        className={[
                          'border-t border-[#173052]',
                          standing.isMine ? 'bg-[#14315a]/55' : '',
                        ].join(' ')}
                      >
                        <td className="px-3 py-2.5 font-black text-[#c9d8ea]">
                          {standing.place ?? index + 1}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <ClubEmblem emblem={standing.emblem} size="sm" />
                            <div>
                              <p className="font-bold text-[#f4e7c3]">
                                {standing.name}
                                {standing.isMine ? (
                                  <span className="mr-1 text-[10px] text-[#f0c96d]">
                                    (باشگاه تو)
                                  </span>
                                ) : null}
                              </p>
                              <p className="text-[10px] text-[#8fa9c9]" dir="ltr">
                                [{standing.tag}]
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-black text-[#f0c96d]">
                          {standing.points.toLocaleString('fa-IR')}
                        </td>
                        <td className="px-3 py-2.5 text-[#c9d8ea]">
                          {standing.wins.toLocaleString('fa-IR')}
                        </td>
                        <td className="px-3 py-2.5 text-[#c9d8ea]">
                          {standing.draws.toLocaleString('fa-IR')}
                        </td>
                        <td className="px-3 py-2.5 text-[#c9d8ea]">
                          {standing.losses.toLocaleString('fa-IR')}
                        </td>
                        <td className="px-3 py-2.5 text-[#c9d8ea]">
                          {standing.matchesPlayed.toLocaleString('fa-IR')}
                        </td>
                        <td className="px-3 py-2.5">
                          {standing.ratingDelta === null ? (
                            <span className="text-[#55708f]">—</span>
                          ) : (
                            <span
                              className={
                                standing.ratingDelta >= 0
                                  ? 'font-bold text-[#a3d76b]'
                                  : 'font-bold text-rose-300'
                              }
                              dir="ltr"
                            >
                              {standing.ratingDelta > 0 ? '+' : ''}
                              {standing.ratingDelta}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {state.recentMatches.length > 0 ? (
            <section className="mt-6 rounded-[1.5rem] border border-[#c9a24a]/30 bg-[#071326]/90 p-4">
              <h2 className="mb-3 text-sm font-black text-[#f6d988]">
                آخرین نتایج گروه
              </h2>
              <div className="space-y-2">
                {state.recentMatches.map((match) => (
                  <div
                    key={match.id}
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1f3b60] bg-[#0a1b33] px-3 py-2 text-xs"
                  >
                    <span className="rounded bg-[#173052] px-1.5 py-0.5 text-[10px] text-[#b9d0ea]">
                      {match.challengeName}
                    </span>
                    <span className="font-bold text-[#f4e7c3]">
                      {match.white.clubName}{' '}
                      <span className="text-[#8fa9c9]">[{match.white.clubTag}]</span>
                    </span>
                    <span
                      className="rounded-md bg-[#040b17] px-2 py-0.5 font-black text-[#f0c96d]"
                      dir="ltr"
                    >
                      {match.whiteScore} - {match.blackScore}
                    </span>
                    <span className="font-bold text-[#f4e7c3]">
                      {match.black.clubName}{' '}
                      <span className="text-[#8fa9c9]">[{match.black.clubTag}]</span>
                    </span>
                    <span className="mr-auto text-[#8fa9c9]">
                      {match.settledAt ? formatDate(match.settledAt) : ''}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

        </div>
      </div>
      {showGuide ? (
        <ClubGuideDialog
          title="جنگ چطور کار می‌کند؟"
          rules={WAR_GUIDE_RULES}
          footer={
            war
              ? `وضعیت این ماه: ${STATUS_LABEL[war.status]} · پایان: ${formatDateTime(war.endsAt)}`
              : undefined
          }
          onClose={() => setShowGuide(false)}
        />
      ) : null}
    </ClubPageShell>
  )
}

function WarLobby({
  groupedAt,
  hasClub,
}: {
  groupedAt: string | null
  hasClub: boolean
}) {
  return (
    <section className="relative mt-5 overflow-hidden rounded-[1.5rem] border-2 border-[#c9a24a]/35 bg-[#061426]/55 px-4 py-10 text-center shadow-[0_0_36px_rgba(23,61,115,0.25)] backdrop-blur-[2px]">
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(4,11,23,0.2),rgba(4,11,23,0.85))]" />
      <div className="relative">
        <Crown
          className="mx-auto h-12 w-12 text-[#f5cf6a] drop-shadow-[0_0_18px_rgba(245,207,106,0.4)]"
          strokeWidth={1.4}
        />
        <p className="mt-3 text-sm font-black text-[#f6d988]">
          میدان نبرد در انتظار توست
        </p>
        <p className="mx-auto mt-1 max-w-xl text-[11px] leading-6 text-[#a9c3e3]">
          {!hasClub
            ? 'برای دیدن رقابت باشگاه‌ها، اول عضو یک باشگاه شو.'
            : groupedAt
              ? 'گروه‌بندی این ماه انجام شده و باشگاه تو در آن نیست.'
              : 'با فعال‌شدن دست‌کم دو باشگاه، گروه‌ها ساخته می‌شوند و این میدان روشن می‌شود.'}
        </p>
      </div>
    </section>
  )
}

function WarDuel({
  myName,
  myTag,
  myPoints,
  myEmblem,
  rivalName,
  rivalTag,
  rivalPoints,
  rivalEmblem,
  myContributors,
  rivalContributors,
}: {
  myName: string
  myTag: string
  myPoints: number
  myEmblem: Parameters<typeof ClubEmblem>[0]['emblem']
  rivalName: string
  rivalTag: string
  rivalPoints: number
  rivalEmblem: Parameters<typeof ClubEmblem>[0]['emblem']
  myContributors: WarContributor[]
  rivalContributors: WarContributor[]
}) {
  return (
    <section className="mt-5">
      <div className="rounded-2xl border-2 border-[#c9a24a]/60 bg-[linear-gradient(90deg,#08285b,#081728_50%,#460d18)] px-4 py-2 shadow-[0_0_30px_rgba(217,164,65,0.16)]">
        <div className="flex items-center justify-between gap-3">
          <ScoreValue label="باشگاه تو" points={myPoints} tone="blue" />
          <div className="flex flex-col items-center px-1">
            <Crown
              className="h-6 w-6 text-[#f5cf6a] drop-shadow-[0_0_10px_rgba(245,207,106,0.5)]"
              strokeWidth={1.6}
            />
            <span className="text-[9px] tracking-[0.25em] text-[#e6c675]">✦ ✦ ✦</span>
          </div>
          <ScoreValue label="حریف" points={rivalPoints} tone="red" />
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.5fr)_minmax(0,0.85fr)]">
        <ClubBanner
          className="order-1"
          side="blue"
          name={myName}
          tag={myTag}
          points={myPoints}
          emblem={myEmblem}
        />
        <div className="order-3 col-span-2 lg:order-2 lg:col-span-1">
          <Arena myEmblem={myEmblem} rivalEmblem={rivalEmblem} />
        </div>
        <ClubBanner
          className="order-2 lg:order-3"
          side="red"
          name={rivalName}
          tag={rivalTag}
          points={rivalPoints}
          emblem={rivalEmblem}
        />
      </div>

      <div className="mt-3 grid gap-2 md:grid-cols-2">
        <ContributorPanel
          side="blue"
          clubName={myName}
          contributors={myContributors}
        />
        <ContributorPanel
          side="red"
          clubName={rivalName}
          contributors={rivalContributors}
        />
      </div>
    </section>
  )
}

function ScoreValue({
  label,
  points,
  tone,
}: {
  label: string
  points: number
  tone: 'blue' | 'red'
}) {
  return (
    <div className={`min-w-0 flex-1 ${tone === 'blue' ? 'text-right' : 'text-left'}`}>
      <p
        className={`truncate text-[10px] font-bold ${
          tone === 'blue' ? 'text-[#9fc3ef]' : 'text-[#f3b3bd]'
        }`}
      >
        {label}
      </p>
      <p
        className="font-mono text-2xl font-black leading-none text-white lg:text-3xl"
        dir="ltr"
      >
        {points.toLocaleString('fa-IR')}
      </p>
    </div>
  )
}

function ClubBanner({
  side,
  name,
  tag,
  points,
  emblem,
  className = '',
}: {
  side: 'blue' | 'red'
  name: string
  tag: string
  points: number
  emblem: Parameters<typeof ClubEmblem>[0]['emblem']
  className?: string
}) {
  const blue = side === 'blue'
  return (
    <div
      className={[
        'relative min-h-[190px] overflow-hidden rounded-[1.3rem] border-2',
        blue ? 'border-[#3d77c9]/60' : 'border-[#b34a4a]/60',
        className,
      ].join(' ')}
    >
      <WarArt
        src={`/images/clubs/war/flag-${side}.webp`}
        alt=""
        className="object-cover object-[center_24%] opacity-80"
        fallback={null}
      />
      <div
        className={[
          'absolute inset-0',
          blue
            ? 'bg-[linear-gradient(180deg,rgba(4,11,23,0.28)_0%,rgba(4,11,23,0.24)_52%,rgba(4,11,23,0.88)_100%)]'
            : 'bg-[linear-gradient(180deg,rgba(4,11,23,0.24)_0%,rgba(4,11,23,0.2)_52%,rgba(4,11,23,0.88)_100%)]',
        ].join(' ')}
      />
      <div className="relative flex min-h-[190px] flex-col items-center justify-between p-3 text-center">
        <div
          className={[
            'flex h-14 w-14 items-center justify-center rounded-full border-2',
            blue
              ? 'border-[#6ea8ff]/60 bg-[#0b2a5e] shadow-[0_0_18px_rgba(94,176,255,0.3)]'
              : 'border-[#ff8d8d]/60 bg-[#4a0d16] shadow-[0_0_18px_rgba(255,141,141,0.25)]',
          ].join(' ')}
        >
          <ClubEmblem emblem={emblem} />
        </div>
        <div className="min-w-0">
          <p className="truncate text-xs font-black text-white lg:text-sm">{name}</p>
          <p className="text-[10px] text-[#c9d8ea]" dir="ltr">
            [{tag}]
          </p>
        </div>
        <div
          className={[
            'rounded-full border px-3 py-1',
            blue
              ? 'border-[#6ea8ff]/40 bg-[#0b2a5e]/80'
              : 'border-[#ff8d8d]/40 bg-[#4a0d16]/80',
          ].join(' ')}
        >
          <span className="font-mono text-sm font-black text-white" dir="ltr">
            {points.toLocaleString('fa-IR')}
          </span>
          <span className="mr-1 text-[9px] text-[#c9d8ea]">امتیاز</span>
        </div>
      </div>
    </div>
  )
}

function Arena({
  myEmblem,
  rivalEmblem,
}: {
  myEmblem: Parameters<typeof ClubEmblem>[0]['emblem']
  rivalEmblem: Parameters<typeof ClubEmblem>[0]['emblem']
}) {
  return (
    <div className="relative min-h-[230px] overflow-hidden rounded-[1.3rem] border-2 border-[#c9a24a]/50 bg-[#061426]/35 shadow-[0_0_36px_rgba(23,61,115,0.35)] backdrop-blur-[2px] lg:min-h-[300px]">
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(4,16,31,0.45),transparent_38%,transparent_62%,rgba(4,16,31,0.72))]" />
      <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 px-4 text-center">
        <p className="text-xs font-black tracking-[0.2em] text-[#f7df9b]">رقابت روی پل</p>
        <p className="mt-1 text-[10px] text-[#b7d2f2]">
          بیشترین امتیاز گروه تا پایان هفته
        </p>
      </div>
      <div className="absolute inset-x-0 bottom-2 flex items-end justify-between px-4">
        <ArenaToken side="blue" emblem={myEmblem} />
        <ArenaToken side="red" emblem={rivalEmblem} />
      </div>
    </div>
  )
}

function ArenaToken({
  side,
  emblem,
}: {
  side: 'blue' | 'red'
  emblem: Parameters<typeof ClubEmblem>[0]['emblem']
}) {
  const blue = side === 'blue'
  return (
    <span
      className={[
        'flex h-11 w-11 items-center justify-center rounded-full border-2 shadow-lg lg:h-14 lg:w-14',
        blue
          ? 'border-[#6ea8ff]/60 bg-[#0b2a5e]/90 shadow-[0_0_20px_rgba(94,176,255,0.35)]'
          : 'border-[#ff8d8d]/60 bg-[#4a0d16]/90 shadow-[0_0_20px_rgba(255,141,141,0.3)]',
      ].join(' ')}
    >
      <ClubEmblem emblem={emblem} size="sm" />
    </span>
  )
}

function ContributorPanel({
  side,
  clubName,
  contributors,
}: {
  side: 'blue' | 'red'
  clubName: string
  contributors: WarContributor[]
}) {
  const blue = side === 'blue'
  return (
    <div
      className={[
        'rounded-2xl border p-3',
        blue
          ? 'border-[#3d77c9]/40 bg-[#081a33]/90'
          : 'border-[#b34a4a]/40 bg-[#1c0910]/80',
      ].join(' ')}
    >
      <div className="flex items-center gap-2 border-b border-white/10 pb-2">
        <span
          className={`h-2 w-2 rounded-full ${blue ? 'bg-[#6ea8ff]' : 'bg-[#ff8d8d]'}`}
        />
        <p className="min-w-0 flex-1 truncate text-xs font-black text-white">{clubName}</p>
        <span className="text-[9px] text-[#8fa9c9]">مشارکت‌کنندگان</span>
      </div>
      {contributors.length > 0 ? (
        <ol className="mt-2 space-y-1.5">
          {contributors.slice(0, 5).map((contributor, index) => (
            <li
              key={`${contributor.clubId}:${contributor.profileId}`}
              className="flex items-center gap-2"
            >
              <span
                className={`w-4 text-center text-[10px] font-black ${
                  index === 0 ? 'text-[#f0c96d]' : 'text-[#7189a6]'
                }`}
              >
                {index + 1}
              </span>
              <span
                className={[
                  'relative h-8 w-8 shrink-0 overflow-hidden rounded-full border',
                  blue
                    ? 'border-[#5eb0ff]/30 bg-[#0b2a5e]'
                    : 'border-[#ff8d8d]/30 bg-[#4a0d16]',
                ].join(' ')}
              >
                <span className="absolute inset-0 flex items-center justify-center text-[10px] font-black text-white/70">
                  {contributor.username.slice(0, 1)}
                </span>
                <span
                  aria-hidden="true"
                  className="absolute inset-0 bg-cover bg-center"
                  style={{
                    backgroundImage: `url("/api/profile/avatar?username=${encodeURIComponent(
                      contributor.username,
                    )}")`,
                  }}
                />
              </span>
              <span className="min-w-0 flex-1 truncate text-[11px] font-bold text-[#e3edf9]">
                {contributor.username}
              </span>
              <span
                className={`font-mono text-xs font-black ${
                  blue ? 'text-[#8fd0ff]' : 'text-[#ffb3b3]'
                }`}
              >
                {contributor.points.toLocaleString('fa-IR')}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-[11px] text-[#8fa9c9]">هنوز بازی ثبت‌شده‌ای در این گروه نیست.</p>
      )}
    </div>
  )
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-center gap-3">
      <span className="h-px flex-1 bg-gradient-to-l from-transparent via-[#c9a24a]/30 to-[#c9a24a]/70" />
      <h2 className="shrink-0 text-sm font-black tracking-wide text-[#f6d988] lg:text-base">
        {children}
      </h2>
      <span className="h-px flex-1 bg-gradient-to-r from-transparent via-[#c9a24a]/30 to-[#c9a24a]/70" />
    </div>
  )
}

function WarArt({
  src,
  alt,
  className,
  fallback,
}: {
  src: string
  alt: string
  className?: string
  fallback: React.ReactNode
}) {
  const [failed, setFailed] = useState(false)
  if (failed) return <>{fallback}</>
  return (
    <Image
      src={src}
      alt={alt}
      fill
      unoptimized
      sizes="(max-width: 768px) 100vw, 33vw"
      className={className}
      onError={() => setFailed(true)}
    />
  )
}

function WarCountdown({
  target,
  status,
}: {
  target: string | null
  status: WarStatus
}) {
  const [remaining, setRemaining] = useState<number | null>(null)

  useEffect(() => {
    if (!target) {
      setRemaining(null)
      return
    }
    const end = new Date(target).getTime()
    const tick = () => setRemaining(Math.max(0, end - Date.now()))
    tick()
    const timer = window.setInterval(tick, 1_000)
    return () => window.clearInterval(timer)
  }, [target])

  if (!target || remaining === null) {
    return (
      <span className="font-mono text-base font-black text-[#ffe9a8]" dir="ltr">
        —
      </span>
    )
  }
  if (status === 'finished' || remaining <= 0) {
    return <span className="text-sm font-black text-[#ffe9a8]">پایان یافت</span>
  }

  const total = Math.floor(remaining / 1_000)
  const hours = Math.floor(total / 3_600)
  const minutes = Math.floor((total % 3_600) / 60)
  const seconds = total % 60
  const fa = (value: number) =>
    value.toLocaleString('fa-IR', { minimumIntegerDigits: 2, useGrouping: false })

  return (
    <span
      className="font-mono text-base font-black tracking-widest text-[#ffe9a8]"
      dir="ltr"
    >
      {fa(hours)}:{fa(minutes)}:{fa(seconds)}
    </span>
  )
}

function Notice({
  tone,
  title,
  body,
  action,
}: {
  tone: 'amber' | 'slate'
  title: string
  body: string
  action?: React.ReactNode
}) {
  return (
    <section
      className={[
        'mt-4 flex flex-wrap items-center gap-4 rounded-2xl border p-4',
        tone === 'amber'
          ? 'border-[#d9a441]/45 bg-[#2a1e0a]/80'
          : 'border-[#4b74a8]/35 bg-[#081a30]/85',
      ].join(' ')}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#d9a441]/25 bg-[#d9a441]/10 text-[#e5b757]">
        <AlertTriangle className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-black text-[#f6e7bf]">{title}</p>
        <p className="mt-0.5 text-xs leading-6 text-[#b9c7d9]">{body}</p>
      </div>
      {action}
    </section>
  )
}

function StatusPill({ status }: { status: WarStatus }) {
  const classes =
    status === 'active'
      ? 'border-[#8fb04b]/50 bg-[#8fb04b]/10 text-[#c4e58a]'
      : status === 'finished'
        ? 'border-[#55708f]/50 bg-[#0a1b33] text-[#a9c0da]'
        : 'border-[#d9a441]/50 bg-[#3a2608] text-[#f0c96d]'
  return (
    <span
      className={`inline-flex items-center rounded-lg border px-2.5 py-1.5 text-[11px] font-bold ${classes}`}
    >
      {STATUS_LABEL[status]}
    </span>
  )
}

function ChallengeCard({
  challenge,
  inQueue,
  hasQueue,
  disabled,
  busy,
  onJoin,
  onCancel,
}: {
  challenge: WarChallenge
  inQueue: boolean
  hasQueue: boolean
  disabled: boolean
  busy: boolean
  onJoin: () => void
  onCancel: () => void
}) {
  const theme = CHALLENGE_THEME[challenge.category]
  return (
    <article
      className={[
        'relative overflow-hidden rounded-[1.5rem] border-2 p-4 shadow-[0_10px_24px_rgba(0,0,0,0.25)]',
        theme.card,
        inQueue ? 'ring-2 ring-[#f0c96d]/70' : '',
      ].join(' ')}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.16),transparent_55%)]"
      />
      <div className="relative flex flex-col items-center text-center">
        <span
          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${theme.badge}`}
        >
          {challenge.category === 'bullet'
            ? 'بولت'
            : challenge.category === 'blitz'
              ? 'بلیتز'
              : 'سریع'}
        </span>
        <h3 className="mt-2 text-base font-black text-white">{challenge.name}</h3>
        <div className="relative mt-3 flex h-16 w-16 items-center justify-center rounded-full border border-white/15 bg-black/25">
          <span className={theme.icon}>{theme.fallback}</span>
        </div>
        <p className="mt-2 font-mono text-sm font-black text-white" dir="ltr">
          {timeControlLabel(challenge.timeControlMs, challenge.incrementMs)}
        </p>
        <div className="mt-3 grid w-full grid-cols-3 rounded-xl border border-white/10 bg-black/25 px-2 py-2 text-[10px] text-[#c9d8ea]">
          <span>
            برد <b className="text-white">{challenge.winPoints.toLocaleString('fa-IR')}</b>
          </span>
          <span>
            مساوی <b className="text-white">{challenge.drawPoints.toLocaleString('fa-IR')}</b>
          </span>
          <span>
            باخت <b className="text-white">{challenge.lossPoints.toLocaleString('fa-IR')}</b>
          </span>
        </div>
        <div className="mt-3 w-full">
          {inQueue ? (
            <button
              type="button"
              onClick={onCancel}
              disabled={disabled}
              className={`${secondaryButton} w-full`}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              در صف — لغو
            </button>
          ) : (
            <button
              type="button"
              onClick={onJoin}
              disabled={disabled}
              className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-black shadow-[0_3px_0_rgba(0,0,0,0.3)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 ${theme.button}`}
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Swords className="h-4 w-4" />
              )}
              {hasQueue ? 'تغییر به این چالش' : 'ورود به صف'}
            </button>
          )}
        </div>
      </div>
    </article>
  )
}

function MatchPanel({
  match,
  hasStoredSeat,
  claiming,
  onClaim,
}: {
  match: WarMatchView
  hasStoredSeat: boolean
  claiming: boolean
  onClaim: () => void
}) {
  const me = match.myColor === 'white' ? match.white : match.black
  const opponent = match.myColor === 'white' ? match.black : match.white
  const canClaim = match.myColor === 'black' && Boolean(match.roomId)

  return (
    <section className="mt-4 overflow-hidden rounded-[1.5rem] border border-[#e2b34a]/50 bg-[linear-gradient(135deg,#33240c,#071426_65%)] shadow-[0_0_28px_rgba(226,179,74,0.14)]">
      <div className="border-b border-[#e2b34a]/20 bg-[#3a2608]/40 px-4 py-2.5">
        <p className="flex items-center gap-1.5 text-xs font-black text-[#f0c96d]">
          <Swords className="h-4 w-4" />
          بازی جنگ تو آماده است
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-4 p-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black text-[#f6e7bf]">
            {me.username} <span className="mx-1 text-[#8fa9c9]">در برابر</span> {opponent.username}
          </p>
          <p className="mt-1 text-xs text-[#c9d8ea]">
            {match.challengeName} · باشگاه {me.clubName} در برابر {opponent.clubName} ·{' '}
            {match.myColor === 'white' ? 'تو سفید هستی' : 'تو سیاه هستی'}
          </p>
          <p className="mt-1 text-[11px] text-[#8fa9c9]">
            {match.roomId
              ? 'بازی در یک اتاق خصوصی ساخته شده است.'
              : 'تختهٔ بازی در حال آماده‌شدن است؛ چند لحظه صبر کن.'}
          </p>
        </div>
        {canClaim ? (
          <button type="button" onClick={onClaim} disabled={claiming} className={primaryButton}>
            {claiming ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
            ورود به بازی
          </button>
        ) : match.myColor === 'white' && match.roomId ? (
          hasStoredSeat ? (
            <Link href={`/online?room=${encodeURIComponent(match.roomId)}`} className={primaryButton}>
              بازگشت به بازی
            </Link>
          ) : (
            <p className="max-w-xs rounded-xl border border-rose-800/50 bg-rose-950/20 px-3 py-2 text-[11px] leading-5 text-rose-200">
              صندلی سفید فقط در همان لحظهٔ ساخت بازی به همین مرورگر داده می‌شود و الان در
              حافظهٔ این مرورگر نیست. اگر همان مرورگر و همان تب است، صفحه را دوباره باز کن؛
              در غیر این صورت این بازی برایت قابل ادامه نیست.
            </p>
          )
        ) : (
          <span className="inline-flex items-center gap-2 text-xs text-[#c9d8ea]">
            <Loader2 className="h-4 w-4 animate-spin" />
            در انتظار شروع
          </span>
        )}
      </div>
    </section>
  )
}

function challengeName(challenges: WarChallenge[], challengeId: string): string {
  return challenges.find((challenge) => challenge.id === challengeId)?.name ?? 'چالش'
}

function timeControlLabel(timeControlMs: number, incrementMs: number): string {
  const minutes = Math.round(timeControlMs / 60_000)
  const increment = Math.round(incrementMs / 1_000)
  return `${minutes} دقیقه${increment > 0 ? ` + ${increment} ثانیه` : ''}`
}

function formatDate(value: string): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(
      new Date(value),
    )
  } catch {
    return ''
  }
}

function formatDateTime(value: string): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value))
  } catch {
    return ''
  }
}
