'use client'

import Link from 'next/link'
import Image from 'next/image'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  HelpCircle,
  Loader2,
  Plus,
  Search,
  ShieldQuestion,
  X,
} from 'lucide-react'

import { ClubPageShell } from '@/components/clubs/club-shell'
import { ClubLayersEditor } from '@/components/clubs/club-layers-editor'
import {
  ClubGuideDialog,
  type ClubGuideRule,
} from '@/components/clubs/club-guide-dialog'
import { ClubFlag, EmblemPicker } from '@/components/clubs/club-emblem'
import {
  ClubClientError,
  createClub,
  fetchClubs,
} from '@/lib/clubs/client'
import {
  CLUB_DESCRIPTION_MAX,
  CLUB_NAME_MAX,
  CLUB_TAG_MAX,
  type ClubEmblem as EmblemId,
} from '@/lib/clubs/rules'
import type { ClubSummary, ClubsOverview } from '@/lib/clubs/types'

const glassPanel = 'club-panel rounded-[28px]'
const glassCard = 'club-card rounded-2xl border'
const primaryButton =
  'club-btn-primary inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-50'
const dialogActionButton =
  'inline-flex min-w-[96px] items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-50'
const inputClass =
  'club-input w-full rounded-xl border px-3 py-2.5 text-sm outline-none transition'
const labelClass = 'club-label block space-y-2 text-xs font-bold'

const CLUB_GUIDE_RULES: ClubGuideRule[] = [
  {
    title: 'یک باشگاه برای هر بازیکن',
    body: 'هر بازیکن فقط عضو یک باشگاه است و باشگاه محدودیتی برای جذب عضو ندارد. برای عضویت در باشگاه دیگر باید از باشگاه فعلی خارج شوی.',
  },
  {
    title: 'ساخت و عضویت',
    body: 'با ساخت باشگاه مدیر آن می‌شوی و بقیه از همین فهرست به تو می‌پیوندند. اگر عضو باشگاهی هستی، برای ساخت باشگاه تازه اول از آن خارج شو.',
  },
  {
    title: 'جنگ ماهانه',
    body: 'اگر مدیر جنگ را فعال کند، باشگاه در گروه‌بندی ماهانه شرکت می‌کند و اعضا در چالش‌های بولت و بلیتز به مصاف باشگاه‌های هم‌سطح می‌روند.',
  },
  {
    title: 'امتیاز و اعتبار',
    body: 'نتیجهٔ بازی‌های جنگ، امتیاز و رتبهٔ باشگاه را جابه‌جا می‌کند؛ هرچه امتیاز بالاتر، جایگاه بهتر و اعتبار بیشتر برای همهٔ اعضا.',
  },
]

