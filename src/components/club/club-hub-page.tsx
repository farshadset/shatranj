'use client'

import Link from 'next/link'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { Loader2, Plus, Search, Shield, UserPlus } from 'lucide-react'

import { PageRail } from '@/components/home/page-rail'
import { ProfileAvatar } from '@/components/profile/profile-avatar'
import { EmblemArtwork, EmblemPicker } from '@/components/clubs/club-emblem'
import { showAppToast } from '@/components/ui/app-toast'
import {
  ClubClientError,
  createClub,
  fetchClubs,
  joinClub,
} from '@/lib/clubs/client'
import {
  CLUB_DESCRIPTION_MAX,
  CLUB_MEMBER_CAP,
  CLUB_NAME_MAX,
  CLUB_TAG_MAX,
  type ClubEmblem as EmblemId,
} from '@/lib/clubs/rules'
import type { ClubSummary, ClubsOverview } from '@/lib/clubs/types'

type ClubHubTab = 'overview' | 'members' | 'create' | 'join'

const inputClass =
  'w-full rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2 text-sm text-slate-100 outline-none ring-[#b3b3b3] transition placeholder:text-slate-500 focus:ring-2'

const primaryButton =
  'inline-flex items-center justify-center gap-1.5 rounded-[4px] bg-[#2F5F8F] px-4 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(16,34,54,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A73A8] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(16,34,54,0.5)] disabled:cursor-not-allowed disabled:opacity-60'

