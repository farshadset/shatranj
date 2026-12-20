'use client'

import { useCallback, useState } from 'react'
import {
  CalendarClock,
  Crown,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Undo2,
  Users,
  X,
} from 'lucide-react'

import type { AdminArena, AdminArenaData } from '@/lib/arena/admin'
import { arenaCategoryForTimeControl } from '@/lib/arena/category'
import { formatArenaSchedule, isSameTehranDay } from '@/lib/arena/schedule'
import type { ArenaCategory, ArenaStatus } from '@/lib/arena/types'
import {
  tehranDateTimeFromIso,
  tehranDateTimeToIso,
} from '@/lib/admin/persian-date'
import { toPersianDigits } from '@/lib/news/format'
import { PersianDateTimePicker } from '@/components/admin/persian-date-time-picker'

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

const STATUS_LABEL: Record<ArenaStatus, string> = {
  draft: 'پیش‌نویس',
  upcoming: 'شروع نشده',
  active: 'در حال برگزاری',
  finished: 'پایان‌یافته',
  cancelled: 'لغو شده',
}

const STATUS_STYLE: Record<ArenaStatus, string> = {
  draft: 'border-slate-600 bg-slate-700/30 text-slate-300',
  upcoming: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  active: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  finished: 'border-slate-600 bg-slate-700/20 text-slate-300',
  cancelled: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
}

type AdminArenaListTab = 'active' | 'upcoming' | 'finished'

const ADMIN_ARENA_LIST_TABS: Array<{ id: AdminArenaListTab; label: string }> = [
  { id: 'active', label: 'در جریان' },
  { id: 'upcoming', label: 'در صف' },
  { id: 'finished', label: 'تمام شده' },
]

function listTabForStatus(status: ArenaStatus): AdminArenaListTab {
  if (status === 'active') return 'active'
  if (status === 'finished' || status === 'cancelled') return 'finished'
  return 'upcoming'
}

function arenaInListTab(arena: AdminArena, tab: AdminArenaListTab): boolean {
  return listTabForStatus(arena.status) === tab
}

const inputClass =
  'w-full rounded-xl border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-cyan-500/70 disabled:opacity-50'

const primaryButton =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-black text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50'
const secondaryButton =
  'inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-bold text-slate-200 transition hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-50'
const dangerButton =
  'inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50'

function fa(value: string | number): string {
  return toPersianDigits(String(value))
}

function categoryFromTimes(
  minutes: string,
  incrementSeconds: string,
): ArenaCategory | null {
  if (minutes.trim() === '' || incrementSeconds.trim() === '') return null
  const minutesValue = Number(minutes)
  const incrementValue = Number(incrementSeconds)
  if (!Number.isFinite(minutesValue) || minutesValue <= 0) return null
  if (!Number.isFinite(incrementValue) || incrementValue < 0) return null
  return arenaCategoryForTimeControl(
    Math.round(minutesValue * 60_000),
    Math.round(incrementValue * 1000),
  )
}

function formatTehran(iso: string | null): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('fa-IR', {
    timeZone: 'Asia/Tehran',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso))
}

function defaultSchedule(): { startsAt: string; endsAt: string } {
  const nextHour = tehranDateTimeFromIso(
    new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  )
  const startsAt = tehranDateTimeToIso({
    jy: nextHour.jy,
    jm: nextHour.jm,
    jd: nextHour.jd,
    hour: nextHour.hour,
    minute: 0,
  })
  const startParts = tehranDateTimeFromIso(startsAt)
  if (startParts.hour >= 23) {
    return {
      startsAt,
      endsAt: tehranDateTimeToIso({
        jy: startParts.jy,
        jm: startParts.jm,
        jd: startParts.jd,
        hour: 23,
        minute: 59,
      }),
    }
  }
  return {
    startsAt,
    endsAt: new Date(Date.parse(startsAt) + 60 * 60 * 1000).toISOString(),
  }
}

