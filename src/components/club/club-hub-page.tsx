'use client'

import Link from 'next/link'
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  HelpCircle,
  Loader2,
  Pencil,
  Plus,
  Search,
  Shield,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react'

import { PageRail } from '@/components/home/page-rail'
import { ProfileAvatar } from '@/components/profile/profile-avatar'
import { EmblemArtwork, EmblemPicker } from '@/components/clubs/club-emblem'
import { IranSearchIcon } from '@/components/clubs/iran-search-icon'
import { showAppToast } from '@/components/ui/app-toast'
import {
  HubClubClientError,
  createHubClub,
  deleteHubClub,
  fetchHubClubs,
  joinHubClub,
  updateHubClub,
} from '@/lib/club-hub/client'
import {
  CLUB_DESCRIPTION_MAX,
  CLUB_NAME_MAX,
  clubTagForEmblem,
  type ClubEmblem as EmblemId,
} from '@/lib/club-hub/rules'
import type { HubClubSummary, HubClubsOverview } from '@/lib/club-hub/types'

type ClubHubTab = 'overview' | 'members' | 'join'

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
  initialOverview?: HubClubsOverview | null
}) {
  const [overview, setOverview] = useState<HubClubsOverview | null>(initialOverview)
  const [loading, setLoading] = useState(!initialOverview)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [activeTab, setActiveTab] = useState<ClubHubTab>(() =>
    initialOverview?.myClub ? 'overview' : 'join',
  )
  const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null)
  const formOpen = formMode !== null
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const formTitleId = useId()
  const deleteTitleId = useId()
  const deleteDescriptionId = useId()
  const helpTitleId = useId()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [emblem, setEmblem] = useState<EmblemId>('bolt')
  const [formBusy, setFormBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])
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
    setHost(document.body)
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
  const canCreate = viewer !== null && !myClub

  useEffect(() => {
    if (!overview) return
    if (myClub && activeTab === 'join') setActiveTab('overview')
    if (!myClub && (activeTab === 'overview' || activeTab === 'members')) {
      setActiveTab('join')
    }
  }, [overview, myClub, activeTab])

  const closeForm = useCallback(() => {
    setFormMode(null)
    setDeleteConfirmOpen(false)
    setDeleteError(null)
    setName('')
    setDescription('')
    setEmblem('bolt')
    setFormError(null)
    setSuggestions([])
  }, [])

  const openEditForm = useCallback(() => {
    if (!myClub || !myClub.canManage) return
    setName(myClub.name)
    setDescription(myClub.description)
    setEmblem(myClub.emblem)
    setFormError(null)
    setDeleteConfirmOpen(false)
    setDeleteError(null)
    setSuggestions([])
    setFormMode('edit')
  }, [myClub])

  useEffect(() => {
    if (!formOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || formBusy) return
      if (deleteConfirmOpen) {
        setDeleteConfirmOpen(false)
        setDeleteError(null)
        return
      }
      closeForm()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [formOpen, formBusy, deleteConfirmOpen, closeForm])

  useEffect(() => {
    if (!helpOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setHelpOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [helpOpen])

  const submitForm = useCallback(
    async (event: FormEvent) => {
      event.preventDefault()
      if (formBusy || !formMode) return
      if (formMode === 'edit' && (!myClub || !myClub.canManage)) return
      const activeMode = formMode
      setFormBusy(true)
      setFormError(null)
      setSuggestions([])
      try {
        const input = {
          name: name.trim(),
          tag: clubTagForEmblem(emblem),
          description: description.trim(),
          emblem,
        }
        if (activeMode === 'edit' && myClub) {
          const club = await updateHubClub(myClub.id, input)
          setOverview((current) => {
            if (!current) return current
            return {
              ...current,
              myClub: club,
              clubs: current.clubs.map((item) =>
                item.id === club.id
                  ? {
                      ...item,
                      name: club.name,
                      tag: club.tag,
                      description: club.description,
                      emblem: club.emblem,
                      rating: club.rating,
                      memberCount: club.memberCount,
                    }
                  : item,
              ),
            }
          })
          showAppToast(`اطلاعات کلاب «${club.name}» ذخیره شد.`, 'success')
        } else {
          const club = await createHubClub(input)
          setOverview((current) => {
            if (!current) return current
            return {
              ...current,
              myClub: club,
              clubs: current.clubs.some((item) => item.id === club.id)
                ? current.clubs.map((item) =>
                    item.id === club.id
                      ? { ...item, isMine: true, memberCount: club.memberCount }
                      : item,
                  )
                : current.clubs,
            }
          })
          setActiveTab('overview')
          showAppToast(`کلاب «${club.name}» ساخته شد.`, 'success')
        }
        closeForm()
        void load(search)
      } catch (error: unknown) {
        setFormError(
          error instanceof HubClubClientError
            ? error.message
            : activeMode === 'edit'
              ? 'ذخیرهٔ تغییرات انجام نشد.'
              : 'ساختن کلاب انجام نشد.',
        )
        if (error instanceof HubClubClientError) {
          setSuggestions(error.suggestions)
        }
      } finally {
        setFormBusy(false)
      }
    },
    [formBusy, formMode, myClub, name, description, emblem, closeForm, load, search],
  )

  const confirmDeleteClub = useCallback(async () => {
    if (formBusy || !myClub || !myClub.canManage) return
    const club = myClub
    setFormBusy(true)
    setDeleteError(null)
    try {
      await deleteHubClub(club.id)
      setOverview((current) => {
        if (!current) return current
        return {
          ...current,
          myClub: null,
          clubs: current.clubs.filter((item) => item.id !== club.id),
        }
      })
      closeForm()
      showAppToast(`کلاب «${club.name}» حذف شد.`, 'success')
      void load(search)
    } catch (error: unknown) {
      setDeleteError(
        error instanceof HubClubClientError
          ? error.message
          : 'حذف کلاب انجام نشد.',
      )
    } finally {
      setFormBusy(false)
    }
  }, [formBusy, myClub, closeForm, load, search])

  const handleJoin = useCallback(
    async (club: HubClubSummary) => {
      if (joiningId) return
      setJoiningId(club.id)
      setJoinError(null)
      try {
        const result = await joinHubClub(club.id)
        setOverview((current) => {
          if (!current) return current
          return {
            ...current,
            myClub: result.club,
            clubs: current.clubs.map((item) =>
              item.id === club.id
                ? {
                    ...item,
                    isMine: true,
                    memberCount: result.club.memberCount,
                  }
                : item,
            ),
          }
        })
        setActiveTab('overview')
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

  const tabs: Array<{ id: ClubHubTab; label: string }> = myClub
    ? [
        { id: 'overview', label: 'کلاب من' },
        { id: 'members', label: 'اعضا' },
      ]
    : []

  return (
    <main
      dir="rtl"
      className="flex min-h-[100dvh] flex-col bg-[#161616] text-slate-100 lg:flex-row"
      data-testid="club-hub-page"
    >
      <PageRail activeDestinationId="club" />

      <div className="flex min-w-0 flex-1 items-start">
        <section className="w-full space-y-5 rounded-none bg-gradient-to-b from-[#242424] to-[#1B1B1B] p-5 shadow-none">
          <header className="space-y-1.5 text-center">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <div className="justify-self-start">
                {canCreate ? (
                  <button
                    type="button"
                    onClick={() => {
                      setFormError(null)
                      setSuggestions([])
                      setFormMode('create')
                    }}
                    data-testid="club-hub-create-open"
                    className={primaryButton}
                  >
                    <Plus
                      className="h-4 w-4"
                      strokeWidth={3}
                      aria-hidden="true"
                    />
                    ساخت کلاب
                  </button>
                ) : null}
              </div>
              <h1 className="text-2xl font-black leading-tight text-white lg:text-3xl">
                کلاب
              </h1>
              <div className="flex items-center gap-1.5 justify-self-end">
                <Link
                  href="/club/clubs"
                  aria-label="دیدن همهٔ کلاب‌ها"
                  title="همهٔ کلاب‌ها"
                  className="grid h-9 w-9 place-items-center rounded-full border border-[#3A3A3A] bg-[#2A2A2A] text-slate-300 transition hover:border-[#4d4d4d] hover:bg-[#333333] hover:text-white"
                >
                  <IranSearchIcon className="h-5 w-5" />
                </Link>
                <button
                  type="button"
                  onClick={() => setHelpOpen(true)}
                  aria-label="راهنمای کلاب"
                  title="کلاب چطور کار می‌کند؟"
                  data-testid="club-hub-help-open"
                  className="grid h-9 w-9 place-items-center rounded-full border border-[#3A3A3A] bg-[#2A2A2A] text-slate-300 transition hover:border-[#4d4d4d] hover:bg-[#333333] hover:text-white"
                >
                  <HelpCircle className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            </div>
            <p className="mx-auto max-w-2xl text-xs leading-6 text-slate-300 lg:text-sm">
              یک کلاب بساز یا به یکی بپیوند. با شرکت در رقابت‌ها امتیاز خودت و کلابت را بالا ببر.
            </p>
          </header>

          {loading && !overview ? (
            <p className="flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              در حال خواندن کلاب‌ها…
            </p>
          ) : null}

          {!overview && loadError ? (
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
                      {myClub.canManage ? (
                        <button
                          type="button"
                          onClick={openEditForm}
                          data-testid="club-hub-edit-open"
                          aria-label="ویرایش اطلاعات کلاب"
                          title="ویرایش اطلاعات کلاب"
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[#3A3A3A] bg-[#2A2A2A] text-slate-400 transition hover:border-[#4d4d4d] hover:bg-[#333333] hover:text-slate-100"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}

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
                  {tabs.length > 0 ? (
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
                  ) : null}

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
                          hint="بدون سقف عضو"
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

                  {activeTab === 'join' ? (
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
                            const joined =
                              club.isMine || myClub?.id === club.id
                            const joining = joiningId === club.id
                            return (
                              <div
                                key={club.id}
                                className="flex flex-row-reverse items-center justify-between gap-3 rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] px-3 py-2"
                                data-testid={`club-hub-row-${club.id}`}
                              >
                                <div className="flex flex-row-reverse min-w-0 items-center gap-3">
                                  <span
                                    aria-hidden="true"
                                    className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-[4px] bg-[#3A3A3A]"
                                  >
                                    <EmblemArtwork
                                      emblem={club.emblem}
                                      className="h-[70%] w-[70%] object-contain"
                                    />
                                  </span>
                                  <div className="min-w-0 text-left">
                                    <div className="flex flex-wrap items-center justify-end gap-2">
                                      <span className="truncate text-sm font-semibold text-slate-100">
                                        {club.name}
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
                                  disabled={joiningId !== null || joined}
                                  data-testid={`club-hub-join-${club.id}`}
                                  className={`${joined ? secondaryButton : primaryButton} shrink-0 px-3 py-2 text-[11px]`}
                                >
                                  {joining ? (
                                    <Loader2
                                      className="h-4 w-4 animate-spin"
                                      aria-hidden="true"
                                    />
                                  ) : joined ? (
                                    <Shield
                                      className="h-4 w-4"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <UserPlus
                                      className="h-4 w-4"
                                      aria-hidden="true"
                                    />
                                  )}
                                  {joined ? 'عضو هستی' : 'عضویت'}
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

      {formOpen && host
        ? createPortal(
            <div
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4"
              role="presentation"
              onClick={() => {
                if (!formBusy) closeForm()
              }}
            >
              <form
                id={`club-hub-${formMode}-form`}
                onSubmit={submitForm}
                role="dialog"
                aria-modal="true"
                aria-labelledby={formTitleId}
                className="max-h-[calc(100dvh-2rem)] w-full max-w-3xl space-y-4 overflow-y-auto rounded-2xl border border-[#3A3A3A] bg-[#1E1E1E] p-5 text-slate-100 shadow-[0_24px_80px_rgba(0,0,0,0.65)]"
                data-testid={`club-hub-${formMode}-form`}
                onClick={(event) => event.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <h2
                      id={formTitleId}
                      className="flex items-center gap-1.5 text-base font-black text-white"
                    >
                      {formMode === 'edit' ? (
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Plus
                          className="h-4 w-4"
                          strokeWidth={3}
                          aria-hidden="true"
                        />
                      )}
                      {formMode === 'edit'
                        ? 'ویرایش اطلاعات کلاب'
                        : 'ساخت کلاب تازه'}
                    </h2>
                    <p className="text-xs leading-6 text-slate-400">
                      {formMode === 'edit'
                        ? 'نام، توضیح و نشان کلاب را تغییر بده.'
                        : 'با ساخت کلاب مدیر آن می‌شوی و بقیه می‌توانند از فهرست به تو بپیوندند.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeForm}
                    disabled={formBusy}
                    aria-label="بستن"
                    title="بستن"
                    className="shrink-0 rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] p-1.5 text-slate-300 transition hover:border-[#4d4d4d] hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {formError ? (
                  <p
                    role="alert"
                    className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
                  >
                    {formError}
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
                          setFormError(null)
                        }}
                        className="rounded-full border border-[#3A3A3A] bg-[#2A2A2A] px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-[#4d4d4d] hover:bg-[#333333]"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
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
                      data-testid={`club-hub-${formMode}-name`}
                      required
                    />
                    <span className="block text-[10px] font-normal text-slate-500">
                      {fa(name.length)} / {fa(CLUB_NAME_MAX)}
                    </span>
                  </label>
                  <div className="block space-y-2 text-xs text-slate-200">
                    نشان کلاب
                    <EmblemPicker
                      value={emblem}
                      onChange={setEmblem}
                      label="نشان کلاب"
                    />
                  </div>
                </div>

                <label className="block space-y-2 text-xs text-slate-200">
                  توضیح کوتاه
                  <textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    maxLength={CLUB_DESCRIPTION_MAX}
                    rows={2}
                    placeholder="کلاب ما برای بازی‌های دوستانه و جنگ‌های ماهانه است."
                    className={inputClass}
                    data-testid={`club-hub-${formMode}-description`}
                  />
                  <span className="block text-[10px] font-normal text-slate-500">
                    {fa(description.length)} / {fa(CLUB_DESCRIPTION_MAX)}
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      disabled={formBusy}
                      data-testid={`club-hub-${formMode}-submit`}
                      className={primaryButton}
                    >
                      {formBusy ? (
                        <Loader2
                          className="h-4 w-4 animate-spin"
                          aria-hidden="true"
                        />
                      ) : null}
                      {formMode === 'edit' ? 'ذخیره' : 'ثبت'}
                    </button>
                    <button
                      type="button"
                      onClick={closeForm}
                      disabled={formBusy}
                      data-testid={`club-hub-${formMode}-cancel`}
                      className={secondaryButton}
                    >
                      لغو
                    </button>
                  </div>
                  {formMode === 'edit' && myClub?.canManage ? (
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteError(null)
                        setDeleteConfirmOpen(true)
                      }}
                      disabled={formBusy}
                      data-testid="club-hub-delete-open"
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      حذف کلاب
                    </button>
                  ) : null}
                </div>
              </form>
            </div>,
            host,
          )
        : null}

      {deleteConfirmOpen && host
        ? createPortal(
            <div
              className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 p-4"
              role="presentation"
              onClick={() => {
                if (!formBusy) {
                  setDeleteConfirmOpen(false)
                  setDeleteError(null)
                }
              }}
            >
              <div
                role="alertdialog"
                aria-modal="true"
                aria-labelledby={deleteTitleId}
                aria-describedby={deleteDescriptionId}
                className="w-full max-w-sm rounded-2xl border border-[#3A3A3A] bg-[#1E1E1E] p-5 text-slate-100 shadow-[0_24px_80px_rgba(0,0,0,0.7)]"
                data-testid="club-hub-delete-confirm"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="flex items-start gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-500/15 text-rose-300">
                    <Trash2 className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 space-y-1">
                    <h2
                      id={deleteTitleId}
                      className="text-base font-black text-white"
                    >
                      حذف کلاب «{myClub?.name ?? ''}»
                    </h2>
                    <p
                      id={deleteDescriptionId}
                      className="text-xs leading-6 text-slate-400"
                    >
                      آیا از حذف کلاب مطمئنی؟ همهٔ اعضا از کلاب خارج می‌شوند و
                      این کار قابل بازگشت نیست.
                    </p>
                  </div>
                </div>

                {deleteError ? (
                  <p
                    role="alert"
                    className="mt-4 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
                  >
                    {deleteError}
                  </p>
                ) : null}

                <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteConfirmOpen(false)
                      setDeleteError(null)
                    }}
                    disabled={formBusy}
                    data-testid="club-hub-delete-cancel"
                    className={secondaryButton}
                  >
                    انصراف
                  </button>
                  <button
                    type="button"
                    onClick={confirmDeleteClub}
                    disabled={formBusy}
                    data-testid="club-hub-delete-confirm-submit"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {formBusy ? (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    حذف کلاب
                  </button>
                </div>
              </div>
            </div>,
            host,
          )
        : null}

      {helpOpen && host
        ? createPortal(
            <div
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4"
              role="presentation"
              onClick={() => setHelpOpen(false)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby={helpTitleId}
                data-testid="club-hub-help"
                className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#3A3A3A] bg-[#1E1E1E] p-5 text-slate-100 shadow-[0_24px_80px_rgba(0,0,0,0.65)]"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-3">
                  <h2
                    id={helpTitleId}
                    className="flex items-center gap-1.5 text-base font-black text-white"
                  >
                    <HelpCircle
                      className="h-4 w-4"
                      aria-hidden="true"
                    />
                    کلاب چطور کار می‌کند؟
                  </h2>
                  <button
                    type="button"
                    onClick={() => setHelpOpen(false)}
                    aria-label="بستن"
                    title="بستن"
                    className="shrink-0 rounded-lg border border-[#3A3A3A] bg-[#2A2A2A] p-1.5 text-slate-300 transition hover:border-[#4d4d4d] hover:bg-[#333333]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="mt-4 space-y-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-slate-100">
                      یک کلاب برای هر بازیکن
                    </h3>
                    <p className="text-xs leading-6 text-slate-300">
                      هر بازیکن فقط عضو یک کلاب است. اگر عضو کلابی هستی، برای
                      ساخت یا عضویت در کلاب دیگر اول باید از کلاب فعلی خارج
                      شوی.
                    </p>
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-slate-100">
                      بدون محدودیت جذب عضو
                    </h3>
                    <p className="text-xs leading-6 text-slate-300">
                      محدودیتی برای جذب عضو در کلاب وجود ندارد؛ کلاب
                      می‌تواند به‌صورت نامحدود عضو بگیرد.
                    </p>
                  </div>
                  <p className="rounded-xl border border-[#d9a441]/30 bg-[#d9a441]/10 px-3 py-2 text-xs leading-6 text-[#e5b757]">
                    نکته: کاربری که عضو یک کلاب است نمی‌تواند کلاب تازه بسازد؛
                    و مدیر کلاب نمی‌تواند عضو کلاب دیگری شود.
                  </p>
                </div>
              </div>
            </div>,
            host,
          )
        : null}
    </main>
  )
}
