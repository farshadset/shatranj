'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  HelpCircle,
  Loader2,
  Plus,
  Search,
  ShieldQuestion,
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
  CLUB_MEMBER_CAP,
  CLUB_NAME_MAX,
  CLUB_TAG_MAX,
  type ClubEmblem as EmblemId,
} from '@/lib/clubs/rules'
import type { ClubSummary, ClubsOverview } from '@/lib/clubs/types'

const glassPanel = 'club-panel rounded-[28px]'
const glassCard = 'club-card rounded-2xl border'
const primaryButton =
  'club-btn-primary inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-50'
const secondaryButton =
  'club-btn-secondary inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50'
const inputClass =
  'club-input w-full rounded-xl border px-3 py-2.5 text-sm outline-none transition'
const labelClass = 'club-label block space-y-2 text-xs font-bold'

const CLUB_GUIDE_RULES: ClubGuideRule[] = [
  {
    title: 'یک باشگاه، یک تیم',
    body: `هر بازیکن فقط عضو یک باشگاه است و هر باشگاه تا ${CLUB_MEMBER_CAP.toLocaleString('fa-IR')} عضو می‌پذیرد؛ پس هر عضو، بخشی از یک تیم واحد است.`,
  },
  {
    title: 'ساخت و عضویت',
    body: 'با ساخت باشگاه مدیر آن می‌شوی و بقیه از همین فهرست به تو می‌پیوندند؛ نام، توضیح و نشان باشگاه را هم خودت انتخاب می‌کنی.',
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
    <ClubPageShell sidebarVariant="glass" wallpaper theme="royale">
      <div className="mx-auto max-w-5xl">
        <div className={glassPanel} data-club-layer-root="clubs">
          <div className="relative px-4 py-6 lg:px-8 lg:py-8">
            <header className="text-center" data-club-layer="clubs-header" data-club-layer-label="سربرگ صفحه">
              <div
                data-club-layer="clubs-actions"
                data-club-layer-label="دکمه‌های بالای صفحه"
                className="club-rule mb-4 flex flex-wrap items-center justify-between gap-2 border-b pb-3"
              >
                {viewer ? (
                  myClub ? (
                    <Link
                      href={`/clubs/${myClub.id}`}
                      className="club-btn-primary inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-black transition disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      باشگاه من
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowCreate((open) => !open)}
                      className={primaryButton}
                    >
                      <Plus className="h-4 w-4" />
                      ساخت باشگاه
                    </button>
                  )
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
              <div
                data-club-layer="clubs-list"
                data-club-layer-label="کارت فهرست باشگاه‌ها"
                className={`${glassCard} overflow-hidden`}
              >
                <div
                  data-club-layer="clubs-search"
                  data-club-layer-label="ردیف جستجو"
                  className="club-rule flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
                >
                  <label className="relative block w-full max-w-xs">
                    <Search className="club-muted pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2" />
                    <input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="جستجوی نام باشگاه"
                      dir="rtl"
                      className={`${inputClass} pr-9`}
                    />
                  </label>
                  {overview ? (
                    <span
                      className="club-chip inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold"
                      style={{ background: 'transparent' }}
                    >
                      {overview.clubs.length.toLocaleString('fa-IR')} باشگاه
                    </span>
                  ) : null}
                </div>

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
      className={`club-row group relative flex items-center gap-3 px-4 py-3.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5b757]/70 ${
        club.isMine ? 'club-row-self' : ''
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="club-ink truncate text-sm font-black">{club.name}</h3>
          <span
            className="text-[10px] font-bold tracking-[0.18em] text-[color:var(--club-chip-text)]"
            dir="ltr"
          >
            {club.tag}
          </span>
          {club.isMine ? (
            <span className="club-badge club-badge-leader rounded-md border px-2 py-0.5 text-[10px] font-bold">
              باشگاه من
            </span>
          ) : null}
        </div>
        <p className="club-soft mt-1 line-clamp-1 text-xs leading-5">
          {club.description || 'توضیحی برای این باشگاه نوشته نشده است.'}
        </p>
      </div>
      <ClubFlag emblem={club.emblem} />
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

  return (
    <form
      onSubmit={submit}
      className={`${glassCard} mt-5 p-4 lg:p-5`}
    >
      <div className="club-rule mb-4 flex items-center justify-between gap-3 border-b pb-3">
        <h2 className="club-gold flex items-center gap-1.5 text-base font-black">
          <Plus className="h-5 w-5" />
          ساخت باشگاه تازه
        </h2>
        <button type="button" onClick={onCancel} className={secondaryButton}>
          بستن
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

      <div className="grid gap-3 md:grid-cols-3">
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

      <div className="mt-4 flex items-center justify-end">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Plus className="h-4 w-4" />
          )}
          ساخت باشگاه
        </button>
      </div>
    </form>
  )
}