function withTehranDate(dateIso: string, timeIso: string): string {
  const date = tehranDateTimeFromIso(dateIso)
  const time = tehranDateTimeFromIso(timeIso)
  return tehranDateTimeToIso({
    jy: date.jy,
    jm: date.jm,
    jd: date.jd,
    hour: time.hour,
    minute: time.minute,
  })
}

function withTehranTime(iso: string, hour: number, minute: number): string {
  const date = tehranDateTimeFromIso(iso)
  return tehranDateTimeToIso({
    jy: date.jy,
    jm: date.jm,
    jd: date.jd,
    hour,
    minute,
  })
}

function faTwoDigits(value: number): string {
  return toPersianDigits(String(value).padStart(2, '0'))
}

function PersianTimeSelects({
  value,
  onChange,
  testId,
}: {
  value: string
  onChange: (iso: string) => void
  testId: string
}) {
  const { hour, minute } = tehranDateTimeFromIso(value)
  return (
    <div className="flex items-center gap-1.5">
      <select
        aria-label="ساعت"
        value={hour}
        onChange={(event) => onChange(withTehranTime(value, Number(event.target.value), minute))}
        className={`${inputClass} w-auto`}
        data-testid={`${testId}-hour`}
      >
        {Array.from({ length: 24 }, (_, option) => (
          <option key={option} value={option}>
            {faTwoDigits(option)}
          </option>
        ))}
      </select>
      <span className="text-slate-500">:</span>
      <select
        aria-label="دقیقه"
        value={minute}
        onChange={(event) => onChange(withTehranTime(value, hour, Number(event.target.value)))}
        className={`${inputClass} w-auto`}
        data-testid={`${testId}-minute`}
      >
        {Array.from({ length: 60 }, (_, option) => (
          <option key={option} value={option}>
            {faTwoDigits(option)}
          </option>
        ))}
      </select>
    </div>
  )
}

interface FormState {
  title: string
  category: ArenaCategory
  minutes: string
  incrementSeconds: string
  minRating: string
  maxRating: string
  startsAt: string
  endsAt: string
}

function emptyForm(): FormState {
  const schedule = defaultSchedule()
  return {
    title: '',
    category: 'blitz',
    minutes: '3',
    incrementSeconds: '2',
    minRating: '500',
    maxRating: '',
    startsAt: schedule.startsAt,
    endsAt: schedule.endsAt,
  }
}

function formFromArena(arena: AdminArena): FormState {
  const startsAt = arena.startsAt
  const endsAt = isSameTehranDay(arena.startsAt, arena.endsAt)
    ? withTehranDate(arena.startsAt, arena.endsAt)
    : arena.endsAt
  const minutes = String(arena.timeControlMs / 60_000)
  const incrementSeconds = String(arena.incrementMs / 1000)
  return {
    title: arena.title,
    category: categoryFromTimes(minutes, incrementSeconds) ?? arena.category,
    minutes,
    incrementSeconds,
    minRating: String(arena.minRating),
    maxRating: arena.maxRating === null ? '' : String(arena.maxRating),
    startsAt,
    endsAt,
  }
}

function rawTimeControlLabel(arena: AdminArena): string {
  const minutes = arena.timeControlMs / 60_000
  const base = Number.isInteger(minutes)
    ? String(minutes)
    : String(Number(minutes.toFixed(2)))
  return `${base}|${arena.incrementMs / 1000}`
}