export function ClubsPage({
  initialOverview = null,
}: {
  initialOverview?: ClubsOverview | null
}) {
  const [overview, setOverview] = useState<ClubsOverview | null>(initialOverview)
  const [loading, setLoading] = useState(!initialOverview)
  const [search, setSearch] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [showGuide, setShowGuide] = useState(false)
  const debounceRef = useRef<number | null>(null)

  const load = useCallback(async (term = '') => {
    setError(null)
    try {
      setOverview(await fetchClubs(term))
    } catch (loadError: unknown) {
      setError(
        loadError instanceof ClubClientError
          ? loadError.message
          : 'فهرست باشگاه‌ها خوانده نشد.',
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

  return (
    <ClubPageShell
      sidebarVariant="glass"
      wallpaper
      theme="royale"
      mobileBarVariant="clubs"
    >
      <div className="mx-auto max-w-6xl">
        <div className={glassPanel} data-club-layer-root="clubs">
          <div className="relative px-4 py-6 lg:px-8 lg:py-8">
            <header className="text-center" data-club-layer="clubs-header" data-club-layer-label="سربرگ صفحه">
              <div
                data-club-layer="clubs-actions"
                data-club-layer-label="دکمه‌های بالای صفحه"
                className="club-rule mb-4 flex flex-wrap items-center justify-between gap-2 border-b pb-3"
              >
                {viewer ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {myClub ? (
                      <Link
                        href={`/clubs/${myClub.id}`}
                        className="club-btn-primary inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-black transition disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        باشگاه من
                      </Link>
                    ) : null}
                    {!myClub ? (
                      <button
                        type="button"
                        onClick={() => setShowCreate((open) => !open)}
                        className={primaryButton}
                      >
                        <Plus className="h-4 w-4" strokeWidth={4} />
                        ساخت باشگاه
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <Link href="/login" className={primaryButton}>
                    ورود برای عضویت
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => setShowGuide(true)}
                  aria-label="راهنمای باشگاه‌ها"
                  title="راهنمای باشگاه‌ها"
                  className="club-btn-primary flex h-7 w-7 items-center justify-center rounded-xl transition"
                >
                  <HelpCircle className="h-5 w-5" />
                </button>
              </div>
              <h1
                data-club-layer="clubs-title"
                data-club-layer-label="عنوان باشگاه‌ها"
                className="club-title bg-clip-text text-3xl font-black leading-tight text-transparent lg:text-5xl"
              >
                باشگاه‌ها
              </h1>

            </header>

            {error ? (
              <div className="club-error mt-5 rounded-xl border px-4 py-3 text-sm">
                {error}
              </div>
            ) : null}

            {viewer && !myClub && showCreate ? (
              <CreateClubForm
                onCancel={() => setShowCreate(false)}
                onCreated={(clubId) => {
                  window.location.href = `/clubs/${clubId}`
                }}
              />
            ) : null}

            <section className="mt-8">
              <p
                data-club-layer="clubs-intro"
                data-club-layer-label="متن معرفی"
                className="club-soft mx-auto mb-4 max-w-2xl text-center text-[11px] font-bold leading-6 lg:text-xs !text-white"
              >
                یک باشگاه بساز یا به یکی بپیوند. با شرکت در رقابت‌ها امتیاز خودت و
                باشگاهت را بالا ببر.
              </p>
              <div className="relative">
                <div
                  data-club-layer="clubs-search"
                  data-club-layer-label="ردیف جستجو"
                  className="mb-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <label className="relative block w-full max-w-sm">
                    <Search className="club-muted pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2" />
                    <input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="جستجوی نام باشگاه"
                      dir="rtl"
                      className={`${inputClass} pr-9`}
                    />
                  </label>
                </div>
              <div
                data-club-layer="clubs-list"
                data-club-layer-label="کارت فهرست باشگاه‌ها"
                className={`${glassCard} origin-center scale-[1.047] overflow-hidden sm:scale-100`}
              >
                {overview ? (
                  <div className="club-rule flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span
                        className="club-chip inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold"
                        style={{ background: 'transparent' }}
                      >
                        {overview.clubs.length.toLocaleString('fa-IR')} باشگاه
                      </span>
                    </div>
                  </div>
                ) : null}
                {loading ? (
                  <div className="flex items-center justify-center px-6 py-16 text-sm">
                    <Loader2 className="club-gold ml-2 h-5 w-5 animate-spin" />
                    <span className="club-soft">در حال خواندن باشگاه‌ها…</span>
                  </div>
                ) : !overview || overview.clubs.length === 0 ? (
                  <div className="px-6 py-16 text-center">
                    <ShieldQuestion className="club-muted mx-auto h-10 w-10" />
                    <p className="club-ink mt-3 text-sm font-black">
                      باشگاهی پیدا نشد
                    </p>
                    <p className="club-soft mt-1 text-xs">
                      {search ? 'عبارت دیگری را جستجو کن.' : 'اولین باشگاه را تو بساز.'}
                    </p>
                  </div>
                ) : (
                  <div className="club-divide divide-y">
                    {overview.clubs.map((club) => (
                      <ClubCard key={club.id} club={club} />
                    ))}
                  </div>
                )}
              </div>
              </div>
            </section>
          </div>
        </div>
      </div>
      {showGuide ? (
        <ClubGuideDialog
          title="باشگاه چطور کار می‌کند؟"
          rules={CLUB_GUIDE_RULES}
          onClose={() => setShowGuide(false)}
        />
      ) : null}
      <ClubLayersEditor />
    </ClubPageShell>
  )
}

function ClubCard({ club }: { club: ClubSummary }) {
  return (
    <Link
      href={`/clubs/${club.id}`}
      className={`club-row group relative flex origin-top-left -translate-x-[6px] -translate-y-px scale-[1.039] items-center gap-3 px-4 py-3.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5b757]/70 sm:origin-center sm:translate-x-0 sm:translate-y-0 sm:scale-100 ${
        club.isMine ? 'club-row-self' : ''
      }`}
    >
      <span className="inline-flex shrink-0 items-center gap-3">
        <span
          title="امتیاز باشگاه"
          className="inline-flex h-7 min-w-[28px] shrink-0 translate-x-[6px] translate-y-[4.5px] items-center justify-center rounded-lg border border-white/10 px-1.5 text-xs font-black text-[color:var(--club-chip-text)] shadow-[inset_0_2px_4px_rgba(0,0,0,0.5),inset_0_-1px_1px_rgba(255,255,255,0.12)] sm:h-8 sm:min-w-[32px] sm:translate-x-0 sm:translate-y-0 sm:text-sm"
          dir="ltr"
        >
          {club.rating.toLocaleString('fa-IR')}
        </span>
        <Image
          src="/images/clubs/emtiaz-jang.png"
          alt=""
          aria-hidden="true"
          width={1024}
          height={1024}
          draggable={false}
          className="h-9 w-9 shrink-0 translate-x-[27px] select-none object-contain drop-shadow-[0_2px_4px_rgba(0,0,0,0.35)] sm:h-10 sm:w-10 sm:translate-x-[22px]"
        />
        <span
          title="امتیاز جنگ"
          className="inline-flex h-7 min-w-[28px] shrink-0 translate-x-[6px] translate-y-[4.5px] items-center justify-center rounded-lg border border-white/10 px-1.5 text-xs font-black text-[color:var(--club-chip-text)] shadow-[inset_0_2px_4px_rgba(0,0,0,0.5),inset_0_-1px_1px_rgba(255,255,255,0.12)] sm:h-8 sm:min-w-[32px] sm:translate-x-0 sm:translate-y-0 sm:text-sm"
          dir="ltr"
        >
          {club.warPoints.toLocaleString('fa-IR')}
        </span>
        <Image
          src="/images/clubs/emtiaz-banafsh.png"
          alt=""
          aria-hidden="true"
          width={1024}
          height={1024}
          draggable={false}
          className="h-9 w-9 shrink-0 translate-x-[27px] select-none object-contain drop-shadow-[0_2px_4px_rgba(0,0,0,0.35)] sm:h-10 sm:w-10 sm:translate-x-[22px]"
        />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
          <h3 className="club-ink -translate-x-[14px] truncate text-left text-sm font-black sm:translate-x-0">{club.name}</h3>
        </div>
        <span
          className="mt-0.5 block -translate-x-[12px] text-left text-[10px] font-bold tracking-[0.18em] text-[color:var(--club-chip-text)] sm:translate-x-0"
          dir="ltr"
        >
          {club.tag}
        </span>
        {club.description ? (
          <p className="club-soft mt-1 line-clamp-1 text-xs leading-5">
            {club.description}
          </p>
        ) : null}
      </div>
      <ClubFlag emblem={club.emblem} className="-translate-x-[10px] sm:translate-x-0" />
    </Link>
  )
}

function CreateClubForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void
  onCreated: (clubId: string) => void
}) {
  const [name, setName] = useState('')
  const [tag, setTag] = useState('')
  const [description, setDescription] = useState('')
  const [emblem, setEmblem] = useState<EmblemId>('bolt')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])
  const titleId = useId()
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [classicFallback, setClassicFallback] = useState(false)

  useEffect(() => {
    const themed = document.querySelector<HTMLElement>('[data-club-theme]')
    setClassicFallback(!themed)
    setHost(themed ?? document.body)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onCancel])

  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault()
      if (busy) return
      setBusy(true)
      setError(null)
      setSuggestions([])
      try {
        const club = await createClub({
          name: name.trim(),
          tag: tag.trim().toUpperCase(),
          description: description.trim(),
          emblem,
        })
        onCreated(club.id)
      } catch (createError: unknown) {
        setError(
          createError instanceof ClubClientError
            ? createError.message
            : 'ساخت باشگاه ممکن نشد.',
        )
        if (createError instanceof ClubClientError) {
          setSuggestions(createError.suggestions)
        }
        setBusy(false)
      }
    },
    [busy, name, tag, description, emblem, onCreated],
  )

  if (!host) return null

  return createPortal(
    <div
      className="club-dialog-layer"
      role="presentation"
      data-club-theme={classicFallback ? 'classic' : undefined}
      onClick={() => {
        if (!busy) onCancel()
      }}
    >
    <form
      onSubmit={submit}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="club-dialog max-h-[calc(100dvh-2rem)] overflow-y-auto"
      style={{ width: 'min(560px, 100%)' }}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="club-rule mb-4 flex items-center justify-between gap-3 border-b pb-3">
        <h2
          id={titleId}
          className="club-gold flex items-center gap-1.5 text-base font-black"
        >
          <Plus className="h-5 w-5" strokeWidth={4} />
          ساخت باشگاه تازه
        </h2>
        <button
          type="button"
          onClick={onCancel}
          aria-label="بستن"
          title="بستن"
          className="club-btn-ghost rounded-lg border p-1.5 transition"
        >
          <X className="h-4 w-4" strokeWidth={3} />
        </button>
      </div>

      {error ? (
        <p className="club-error mb-3 rounded-lg border px-3 py-2 text-xs">
          {error}
        </p>
      ) : null}

      {suggestions.length > 0 ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="club-muted text-[10px]">نام‌های آزاد:</span>
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => {
                setName(suggestion)
                setSuggestions([])
                setError(null)
              }}
              className="club-chip rounded-full border px-2.5 py-1 text-[11px] font-bold transition hover:brightness-110"
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-3">
        <label className={labelClass}>
          نام باشگاه
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              setSuggestions([])
            }}
            maxLength={CLUB_NAME_MAX}
            placeholder="مثلاً: عقاب"
            className={inputClass}
            required
          />
        <span className="club-muted block text-[10px] font-normal">
          {name.length.toLocaleString('fa-IR')} /{' '}
          {CLUB_NAME_MAX.toLocaleString('fa-IR')}
        </span>
        </label>
        <label className={labelClass}>
          تگ
          <input
            value={tag}
            onChange={(event) =>
              setTag(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
            }
            maxLength={CLUB_TAG_MAX}
            placeholder="مثلاً: EAGLE"
            className={`${inputClass} tracking-[0.2em]`}
            dir="ltr"
            required
          />
        <span className="club-muted block text-[10px] font-normal">
          {tag.length.toLocaleString('fa-IR')} /{' '}
          {CLUB_TAG_MAX.toLocaleString('fa-IR')}
        </span>
        </label>
        <div className={labelClass}>
          نشان باشگاه
          <EmblemPicker value={emblem} onChange={setEmblem} />
        </div>
      </div>

      <label className={`${labelClass} mt-3`}>
        توضیح کوتاه
        <textarea
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          maxLength={CLUB_DESCRIPTION_MAX}
          rows={2}
          placeholder="باشگاه ما برای بازی‌های دوستانه و جنگ‌های ماهانه است."
          className={inputClass}
        />
        <span className="club-muted block text-[10px] font-normal">
          {description.length.toLocaleString('fa-IR')} /{' '}
          {CLUB_DESCRIPTION_MAX.toLocaleString('fa-IR')}
        </span>
      </label>

      <div className="mt-4 flex items-center justify-center gap-2">
        <button
          type="submit"
          disabled={busy}
          className={`club-btn-primary ${dialogActionButton}`}
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Plus className="h-4 w-4" strokeWidth={4} />
          )}
          ثبت
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="club-btn-ghost inline-flex min-w-[96px] items-center justify-center gap-1.5 rounded-lg border px-4 py-2 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-50"
        >
          لغو
        </button>
      </div>
    </form>
    </div>,
    host,
  )
}

