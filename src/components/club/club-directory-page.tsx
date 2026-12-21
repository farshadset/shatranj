'use client'

import Link from 'next/link'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { ArrowRight, Loader2, Search, Shield, UserPlus } from 'lucide-react'

import { PageRail } from '@/components/home/page-rail'
import { EmblemArtwork } from '@/components/clubs/club-emblem'
import { showAppToast } from '@/components/ui/app-toast'
import {
  HubClubClientError,
  fetchHubClubs,
  joinHubClub,
} from '@/lib/club-hub/client'
import type { HubClubsOverview } from '@/lib/club-hub/types'

const inputClass =
  'w-full rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2 text-sm text-slate-100 outline-none ring-[#b3b3b3] transition placeholder:text-slate-500 focus:ring-2'

const primaryButton =
  'inline-flex items-center justify-center gap-1.5 rounded-[4px] bg-[#2F5F8F] px-4 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(16,34,54,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A73A8] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(16,34,54,0.5)] disabled:cursor-not-allowed disabled:opacity-60'

const secondaryButton =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-[#4d4d4d] hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-60'

function fa(value: number): string {
  return value.toLocaleString('fa-IR')
}

export function ClubDirectoryPage({
  initialOverview = null,
}: {
  initialOverview?: HubClubsOverview | null
}) {
  const [overview, setOverview] = useState<HubClubsOverview | null>(initialOverview)
  const [loading, setLoading] = useState(!initialOverview)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [joiningId, setJoiningId] = useState<string | null>(null)
  const [joinError, setJoinError] = useState<string | null>(null)
  const debounceRef = useRef<number | null>(null)
  const firstLoadRef = useRef(true)

  const load = useCallback(async (term = '') => {
    setLoadError(null)
    try {
      setOverview(await fetchHubClubs(term))
    } catch (error: unknown) {
      setLoadError(
        error instanceof HubClubClientError
          ? error.message
          : 'فهرست کلاب‌ها خوانده نشد.',
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const first = firstLoadRef.current
    firstLoadRef.current = false
    if (first && initialOverview) return
    if (debounceRef.current) window.clearTimeout(debounceRef.current)
    debounceRef.current = window.setTimeout(
      () => {
        void load(search)
      },
      first ? 0 : 280,
    )
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current)
    }
  }, [search, load, initialOverview])

  const viewer = overview?.viewer ?? null
  const myClub = overview?.myClub ?? null

  const handleJoin = useCallback(
    async (clubId: string) => {
      if (joiningId) return
      setJoiningId(clubId)
      setJoinError(null)
      try {
        const result = await joinHubClub(clubId)
        setOverview((current) => {
          if (!current) return current
          return {
            ...current,
            myClub: result.club,
            clubs: current.clubs.map((item) =>
              item.id === clubId
                ? {
                    ...item,
                    isMine: true,
                    memberCount: result.club.memberCount,
                  }
                : item,
            ),
          }
        })
        showAppToast(`عضو کلاب «${result.club.name}» شدی.`, 'success')
        void load(search)
      } catch (error: unknown) {
        setJoinError(
          error instanceof HubClubClientError
            ? error.message
            : 'عضویت در کلاب ممکن نشد.',
        )
      } finally {
        setJoiningId(null)
      }
    },
    [joiningId, load, search],
  )

  return (
    <main
      dir="rtl"
      className="flex min-h-[100dvh] flex-col bg-[#161616] text-slate-100 lg:flex-row"
      data-testid="club-directory-page"
    >
      <PageRail activeDestinationId="club" />

      <div className="flex min-w-0 flex-1 items-start">
        <section className="w-full space-y-5 bg-gradient-to-b from-[#242424] to-[#1B1B1B] p-5">
          <header className="space-y-1.5 text-center">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <div className="justify-self-start">
                <Link
                  href="/club"
                  aria-label="بازگشت به کلاب"
                  className={secondaryButton}
                >
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  بازگشت
                </Link>
              </div>
              <h1 className="text-2xl font-black leading-tight text-white lg:text-3xl">
                کلاب‌ها
              </h1>
              <span aria-hidden="true" />
            </div>
            <p className="mx-auto max-w-2xl text-xs leading-6 text-slate-300 lg:text-sm">
              همهٔ کلاب‌های چیلی‌چس، از قوی‌ترین تا تازه‌ترین. یکی را انتخاب کن و به آن بپیوند.
            </p>
          </header>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <label className="block w-full max-w-full space-y-2 sm:max-w-xs">
              <span className="text-xs text-slate-200">جستجوی کلاب</span>
              <div className="relative w-full">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                  aria-hidden="true"
                />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="نام کلاب را جستجو کن"
                  className={`${inputClass} pl-9`}
                  data-testid="club-directory-search"
                />
              </div>
            </label>
            {overview ? (
              <p className="text-xs text-slate-400">
                {fa(overview.clubs.length)} کلاب
              </p>
            ) : null}
          </div>

          {loadError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-xs leading-6 text-rose-200"
            >
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => {
                  setLoading(true)
                  void load(search)
                }}
                className={secondaryButton}
              >
                تلاش دوباره
              </button>
            </div>
          ) : null}

          {!viewer && overview ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-4 py-3">
              <p className="flex items-center gap-2 text-xs text-slate-300">
                <Shield className="h-4 w-4 text-slate-500" aria-hidden="true" />
                برای عضویت در کلاب وارد حساب کاربری شو.
              </p>
              <div className="flex items-center gap-2">
                <Link href="/login" className={primaryButton}>
                  ورود
                </Link>
                <Link href="/signup" className={secondaryButton}>
                  ثبت‌نام
                </Link>
              </div>
            </div>
          ) : null}

          {viewer && myClub ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-4 py-3">
              <p className="text-xs text-slate-300">
                تو عضو کلاب «{myClub.name}» هستی.
              </p>
              <Link href="/club" className={secondaryButton}>
                کلاب من
              </Link>
            </div>
          ) : null}

          {joinError ? (
            <p
              role="alert"
              className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              {joinError}
            </p>
          ) : null}

          {loading && !overview ? (
            <p className="flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              در حال خواندن کلاب‌ها…
            </p>
          ) : overview && overview.clubs.length === 0 ? (
            <div className="rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-4 py-8 text-center">
              <p className="text-sm font-semibold text-slate-200">
                کلابی پیدا نشد
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {search ? 'عبارت دیگری را جستجو کن.' : 'اولین کلاب را تو بساز.'}
              </p>
              <Link href="/club" className={`${primaryButton} mt-4`}>
                رفتن به کلاب
              </Link>
            </div>
          ) : overview ? (
            <div
              className="flex flex-col gap-3"
              data-testid="club-directory-list"
            >
              {overview.clubs.map((club) => {
                const joining = joiningId === club.id
                const canJoin = viewer !== null && !myClub
                return (
                  <article
                    key={club.id}
                    className="relative flex flex-col gap-3 rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] p-4 transition-colors hover:border-[#4d4d4d] md:flex-row md:items-center md:gap-4"
                    data-testid={`club-directory-card-${club.id}`}
                  >
                    <Link
                      href={`/club/clubs/${club.id}`}
                      aria-label={`مشاهده کلاب ${club.name}`}
                      data-testid={`club-directory-open-${club.id}`}
                      className="absolute inset-0 z-10 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5b757]/70"
                    />
                    <dl className="grid grid-cols-2 gap-2 text-center md:w-60 md:shrink-0">
                      <div className="rounded-lg border border-[#3A3A3A] bg-[#222222] px-2 py-1.5">
                        <dt className="text-[10px] text-slate-500">امتیاز</dt>
                        <dd className="text-sm font-bold text-slate-100">
                          {fa(club.rating)}
                        </dd>
                      </div>
                      <div className="rounded-lg border border-[#3A3A3A] bg-[#222222] px-2 py-1.5">
                        <dt className="text-[10px] text-slate-500">اعضا</dt>
                        <dd className="text-sm font-bold text-slate-100">
                          {fa(club.memberCount)}
                        </dd>
                      </div>
                    </dl>

                    <div className="flex min-w-0 flex-1 items-start justify-end gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <h2 className="truncate text-base font-bold text-white">
                            {club.name}
                          </h2>
                          {club.isMine ? (
                            <span className="rounded-full bg-[#2F5F8F]/30 px-2 py-0.5 text-[10px] font-semibold text-sky-200">
                              کلاب تو
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-400">
                          {club.description || 'بدون توضیح'}
                        </p>
                      </div>
                      <span
                        aria-hidden="true"
                        className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-[6px] bg-[#3A3A3A]"
                      >
                        <EmblemArtwork
                          emblem={club.emblem}
                          className="h-[70%] w-[70%] object-contain"
                        />
                      </span>
                    </div>

                    {canJoin ? (
                      <div className="relative z-20 mt-auto md:mt-0 md:w-36 md:shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleJoin(club.id)}
                          disabled={joiningId !== null}
                          data-testid={`club-directory-join-${club.id}`}
                          className={`${primaryButton} w-full px-3 py-2 text-xs`}
                        >
                          {joining ? (
                            <Loader2
                              className="h-4 w-4 animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <UserPlus
                              className="h-4 w-4"
                              aria-hidden="true"
                            />
                          )}
                          عضویت در کلاب
                        </button>
                      </div>
                    ) : null}
                  </article>
                )
              })}
            </div>
          ) : null}
        </section>
      </div>
    </main>
  )
}