export function AdminArenaManager({ initialData }: { initialData: AdminArenaData }) {
  const [data, setData] = useState(initialData)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [listTab, setListTab] = useState<AdminArenaListTab>(() => {
    if (initialData.arenas.some((arena) => arenaInListTab(arena, 'active'))) {
      return 'active'
    }
    if (initialData.arenas.some((arena) => arenaInListTab(arena, 'upcoming'))) {
      return 'upcoming'
    }
    if (initialData.arenas.some((arena) => arenaInListTab(arena, 'finished'))) {
      return 'finished'
    }
    return 'active'
  })

  const loadData = useCallback(async () => {
    const response = await fetch('/api/admin/arena', { cache: 'no-store' })
    const payload = (await response.json().catch(() => null)) as
      | (AdminArenaData & { error?: { message?: string } })
      | null
    if (!response.ok || !payload) {
      throw new Error(payload?.error?.message ?? 'داده‌های آرنا خوانده نشد.')
    }
    setData(payload)
  }, [])

  const refresh = useCallback(async () => {
    if (busy) return
    setBusy('refresh')
    setError(null)
    try {
      await loadData()
    } catch (refreshError: unknown) {
      setError(
        refreshError instanceof Error
          ? refreshError.message
          : 'داده‌های آرنا خوانده نشد.',
      )
    } finally {
      setBusy(null)
    }
  }, [busy, loadData])

  const submit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault()
      if (busy) return
      setBusy('save')
      setError(null)
      setNotice(null)
      try {
        if (!isSameTehranDay(form.startsAt, form.endsAt)) {
          throw new Error('آرنا باید فقط در یک روز برگزار شود.')
        }
        if (Date.parse(form.endsAt) <= Date.parse(form.startsAt)) {
          throw new Error('زمان پایان باید بعد از زمان شروع باشد.')
        }
        const payload = {
          title: form.title.trim(),
          category: form.category,
          timeControlMs: Math.round(Number(form.minutes) * 60_000),
          incrementMs: Math.round(Number(form.incrementSeconds) * 1000),
          minRating: Number(form.minRating),
          maxRating: form.maxRating.trim() === '' ? null : Number(form.maxRating),
          startsAt: form.startsAt,
          endsAt: form.endsAt,
          ...(editingId ? {} : { isPublished: true }),
        }
        const response = await fetch(
          editingId ? `/api/admin/arena/${editingId}` : '/api/admin/arena',
          {
            method: editingId ? 'PATCH' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
        )
        const result = (await response.json().catch(() => null)) as
          | { arena?: { status?: ArenaStatus }; error?: { message?: string } }
          | null
        if (!response.ok) {
          throw new Error(result?.error?.message ?? 'ذخیرهٔ آرنا انجام نشد.')
        }
        await loadData()
        if (!editingId && result?.arena?.status) {
          setListTab(listTabForStatus(result.arena.status))
        }
        setNotice(editingId ? 'آرنا ویرایش شد.' : 'آرنای تازه ساخته شد.')
        setEditingId(null)
        setForm(emptyForm())
      } catch (saveError: unknown) {
        setError(
          saveError instanceof Error ? saveError.message : 'ذخیرهٔ آرنا انجام نشد.',
        )
      } finally {
        setBusy(null)
      }
    },
    [busy, editingId, form, loadData],
  )

  const startEdit = useCallback((arena: AdminArena) => {
    setEditingId(arena.id)
    setForm(formFromArena(arena))
    setError(null)
    setNotice(null)
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }, [])

  const cancelEdit = useCallback(() => {
    setEditingId(null)
    setForm(emptyForm())
    setError(null)
  }, [])

  const changePublished = useCallback(
    async (arena: AdminArena) => {
      if (busy) return
      setBusy(`publish:${arena.id}`)
      setError(null)
      setNotice(null)
      try {
        const response = await fetch(`/api/admin/arena/${arena.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: arena.isPublished ? 'unpublish' : 'publish',
          }),
        })
        const result = (await response.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null
        if (!response.ok) {
          throw new Error(result?.error?.message ?? 'تغییر وضعیت انتشار انجام نشد.')
        }
        await loadData()
        setNotice(
          arena.isPublished
            ? `آرنای «${arena.title}» از دید بازیکنان برداشته شد.`
            : `آرنای «${arena.title}» منتشر شد.`,
        )
      } catch (publishError: unknown) {
        setError(
          publishError instanceof Error
            ? publishError.message
            : 'تغییر وضعیت انتشار انجام نشد.',
        )
      } finally {
        setBusy(null)
      }
    },
    [busy, loadData],
  )

  const cancelArena = useCallback(
    async (arena: AdminArena) => {
      if (busy) return
      const confirmed =
        typeof window !== 'undefined' &&
        window.confirm(
          `آرنای «${arena.title}» لغو شود؟ بازی‌های فعال آن بدون نتیجه بسته می‌شوند و این کار برگشت‌پذیر نیست.`,
        )
      if (!confirmed) return
      setBusy(`cancel:${arena.id}`)
      setError(null)
      setNotice(null)
      try {
        const response = await fetch(`/api/admin/arena/${arena.id}`, {
          method: 'DELETE',
        })
        const result = (await response.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null
        if (!response.ok) {
          throw new Error(result?.error?.message ?? 'لغو آرنا انجام نشد.')
        }
        await loadData()
        if (editingId === arena.id) cancelEdit()
        setNotice(`آرنای «${arena.title}» لغو شد.`)
      } catch (cancelError: unknown) {
        setError(
          cancelError instanceof Error ? cancelError.message : 'لغو آرنا انجام نشد.',
        )
      } finally {
        setBusy(null)
      }
    },
    [busy, cancelEdit, editingId, loadData],
  )

  const deleteHistory = useCallback(
    async (arena: AdminArena) => {
      if (busy) return
      const confirmed =
        typeof window !== 'undefined' &&
        window.confirm(
          `تاریخچهٔ آرنای «${arena.title}» حذف شود؟ این کار برگشت‌پذیر نیست.`,
        )
      if (!confirmed) return
      setBusy(`delete:${arena.id}`)
      setError(null)
      setNotice(null)
      try {
        const response = await fetch(
          `/api/admin/arena/${arena.id}?action=delete-history`,
          { method: 'DELETE' },
        )
        const result = (await response.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null
        if (!response.ok) {
          throw new Error(result?.error?.message ?? 'حذف تاریخچهٔ آرنا انجام نشد.')
        }
        await loadData()
        if (editingId === arena.id) cancelEdit()
        setNotice(`تاریخچهٔ آرنای «${arena.title}» حذف شد.`)
      } catch (deleteError: unknown) {
        setError(
          deleteError instanceof Error
            ? deleteError.message
            : 'حذف تاریخچهٔ آرنا انجام نشد.',
        )
      } finally {
        setBusy(null)
      }
    },
    [busy, cancelEdit, editingId, loadData],
  )

  const openMatchesByCategory: Record<ArenaCategory, number> = {
    bullet: 0,
    blitz: 0,
    rapid: 0,
  }
  for (const arena of data.arenas) {
    openMatchesByCategory[arena.category] += arena.openMatches
  }
  const listCounts: Record<AdminArenaListTab, number> = {
    active: data.arenas.filter((arena) => arenaInListTab(arena, 'active')).length,
    upcoming: data.arenas.filter((arena) => arenaInListTab(arena, 'upcoming')).length,
    finished: data.arenas.filter((arena) => arenaInListTab(arena, 'finished')).length,
  }
  const visibleArenas = data.arenas.filter((arena) => arenaInListTab(arena, listTab))
  const formTimeInvalid =
    Date.parse(form.endsAt) <= Date.parse(form.startsAt) ||
    !isSameTehranDay(form.startsAt, form.endsAt)

  return (
    <div className="space-y-6" data-testid="admin-arena">
      <div
        className="grid gap-3 sm:grid-cols-3"
        data-testid="admin-arena-open-by-category"
      >
        {(['bullet', 'blitz', 'rapid'] as const).map((category) => (
          <OpenMatchesCard
            key={category}
            category={category}
            value={openMatchesByCategory[category]}
          />
        ))}
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs leading-6 text-rose-100"
          data-testid="admin-arena-error"
        >
          {error}
        </div>
      ) : null}
      {notice ? (
        <div
          role="status"
          className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs leading-6 text-emerald-100"
          data-testid="admin-arena-notice"
        >
          {notice}
        </div>
      ) : null}

      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-black text-slate-100">
            {editingId ? (
              <Pencil className="h-4 w-4 text-cyan-300" />
            ) : (
              <Plus className="h-4 w-4 text-cyan-300" />
            )}
            {editingId ? 'ویرایش آرنا' : 'ساخت آرنای جدید'}
          </h2>
          {editingId ? (
            <button
              type="button"
              onClick={cancelEdit}
              disabled={busy !== null}
              className={secondaryButton}
              data-testid="admin-arena-cancel-edit-btn"
            >
              <X className="h-4 w-4" />
              لغو ویرایش
            </button>
          ) : null}
        </div>

        <form onSubmit={(event) => void submit(event)} className="mt-4 space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <label className="block md:col-span-2">
              <span className="mb-1.5 block text-[11px] font-bold text-slate-400">
                عنوان آرنا
              </span>
              <input
                type="text"
                value={form.title}
                onChange={(event) =>
                  setForm((current) => ({ ...current, title: event.target.value }))
                }
                maxLength={80}
                required
                className={inputClass}
                placeholder="مثلاً آرنای بلیتز پنجشنبه"
                data-testid="admin-arena-title-input"
              />
            </label>
            <div className="block">
              <span className="mb-1.5 block text-[11px] font-bold text-slate-400">
                دسته‌بندی
              </span>
              <div
                className="flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-950/60 px-3 py-1.5 text-sm text-slate-100"
                data-testid="admin-arena-category"
                data-category={form.category}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={CATEGORY_ICON[form.category]}
                  alt={CATEGORY_LABEL[form.category]}
                  width={28}
                  height={28}
                  className="h-7 w-7 shrink-0 object-contain"
                />
                <span className="font-bold">{CATEGORY_LABEL[form.category]}</span>
              </div>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-bold text-slate-400">
                زمان بازی (دقیقه)
              </span>
              <input
                type="number"
                min={0.25}
                max={120}
                step={0.25}
                value={form.minutes}
                onChange={(event) =>
                  setForm((current) => {
                    const minutes = event.target.value
                    return {
                      ...current,
                      minutes,
                      category:
                        categoryFromTimes(minutes, current.incrementSeconds) ??
                        current.category,
                    }
                  })
                }
                required
                className={inputClass}
                data-testid="admin-arena-minutes-input"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-bold text-slate-400">
                افزایشی (ثانیه)
              </span>
              <input
                type="number"
                min={0}
                max={60}
                step={1}
                value={form.incrementSeconds}
                onChange={(event) =>
                  setForm((current) => {
                    const incrementSeconds = event.target.value
                    return {
                      ...current,
                      incrementSeconds,
                      category:
                        categoryFromTimes(current.minutes, incrementSeconds) ??
                        current.category,
                    }
                  })
                }
                required
                className={inputClass}
                data-testid="admin-arena-increment-input"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-bold text-slate-400">
                کمترین ریتینگ دسته
              </span>
              <input
                type="number"
                min={0}
                max={4000}
                step={1}
                value={form.minRating}
                onChange={(event) =>
                  setForm((current) => ({ ...current, minRating: event.target.value }))
                }
                required
                className={inputClass}
                data-testid="admin-arena-min-rating-input"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-bold text-slate-400">
                بیشترین ریتینگ دسته (خالی = بی‌نهایت)
              </span>
              <input
                type="number"
                min={100}
                max={5000}
                step={1}
                value={form.maxRating}
                onChange={(event) =>
                  setForm((current) => ({ ...current, maxRating: event.target.value }))
                }
                className={inputClass}
                placeholder="بدون سقف"
                data-testid="admin-arena-max-rating-input"
              />
            </label>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="block">
              <span className="mb-1.5 block text-[11px] font-bold text-slate-400">
                تاریخ برگزاری (تقویم شمسی)
              </span>
              <PersianDateTimePicker
                value={form.startsAt}
                showTime={false}
                onChange={(dateIso) =>
                  setForm((current) => ({
                    ...current,
                    startsAt: withTehranDate(dateIso, current.startsAt),
                    endsAt: withTehranDate(dateIso, current.endsAt),
                  }))
                }
                testId="admin-arena-date-input"
              />
            </div>
            <div className="block">
              <span className="mb-1.5 block text-[11px] font-bold text-slate-400">
                ساعت شروع
              </span>
              <PersianTimeSelects
                value={form.startsAt}
                onChange={(next) =>
                  setForm((current) => ({
                    ...current,
                    startsAt: withTehranDate(current.startsAt, next),
                  }))
                }
                testId="admin-arena-start-time"
              />
            </div>
            <div className="block">
              <span className="mb-1.5 block text-[11px] font-bold text-slate-400">
                ساعت پایان
              </span>
              <PersianTimeSelects
                value={form.endsAt}
                onChange={(next) =>
                  setForm((current) => ({
                    ...current,
                    endsAt: withTehranDate(current.startsAt, next),
                  }))
                }
                testId="admin-arena-end-time"
              />
            </div>
          </div>
          <p
            className={`text-[11px] leading-5 ${
              formTimeInvalid ? 'text-rose-300' : 'text-slate-500'
            }`}
          >
            {formTimeInvalid
              ? 'زمان پایان باید بعد از زمان شروع و در همان روز باشد.'
              : `بازهٔ برگزاری: ${formatArenaSchedule(form.startsAt, form.endsAt)} — آرنا فقط در یک روز برگزار می‌شود.`}
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={busy !== null || formTimeInvalid}
              className={primaryButton}
              data-testid="admin-arena-save-btn"
            >
              {busy === 'save' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : editingId ? (
                <Pencil className="h-4 w-4" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              {editingId ? 'ذخیرهٔ تغییرات' : 'ایجاد آرنا'}
            </button>
            <p className="text-[11px] leading-5 text-slate-500">
              امتیازدهی آرنا ۲/۱/۰ است و ریتینگ اصلی بازیکنان را تغییر نمی‌دهد.
              بازی‌های آرنا با ریتینگ خنثی ثبت می‌شوند.
            </p>
          </div>
        </form>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-black text-slate-100">
            <Crown className="h-4 w-4 text-amber-300" />
            فهرست آرناها
            <span className="text-[11px] font-normal text-slate-500">
              ({fa(data.arenas.length)})
            </span>
          </h2>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={busy !== null}
            className={secondaryButton}
            data-testid="admin-arena-refresh-btn"
          >
            <RefreshCw
              className={`h-4 w-4 ${busy === 'refresh' ? 'animate-spin' : ''}`}
            />
            به‌روزرسانی
          </button>
        </div>

        <div
          className="flex border-b border-slate-800 px-4"
          role="tablist"
          aria-label="بخش‌های فهرست آرناها"
          data-testid="admin-arena-tabs"
        >
          {ADMIN_ARENA_LIST_TABS.map((tab) => {
            const active = tab.id === listTab
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setListTab(tab.id)}
                data-testid={`admin-arena-list-tab-${tab.id}`}
                className={`-mb-px flex-1 whitespace-nowrap border-b-2 px-2 py-2.5 text-xs font-bold transition sm:text-sm ${
                  active
                    ? 'border-cyan-400 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
                <span
                  className={`ms-1.5 text-[10px] font-bold ${
                    active ? 'text-cyan-300' : 'text-slate-500'
                  }`}
                >
                  {fa(listCounts[tab.id])}
                </span>
              </button>
            )
          })}
        </div>

        {data.arenas.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-slate-500">
            هنوز آرنایی ساخته نشده است. از فرم بالا اولین آرنا را بساز.
          </p>
        ) : visibleArenas.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-slate-500">
            آرنایی در این بخش نیست.
          </p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {visibleArenas.map((arena) => {
              const editable = !arena.finalizedAt && arena.status !== 'cancelled'
              const publishable =
                !arena.finalizedAt && arena.status !== 'cancelled'
              return (
                <li
                  key={arena.id}
                  className="p-4"
                  data-testid={`admin-arena-row-${arena.id}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-black text-slate-100">
                          {arena.title}
                        </h3>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${STATUS_STYLE[arena.status]}`}
                        >
                          {STATUS_LABEL[arena.status]}
                        </span>
                        {!arena.isPublished && arena.status === 'draft' ? (
                          <span className="rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                            فقط در پنل مدیریت
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-2 flex items-start justify-between gap-2">
                        <span className="flex items-start gap-1.5 text-[11px] leading-5 text-slate-200">
                          <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                          <span>{formatArenaSchedule(arena.startsAt, arena.endsAt)}</span>
                        </span>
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
                            {rawTimeControlLabel(arena)}
                          </span>
                        </span>
                      </div>
                      <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                        <span>
                          بازهٔ ریتینگ:{' '}
                          {arena.maxRating === null
                            ? `${fa(arena.minRating)}+`
                            : `${fa(arena.minRating)} تا ${fa(arena.maxRating)}`}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3.5 w-3.5" />
                          {fa(arena.participantCount)} شرکت‌کننده
                        </span>
                        <span>{fa(arena.waitingCount)} در صف</span>
                        <span>{fa(arena.openMatches)} بازی باز</span>
                        <span>{fa(arena.totalMatches)} کل بازی</span>
                        {arena.cancelledAt ? (
                          <span className="text-rose-300">
                            لغو در {formatTehran(arena.cancelledAt)}
                          </span>
                        ) : null}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {editable ? (
                        <button
                          type="button"
                          onClick={() => startEdit(arena)}
                          disabled={busy !== null}
                          className={secondaryButton}
                          data-testid={`admin-arena-edit-btn-${arena.id}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          ویرایش
                        </button>
                      ) : null}
                      {publishable ? (
                        <button
                          type="button"
                          onClick={() => void changePublished(arena)}
                          disabled={busy !== null}
                          className={secondaryButton}
                          data-testid={`admin-arena-publish-btn-${arena.id}`}
                        >
                          {busy === `publish:${arena.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : arena.isPublished ? (
                            <Undo2 className="h-3.5 w-3.5" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          {arena.isPublished ? 'برداشتن از انتشار' : 'انتشار'}
                        </button>
                      ) : null}
                      {arena.status === 'finished' ||
                      arena.status === 'cancelled' ? (
                        <button
                          type="button"
                          onClick={() => void deleteHistory(arena)}
                          disabled={busy !== null}
                          className={dangerButton}
                          data-testid={`admin-arena-delete-history-btn-${arena.id}`}
                          aria-label="حذف تاریخچه"
                          title="حذف تاریخچه"
                        >
                          {busy === `delete:${arena.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void cancelArena(arena)}
                          disabled={busy !== null}
                          className={dangerButton}
                          data-testid={`admin-arena-cancel-btn-${arena.id}`}
                        >
                          {busy === `cancel:${arena.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                          لغو آرنا
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

function OpenMatchesCard({
  category,
  value,
}: {
  category: ArenaCategory
  value: number
}) {
  return (
    <div
      className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
      data-testid={`admin-arena-open-${category}`}
    >
      <p className="flex items-center gap-2 text-[11px] font-bold text-slate-400" dir="ltr">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={CATEGORY_ICON[category]}
          alt={CATEGORY_LABEL[category]}
          width={32}
          height={32}
          className="h-8 w-8 shrink-0 object-contain"
        />
        <span>{category}</span>
      </p>
      <p className="mt-2 text-2xl font-black text-slate-100">{fa(value)}</p>
    </div>
  )
}
