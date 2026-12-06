'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  HelpCircle,
  Loader2,
  Plus,
  Search,
  Shield,
  ShieldQuestion,
} from 'lucide-react'

import { ClubPageShell } from '@/components/clubs/club-shell'
import {
  ClubGuideDialog,
  type ClubGuideRule,
} from '@/components/clubs/club-guide-dialog'
import { ClubEmblem, EmblemPicker } from '@/components/clubs/club-emblem'
import {
  ClubClientError,
  createClub,
  fetchClubs,
} from '@/lib/clubs/client'
import { CLUB_MEMBER_CAP, type ClubEmblem as EmblemId } from '@/lib/clubs/rules'
import type { ClubSummary, ClubsOverview } from '@/lib/clubs/types'

const glassPanel = 'club-panel rounded-[28px]'
const glassCard = 'club-card rounded-2xl border'
const primaryButton =
  'club-btn-primary inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-50'
const secondaryButton =
  'club-btn-secondary inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50'
const inputClass =
  'club-input w-full rounded-xl border px-3 py-2.5 text-sm outline-none transition'
const labelClass = 'club-label block space-y-1.5 text-xs font-bold'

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

export function ClubsPage() {
  const [overview, setOverview] = useState<ClubsOverview | null>(null)
  const [loading, setLoading] = useState(true)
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
        <div className={glassPanel}>
          <div className="relative px-4 py-6 lg:px-8 lg:py-8">
            <header className="text-center">
              <h1 className="club-title bg-clip-text text-3xl font-black leading-tight text-transparent lg:text-5xl">
                باشگاه‌ها
              </h1>
              <p className="club-soft mx-auto mt-3 max-w-2xl text-[11px] leading-6 lg:text-xs">
                یک باشگاه بساز یا به یکی بپیوند. با شرکت در رقابت‌ها امتیاز خودت و
                باشگاهت را بالا ببر.
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {viewer ? (
                  myClub ? (
                    <Link href={`/clubs/${myClub.id}`} className={secondaryButton}>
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
                  className="club-btn-secondary flex h-[42px] w-[42px] items-center justify-center rounded-xl border transition"
                >
                  <HelpCircle className="h-5 w-5" />
                </button>
              </div>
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

            {viewer && !myClub && !showCreate ? (
              <div className="club-subtle mt-4 flex flex-wrap items-center gap-4 rounded-2xl border border-dashed p-4">
                <span className="club-avatar flex h-10 w-10 shrink-0 items-center justify-center rounded-full border">
                  <Shield className="h-5 w-5" />
                </span>
                <p className="club-soft min-w-0 flex-1 text-xs leading-6">
                  تو هنوز عضو هیچ باشگاهی نیستی. یک باشگاه بساز یا از فهرست پایین به
                  یکی بپیوند.
                </p>
              </div>
            ) : null}

            <section className="mt-8">
              <SectionTitle>همهٔ باشگاه‌ها</SectionTitle>
              <div className="mb-4 flex flex-wrap items-center justify-end gap-3">
                <label className="relative block w-full max-w-xs">
                  <Search className="club-muted pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2" />
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="جستجوی نام یا تگ باشگاه"
                    className={`${inputClass} pr-9`}
                  />
                </label>
              </div>

              {loading ? (
                <div className={`${glassCard} flex items-center justify-center px-6 py-16 text-sm`}>
                  <Loader2 className="club-gold ml-2 h-5 w-5 animate-spin" />
                  <span className="club-soft">در حال خواندن باشگاه‌ها…</span>
                </div>
              ) : !overview || overview.clubs.length === 0 ? (
                <div className={`${glassCard} px-6 py-16 text-center`}>
                  <ShieldQuestion className="club-muted mx-auto h-10 w-10" />
                  <p className="club-ink mt-3 text-sm font-black">
                    باشگاهی پیدا نشد
                  </p>
                  <p className="club-soft mt-1 text-xs">
                    {search ? 'عبارت دیگری را جستجو کن.' : 'اولین باشگاه را تو بساز.'}
                  </p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {overview.clubs.map((club) => (
                    <ClubCard key={club.id} club={club} />
                  ))}
                </div>
              )}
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
    </ClubPageShell>
  )
}

function ClubCard({ club }: { club: ClubSummary }) {
  return (
    <Link
      href={`/clubs/${club.id}`}
      className={`${glassCard} group relative flex flex-col overflow-hidden p-4 transition duration-200 hover:-translate-y-0.5 hover:border-[#e2b34a]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5b757]/70 ${
        club.isMine ? 'border-[#c9a24a]/60' : ''
      }`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.08),transparent_55%)]"
      />
      <div className="relative flex items-start gap-3">
        <ClubEmblem emblem={club.emblem} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="club-ink truncate text-base font-black">{club.name}</h3>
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
          <p className="club-soft mt-1 line-clamp-2 min-h-[2.5rem] text-xs leading-5">
            {club.description || 'توضیحی برای این باشگاه نوشته نشده است.'}
          </p>
        </div>
      </div>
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

  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault()
      if (busy) return
      setBusy(true)
      setError(null)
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

      <div className="grid gap-3 md:grid-cols-3">
        <label className={labelClass}>
          نام باشگاه
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={40}
            placeholder="مثلاً: عقاب‌های تهران"
            className={inputClass}
            required
          />
        </label>
        <label className={labelClass}>
          تگ
          <input
            value={tag}
            onChange={(event) =>
              setTag(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
            }
            maxLength={6}
            placeholder="مثلاً: EAGLE"
            className={`${inputClass} tracking-[0.2em]`}
            dir="ltr"
            required
          />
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
          maxLength={240}
          rows={2}
          placeholder="باشگاه ما برای بازی‌های دوستانه و جنگ‌های ماهانه است."
          className={inputClass}
        />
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

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-center gap-3">
      <span className="h-px flex-1 bg-gradient-to-l from-transparent via-[#c9a24a]/30 to-[#c9a24a]/70" />
      <h2 className="club-gold shrink-0 text-sm font-black tracking-wide lg:text-base">
        {children}
      </h2>
      <span className="h-px flex-1 bg-gradient-to-r from-transparent via-[#c9a24a]/30 to-[#c9a24a]/70" />
    </div>
  )
}