const secondaryButton =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-[#4d4d4d] hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-60'

const tabBase =
  '-mb-px flex-1 whitespace-nowrap border-b-2 px-1 py-2 text-xs font-semibold transition sm:px-2 sm:text-sm'

function fa(value: number): string {
  return value.toLocaleString('fa-IR')
}

function ClubEmblemAvatar({
  emblem,
  size = 96,
}: {
  emblem: EmblemId
  size?: number
}) {
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center overflow-hidden rounded-[4px] bg-[#3A3A3A]"
      style={{ width: size, height: size }}
    >
      <EmblemArtwork emblem={emblem} className="h-[70%] w-[70%] object-contain" />
    </span>
  )
}

function ClubStatCard({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint: string
}) {
  return (
    <div className="rounded-xl bg-[#2A2A2A] px-3 py-2.5">
      <p className="text-[10px] font-bold text-slate-400">{label}</p>
      <p className="mt-1 text-base font-bold leading-tight text-slate-100 lg:text-lg">
        {value}
      </p>
      <p className="mt-1 text-[10px] text-slate-500">{hint}</p>
    </div>
  )
}

export function ClubHubPage({
  initialOverview = null,
}: {
  initialOverview?: ClubsOverview | null
}) {
  const [overview, setOverview] = useState<ClubsOverview | null>(initialOverview)
  const [loading, setLoading] = useState(!initialOverview)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [activeTab, setActiveTab] = useState<ClubHubTab>(() =>
    initialOverview?.myClub ? 'overview' : 'create',
  )
  const [name, setName] = useState('')
  const [tag, setTag] = useState('')
  const [description, setDescription] = useState('')
  const [emblem, setEmblem] = useState<EmblemId>('bolt')
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [joiningId, setJoiningId] = useState<string | null>(null)
  const [joinError, setJoinError] = useState<string | null>(null)
  const debounceRef = useRef<number | null>(null)

  const load = useCallback(async (term = '') => {
    setLoadError(null)
    try {
      setOverview(await fetchClubs(term))
    } catch (error: unknown) {
      setLoadError(
        error instanceof ClubClientError
          ? error.message
          : 'فهرست کلاب‌ها خوانده نشد.',
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current)
    debounceRef.current = window.setTimeout(() => {
      void load(search)
    }, 280)
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current)
    }
  }, [search, load])

  const viewer = overview?.viewer ?? null
  const myClub = overview?.myClub ?? null

  useEffect(() => {
    if (myClub && (activeTab === 'create' || activeTab === 'join')) {
      setActiveTab('overview')
    } else if (!myClub && (activeTab === 'overview' || activeTab === 'members')) {
      setActiveTab('create')
    }
  }, [myClub, activeTab])

  const submitCreate = useCallback(
    async (event: FormEvent) => {
      event.preventDefault()
      if (createBusy) return
      setCreateBusy(true)
      setCreateError(null)
      setSuggestions([])
      try {
        const club = await createClub({
          name: name.trim(),
          tag: tag.trim().toUpperCase(),
          description: description.trim(),
          emblem,
        })
        setName('')
        setTag('')
        setDescription('')
        setEmblem('bolt')
        setOverview((current) =>
          current
            ? {
                ...current,
                myClub: club,
                clubs: current.clubs.map((item) =>
                  item.id === club.id ? { ...item, isMine: true } : item,
                ),
              }
            : current,
        )
        setActiveTab('overview')
        showAppToast(`کلاب «${club.name}» ساخته شد.`, 'success')
        void load(search)
      } catch (error: unknown) {
        setCreateError(
          error instanceof ClubClientError
            ? error.message
            : 'ساخت کلاب ممکن نشد.',
        )
        if (error instanceof ClubClientError) {
          setSuggestions(error.suggestions)
        }
      } finally {
        setCreateBusy(false)
      }
    },
    [createBusy, name, tag, description, emblem, load, search],
  )

  const handleJoin = useCallback(
    async (club: ClubSummary) => {
      if (joiningId) return
      setJoiningId(club.id)
      setJoinError(null)
      try {
        const result = await joinClub(club.id)
        setOverview((current) =>
          current
            ? {
                ...current,
                myClub: result.club,
                clubs: current.clubs.map((item) =>
                  item.id === club.id ? { ...item, isMine: true } : item,
                ),
              }
            : current,
        )
        setActiveTab('overview')
        showAppToast(`عضو کلاب «${result.club.name}» شدی.`, 'success')
        void load(search)
      } catch (error: unknown) {
        setJoinError(
          error instanceof ClubClientError
            ? error.message
            : 'عضویت در کلاب ممکن نشد.',
        )
      } finally {
        setJoiningId(null)
      }
    },
    [joiningId, load, search],
  )

  const tabs: Array<{ id: ClubHubTab; label: string }> = myClub
    ? [
        { id: 'overview', label: 'کلاب من' },
        { id: 'members', label: 'اعضا' },
      ]
    : [
        { id: 'create', label: 'ساخت کلاب' },
        { id: 'join', label: 'عضویت در کلاب' },
      ]

  return (
    <main
      dir="rtl"
      className="flex min-h-[100dvh] flex-col bg-[#161616] text-slate-100 lg:flex-row"
      data-testid="club-hub-page"
    >
      <PageRail activeDestinationId="club" />

      <div className="flex min-w-0 flex-1 items-start">
        <section className="w-full space-y-5 rounded-none bg-gradient-to-b from-[#242424] to-[#1B1B1B] p-5 shadow-none">
          {loading && !overview ? (
            <p className="flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              در حال خواندن کلاب‌ها…
            </p>
          ) : null}

          {overview ? (
            <>
              {myClub ? (
                <div className="flex flex-row-reverse items-center gap-4">
                  <ClubEmblemAvatar emblem={myClub.emblem} size={96} />
                  <div className="relative flex min-w-0 flex-1 flex-col lg:block">
                    <div
                      dir="ltr"
                      className="mt-4 flex items-center gap-2 lg:mt-0 lg:pr-8"
                    >
                      <p
                        className="truncate text-base font-bold text-white"
                        data-testid="club-hub-title"
                      >
                        {myClub.name}
                      </p>
                      <span
                        dir="rtl"
                        className="ml-auto flex shrink-0 items-baseline gap-1.5 whitespace-nowrap text-xs text-slate-400 lg:hidden"
                      >
                        تگ{' '}
                        <span
                          dir="ltr"
                          className="font-semibold text-slate-200"
                        >
                          {myClub.tag}
                        </span>
                      </span>
                    </div>
                    <div
                      className="order-first mt-0 flex flex-wrap items-center justify-start gap-x-6 gap-y-2 text-xs text-slate-400 lg:mt-4"
                      data-testid="club-hub-facts"
                    >
                      <span className="flex items-center gap-1.5">
                        <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          امتیاز{' '}
                          <span className="font-semibold text-slate-200">
                            {fa(myClub.rating)}
                          </span>
                        </span>
                      </span>
                      <span>
                        <span className="font-semibold text-slate-200">
                          {fa(myClub.memberCount)}
                        </span>{' '}
                        عضو
                      </span>
                      <span>
                        امتیاز جنگ{' '}
                        <span className="font-semibold text-slate-200">
                          {fa(myClub.warPoints)}
                        </span>
                      </span>
                      <span className="hidden ms-auto items-baseline gap-1.5 whitespace-nowrap lg:flex">
                        تگ{' '}
                        <span
                          dir="ltr"
                          className="font-semibold text-slate-200"
                        >
                          {myClub.tag}
                        </span>
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-row-reverse items-center gap-4">
                  <ProfileAvatar name={viewer?.username ?? ''} size={96} />
                  <div className="relative flex min-w-0 flex-1 flex-col lg:block">
                    <div
                      dir="ltr"
                      className="mt-4 flex items-center gap-2 lg:mt-0 lg:pr-8"
                    >
                      <p
                        className="truncate text-base font-bold text-white"
                        data-testid="club-hub-viewer"
                      >
                        {viewer?.username ?? 'مهمان'}
                      </p>
                    </div>
                    <div
                      className="order-first mt-0 flex flex-wrap items-center justify-start gap-x-6 gap-y-2 text-xs text-slate-400 lg:mt-4"
                      data-testid="club-hub-facts"
                    >
                      <span className="flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 rounded-full bg-[#565650]"
                          aria-hidden="true"
                        />
                        {viewer ? 'بدون کلاب' : 'وارد نشده‌ای'}
                      </span>
                      <span>
                        <span className="font-semibold text-slate-200">
                          {fa(overview.clubs.length)}
                        </span>{' '}
                        کلاب
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {loadError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-xs leading-6 text-rose-200"
                >
                  {loadError}
                </div>
              ) : null}

              {!viewer ? (
                <div
                  className="space-y-3 rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] p-5 text-center"
                  data-testid="club-hub-guest"
                >
                  <Shield
                    className="mx-auto h-8 w-8 text-slate-500"
                    aria-hidden="true"
                  />
                  <p className="text-sm font-semibold text-slate-200">
                    برای ساخت یا عضویت در کلاب وارد حساب کاربری شو.
                  </p>
                  <div className="flex items-center justify-center gap-2">
                    <Link href="/login" className={primaryButton}>
                      ورود
                    </Link>
                    <Link href="/signup" className={secondaryButton}>
                      ثبت‌نام
                    </Link>
                  </div>
                </div>
              ) : (
                <>
                  <div
                    className="flex border-b border-[#3A3A3A]"
                    role="tablist"
                    aria-label="بخش‌های کلاب"
                    data-testid="club-hub-tabs"
                  >
                    {tabs.map((tab) => {
                      const selected = activeTab === tab.id
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          onClick={() => setActiveTab(tab.id)}
                          data-testid={`club-hub-tab-${tab.id}`}
                          className={[
                            tabBase,
                            selected
                              ? 'border-sky-300 text-white'
                              : 'border-transparent text-slate-400 hover:text-slate-200',
                          ].join(' ')}
                        >
                          {tab.label}
                        </button>
                      )
                    })}
                  </div>

                  {myClub && activeTab === 'overview' ? (
                    <div
                      className="profile-tab-pane space-y-4"
                      data-testid="club-hub-overview"
                    >
                      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                        <ClubStatCard
                          label="امتیاز کلاب"
                          value={fa(myClub.rating)}
                          hint="میانگین ریتینگ اعضا"
                        />
                        <ClubStatCard
                          label="امتیاز جنگ"
                          value={fa(myClub.warPoints)}
                          hint="مجموع امتیازهای جنگ"
                        />
                        <ClubStatCard
                          label="اعضا"
                          value={fa(myClub.memberCount)}
                          hint={`از ${fa(CLUB_MEMBER_CAP)} نفر`}
                        />
                        <ClubStatCard
                          label="جنگ‌ها"
                          value={fa(myClub.warsPlayed)}
                          hint={myClub.warEnabled ? 'جنگ فعال است' : 'جنگ غیرفعال'}
                        />
                      </div>
                      <div className="rounded-xl bg-[#2A2A2A] px-4 py-3">
                        <p className="text-[11px] font-bold text-slate-400">
                          دربارهٔ کلاب
                        </p>
                        <p className="mt-1 text-xs leading-6 text-slate-200">
                          {myClub.description || 'این کلاب هنوز توضیحی ندارد.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/clubs/${myClub.id}`}
                          className={primaryButton}
                          data-testid="club-hub-open-club"
                        >
                          صفحهٔ کلاب
                        </Link>
                        <Link href="/clubs/war" className={secondaryButton}>
                          جنگ کلاب‌ها
                        </Link>
                      </div>
                    </div>
                  ) : null}

                  {myClub && activeTab === 'members' ? (
                    <div
                      className="profile-tab-pane space-y-2"
                      data-testid="club-hub-members"
                    >
                      <p className="text-xs text-slate-200">اعضای کلاب</p>
                      <div className="space-y-1">
                        {myClub.members.map((member) => (
                          <div
                            key={member.profileId}
                            className="flex items-center justify-between gap-3 rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <ProfileAvatar name={member.username} size={32} />
                              <div className="min-w-0">
                                <Link
                                  href={`/profile/${encodeURIComponent(member.username)}`}
                                  className="block truncate text-xs font-semibold text-slate-100 hover:underline"
                                >
                                  {member.username}
                                </Link>
                                <p className="text-[10px] text-slate-500">
                                  {member.role === 'leader'
                                    ? 'مدیر کلاب'
                                    : member.role === 'officer'
                                      ? 'افسر کلاب'
                                      : 'عضو'}
                                </p>
                              </div>
                            </div>
                            <span className="shrink-0 text-xs text-slate-400">
                              {fa(member.rating)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {!myClub && activeTab === 'create' ? (
                    <form
                      onSubmit={submitCreate}
                      className="profile-tab-pane space-y-4 rounded-xl border border-[#3A3A3A] bg-[#262626] p-4"
                      data-testid="club-hub-create-form"
                    >
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-slate-200">
                          ساخت کلاب تازه
                        </p>
                        <p className="text-xs leading-6 text-slate-400">
                          با ساخت کلاب مدیر آن می‌شوی و بقیه می‌توانند از فهرست به
                          تو بپیوندند.
                        </p>
                      </div>

                      {createError ? (
                        <p
                          role="alert"
                          className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
                        >
                          {createError}
                        </p>
                      ) : null}

                      {suggestions.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[10px] text-slate-400">
                            نام‌های آزاد:
                          </span>
                          {suggestions.map((suggestion) => (
                            <button
                              key={suggestion}
                              type="button"
                              onClick={() => {
                                setName(suggestion)
                                setSuggestions([])
                                setCreateError(null)
                              }}
                              className="rounded-full border border-[#3A3A3A] bg-[#2A2A2A] px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-[#4d4d4d] hover:bg-[#333333]"
                            >
                              {suggestion}
                            </button>
                          ))}
                        </div>
                      ) : null}

                      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                        <label className="block space-y-2 text-xs text-slate-200">
                          نام کلاب
                          <input
                            value={name}
                            onChange={(event) => {
                              setName(event.target.value)
                              setSuggestions([])
                            }}
                            maxLength={CLUB_NAME_MAX}
                            placeholder="مثلاً: عقاب"
                            className={inputClass}
                            data-testid="club-hub-create-name"
                            required
                          />
                          <span className="block text-[10px] font-normal text-slate-500">
                            {fa(name.length)} / {fa(CLUB_NAME_MAX)}
                          </span>
                        </label>
                        <label className="block space-y-2 text-xs text-slate-200">
                          تگ
                          <input
                            value={tag}
                            onChange={(event) =>
                              setTag(
                                event.target.value
                                  .toUpperCase()
                                  .replace(/[^A-Z0-9]/g, ''),
                              )
                            }
                            maxLength={CLUB_TAG_MAX}
                            placeholder="مثلاً: EAGLE"
                            className={`${inputClass} tracking-[0.2em]`}
                            dir="ltr"
                            data-testid="club-hub-create-tag"
                            required
                          />
                          <span className="block text-[10px] font-normal text-slate-500">
                            {fa(tag.length)} / {fa(CLUB_TAG_MAX)}
                          </span>
                        </label>
                        <div className="block space-y-2 text-xs text-slate-200">
                          نشان کلاب
                          <EmblemPicker value={emblem} onChange={setEmblem} />
                        </div>
                      </div>

                      <label className="block space-y-2 text-xs text-slate-200">
                        توضیح کوتاه
                        <textarea
                          value={description}
                          onChange={(event) =>
                            setDescription(event.target.value)
                          }
                          maxLength={CLUB_DESCRIPTION_MAX}
                          rows={2}
                          placeholder="کلاب ما برای بازی‌های دوستانه و جنگ‌های ماهانه است."
                          className={inputClass}
                          data-testid="club-hub-create-description"
                        />
                        <span className="block text-[10px] font-normal text-slate-500">
                          {fa(description.length)} / {fa(CLUB_DESCRIPTION_MAX)}
                        </span>
                      </label>

                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={createBusy}
                          data-testid="club-hub-create-submit"
                          className={primaryButton}
                        >
                          {createBusy ? (
                            <Loader2
                              className="h-4 w-4 animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <Plus
                              className="h-4 w-4"
                              strokeWidth={3}
                              aria-hidden="true"
                            />
                          )}
                          ساخت کلاب
                        </button>
                      </div>
                    </form>
                  ) : null}

                  {!myClub && activeTab === 'join' ? (
                    <div
                      className="profile-tab-pane space-y-3"
                      data-testid="club-hub-join"
                    >
                      <label className="block max-w-full space-y-2 sm:max-w-xs">
                        <span className="text-xs text-slate-200">
                          جستجوی کلاب
                        </span>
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
                            data-testid="club-hub-search"
                          />
                        </div>
                      </label>

                      {joinError ? (
                        <p
                          role="alert"
                          className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
                        >
                          {joinError}
                        </p>
                      ) : null}

                      {loading ? (
                        <p className="flex items-center gap-2 text-xs text-slate-400">
                          <Loader2
                            className="h-4 w-4 animate-spin"
                            aria-hidden="true"
                          />
                          در حال خواندن کلاب‌ها…
                        </p>
                      ) : overview.clubs.length === 0 ? (
                        <div className="rounded-xl border border-[#3A3A3A] bg-[#2A2A2A] px-4 py-8 text-center">
                          <p className="text-sm font-semibold text-slate-200">
                            کلابی پیدا نشد
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            {search
                              ? 'عبارت دیگری را جستجو کن.'
                              : 'اولین کلاب را تو بساز.'}
                          </p>
                        </div>
                      ) : (
                        <div
                          className="space-y-1"
                          data-testid="club-hub-list"
                        >
                          {overview.clubs.map((club) => {
                            const full = club.memberCount >= CLUB_MEMBER_CAP
                            const joining = joiningId === club.id
                            return (
                              <div
                                key={club.id}
                                className="flex items-center justify-between gap-3 rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2"
                                data-testid={`club-hub-row-${club.id}`}
                              >
                                <div className="flex min-w-0 items-center gap-3">
                                  <span
                                    aria-hidden="true"
                                    className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-[4px] bg-[#3A3A3A]"
                                  >
                                    <EmblemArtwork
                                      emblem={club.emblem}
                                      className="h-[70%] w-[70%] object-contain"
                                    />
                                  </span>
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <Link
                                        href={`/clubs/${club.id}`}
                                        className="truncate text-sm font-semibold text-slate-100 hover:underline"
                                      >
                                        {club.name}
                                      </Link>
                                      <span
                                        dir="ltr"
                                        className="text-[10px] font-bold tracking-[0.18em] text-slate-500"
                                      >
                                        {club.tag}
                                      </span>
                                    </div>
                                    <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-400">
                                      {club.description || 'بدون توضیح'}
                                    </p>
                                    <p className="mt-0.5 text-[10px] text-slate-500">
                                      امتیاز {fa(club.rating)} ·{' '}
                                      {fa(club.memberCount)} عضو
                                    </p>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void handleJoin(club)}
                                  disabled={joiningId !== null || full}
                                  data-testid={`club-hub-join-${club.id}`}
                                  className={`${primaryButton} shrink-0 px-3 py-2 text-[11px]`}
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
                                  {full ? 'پر است' : 'عضویت'}
                                </button>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  ) : null}
                </>
              )}
            </>
          ) : null}
        </section>
      </div>
    </main>
  )
}
