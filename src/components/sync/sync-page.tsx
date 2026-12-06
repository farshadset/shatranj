'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useVisiblePoll } from '@/hooks/use-visible-poll'
import {
  GUEST_OWNER_PATTERN,
  PROFILE_USERNAME_STORAGE_KEY,
  isStoredUsername,
  normalizeUsername,
} from '@/lib/profile/constants'
import { toPersianDigits } from '@/lib/news/format'
import { isLichessReconnectError } from '@/lib/sync/messages'
import { paginationItems } from '@/lib/sync/pagination'
import { SYNC_RETURN_TO } from '@/lib/sync/return-to'
import type {
  ImportJob,
  ImportLimit,
  ImportedGame,
  LinkedAccountOverview,
  SyncProvider,
  TimeClass,
} from '@/lib/sync/types'
import { PageRail } from "@/components/home/page-rail"
import { RATING_CATEGORY_META, RatingCard } from '@/components/profile/rating-cards'
import { SyncGameRow } from '@/components/sync/sync-game-row'
import { SyncUpgradeDialog, type SyncUpgradeReason } from '@/components/sync/sync-upgrade-dialog'
import { showAppToast } from '@/components/ui/app-toast'

/**
 * The sync screen: attach a chess.com or lichess profile, and bring its games in.
 *
 * It is both a page of its own and a tab in the profile. The standalone address stays
 * because the lichess round trip needs a screen to land on with a message, and the embedded
 * form shares the same screen without the rail. The layout is the one the rest of the site
 * uses — the same colours, the same card shapes, a way back to the home screen — so this is
 * not the one page in the app that navigates somewhere else.
 */

/**
 * Where the history of whoever is reading it is kept.
 *
 * The account name when there is one, and a generated key otherwise. The key is stored in
 * this browser and nowhere else, which is the same promise the site's ratings make to a
 * reader who never signs in: your games follow this browser, not you, until you sign in
 * and claim them.
 */
const GUEST_OWNER_STORAGE_KEY = 'chess-sync-guest-owner'

interface Owner {
  username: string
  kind: 'account' | 'guest'
}

/** The generated form a guest key always takes, so one can never pass for an account. */
function makeGuestKey(): string {
  const random = Math.random().toString(36).slice(2, 12)
  return `guest-${random.padEnd(8, '0')}`
}

function readOwner(): Owner | null {
  const storedName = normalizeUsername(
    localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY) ?? '',
  )
  if (isStoredUsername(storedName)) {
    return { username: storedName, kind: 'account' }
  }

  let guest = localStorage.getItem(GUEST_OWNER_STORAGE_KEY)?.trim() ?? ''
  if (!GUEST_OWNER_PATTERN.test(guest)) {
    guest = makeGuestKey()
    localStorage.setItem(GUEST_OWNER_STORAGE_KEY, guest)
  }
  return { username: guest, kind: 'guest' }
}

/**
 * The read and write helpers, so every call below carries the same identity.
 *
 * The owner is folded into an existing query rather than appended after one, because the
 * game list already builds its own filters and a second `?` would leave the second set of
 * parameters unread.
 */
async function readApi<T>(pathAndQuery: string, owner: Owner): Promise<T> {
  const [path, search = ''] = pathAndQuery.split('?')
  const query = new URLSearchParams(search)
  query.set('owner', owner.username)
  query.set('ownerKind', owner.kind)

  const response = await fetch(`${path}?${query.toString()}`, { cache: 'no-store' })
  const payload = (await response.json().catch(() => ({}))) as {
    error?: { message?: string }
  } & T
  if (!response.ok) {
    throw new Error(payload.error?.message ?? 'درخواست ناموفق بود.')
  }
  return payload
}

async function postApi(
  owner: Owner,
  body: Record<string, unknown>
): Promise<{ error?: { code?: string; message?: string } } & Record<string, unknown>> {
  const response = await fetch('/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ ...body, owner: owner.username, ownerKind: owner.kind }),
  })
  const payload = (await response.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string }
  } & Record<string, unknown>
  if (!response.ok) {
    const failure = new Error(payload.error?.message ?? 'درخواست ناموفق بود.')
    ;(failure as Error & { code?: string }).code = payload.error?.code
    throw failure
  }
  return payload
}

/** A refused action that has an upgrade screen rather than an error line. */
function planErrorCode(cause: unknown): 'PLAN_REQUIRED' | 'PLAN_LIMIT' | null {
  const code = (cause as { code?: unknown } | null)?.code
  return code === 'PLAN_REQUIRED' || code === 'PLAN_LIMIT' ? code : null
}

interface Overview {
  links: LinkedAccountOverview[]
  chesscomChallenge: { username: string; code: string; expiresAt: string } | null
  capabilities: {
    lichess: { available: boolean; clientId: string }
    chesscom: { available: boolean }
  }
  defaults: { importGames: ImportLimit }
  plan?: { id: string; label: string; syncAccounts: number; autoSync: boolean }
}

/** The clock that stands for a classical game, which has no webp pool icon. */
const CLASSICAL_ICON_PATH =
  'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z'

const TIME_CLASS_CARD_META: Record<
  TimeClass,
  { label: string; iconSrc?: string; iconPath?: string }
> = {
  bullet: RATING_CATEGORY_META.bullet,
  blitz: RATING_CATEGORY_META.blitz,
  rapid: RATING_CATEGORY_META.rapid,
  classical: { label: 'Classical', iconPath: CLASSICAL_ICON_PATH },
  correspondence: { ...RATING_CATEGORY_META.daily, label: 'Correspondence' },
  daily: RATING_CATEGORY_META.daily,
}

const PROVIDER_LABELS: Record<SyncProvider, string> = {
  lichess: 'lichess',
  chesscom: 'chess.com',
}

const RESULT_LABELS: Record<ImportedGame['result'], string> = {
  win: 'برد',
  loss: 'باخت',
  draw: 'مساوی',
  unknown: '—',
}

const PAGE_SIZE = 25

/** What the card says when a background import that stored only new games finishes. */
function describeFinishedImportJob(job: ImportJob): string {
  const skipped =
    job.skipped > 0
      ? `، ${toPersianDigits(String(job.skipped))} بازی خارج از چرخهٔ استاندارد کنار گذاشته شد`
      : ''
  return `${toPersianDigits(String(job.stored))} بازی جدید وارد شد${skipped}.`
}

/**
 * Turns the address the reader comes back from lichess with into the site's toast.
 *
 * Delivered as a toast rather than a banner so the result reads the same way every other
 * result on the site does, and times out on its own. Read once on mount and then cleared,
 * so a refresh does not replay an old success message next to a link that has since been
 * removed.
 */
function useReturnToast(): void {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const linked = params.get('linked')
    if (!linked) return

    if (linked === 'lichess') {
      showAppToast('حساب lichess متصل شد؛ بازی‌ها در حال دریافت است.', 'success')
    } else if (linked === 'denied') {
      showAppToast('اتصال به lichess لغو شد.', 'error')
    } else if (params.get('reason') === 'LINK_CHANGE_COOLDOWN') {
      // The account is known only after lichess sends the browser back, so this is the
      // first moment the cooldown could be checked. Telling the reader to retry would be
      // wrong: the same attempt is refused until the month is over.
      showAppToast('هر ماه فقط یک بار می‌توانید حساب همگام‌سازی را متصل یا تغییر دهید.', 'error')
    } else {
      showAppToast('اتصال به lichess ناموفق بود. دوباره تلاش کنید.', 'error')
    }

    // Cleared rather than left in the address, so the message belongs to this visit and
    // not to every one after it. The tab and panel stay: an embedded return lands on the
    // profile's sync tab and must not fall back to the overview.
    const url = new URL(window.location.href)
    for (const key of ['linked', 'provider', 'reason', 'account']) {
      url.searchParams.delete(key)
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])
}

/**
 * The circle-and-question-mark help popover.
 *
 * Click, not hover: the text is a few paragraphs and a reader on a touch screen has no
 * pointer to hover with. Anything outside it, Escape, or its close button dismisses it.
 */
function HelpPopover({
  label,
  testId,
  children,
}: {
  label: string
  testId: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [open])

  return (
    <span className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((visible) => !visible)}
        aria-expanded={open}
        aria-controls={testId}
        aria-label={label}
        data-testid={`${testId}-btn`}
        className={[
          'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold leading-none transition',
          open
            ? 'border-sky-300 text-sky-200'
            : 'border-[#4A4A4A] text-slate-400 hover:border-sky-300 hover:text-sky-200',
        ].join(' ')}
      >
        ؟
      </button>
      {open
        ? createPortal(
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
              data-testid={`${testId}-overlay`}
              onClick={(event) => {
                if (event.target === event.currentTarget) setOpen(false)
              }}
            >
              <div
                id={testId}
                role="dialog"
                aria-modal="true"
                aria-label={label}
                data-testid={testId}
                className="relative max-h-[min(75vh,32rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-[#3A3A3A] bg-[#1F1F1F] p-5 pe-10 text-xs leading-6 text-slate-300 shadow-2xl shadow-black/60"
              >
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="بستن راهنما"
                  data-testid={`${testId}-close`}
                  className="absolute end-3 top-2.5 flex h-6 w-6 items-center justify-center rounded-full text-sm text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
                >
                  ×
                </button>
                {children}
              </div>
            </div>,
            document.body
          )
        : null}
    </span>
  )
}

/**
 * The steps of the chess.com ownership proof, with the code they need.
 *
 * Written as instructions rather than a one-line hint because the proof happens on
 * another site, in a field most readers have never opened. The code is shown separately
 * so it can be copied without selecting the example sentence around it.
 */
function ChesscomVerificationGuide({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)

  return (
    <div className="space-y-3" data-testid="sync-chesscom-guide">
      <div className="rounded-xl border border-cyan-400/40 bg-cyan-500/10 p-3">
        <p className="text-xs font-semibold text-cyan-100">کد تأیید یکبارمصرف</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <code
            dir="ltr"
            data-testid="sync-chesscom-code"
            className="rounded-lg border border-cyan-400/40 bg-[#111111] px-3 py-2 font-mono text-base font-bold tracking-widest text-cyan-100"
          >
            {code}
          </code>
          <button
            type="button"
            onClick={() => {
              const fallbackCopy = () => {
                const area = document.createElement('textarea')
                area.value = code
                area.setAttribute('readonly', '')
                area.style.position = 'fixed'
                area.style.top = '-1000px'
                document.body.appendChild(area)
                area.select()
                let copied = false
                try {
                  copied = document.execCommand('copy')
                } catch {
                  copied = false
                } finally {
                  document.body.removeChild(area)
                }
                if (copied) {
                  setCopied(true)
                  return
                }
                showAppToast('کپی کد ممکن نشد؛ کد را دستی انتخاب کنید.', 'error')
              }
              if (!navigator.clipboard) {
                fallbackCopy()
                return
              }
              // A refused clipboard is a control that must still say something:
              // silently returning is a dead click to the reader and to telemetry.
              void navigator.clipboard
                .writeText(code)
                .then(() => setCopied(true))
                .catch(fallbackCopy)
            }}
            data-testid="sync-chesscom-copy-code"
            className="rounded-lg border border-cyan-400/50 px-3 py-2 text-xs font-bold text-cyan-100 transition hover:bg-cyan-500/10"
          >
            {copied ? 'کپی شد' : 'کپی کد'}
          </button>
        </div>
      </div>

      <ol className="list-decimal space-y-2 pe-5 text-xs leading-6 text-slate-300">
        <li>
          در chess.com وارد حساب خود شوید و{' '}
          <a
            href="https://www.chess.com/settings/profile"
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-cyan-300 underline underline-offset-2 hover:text-cyan-200"
          >
            تنظیمات پروفایل
          </a>{' '}
          را باز کنید.
        </li>
        <li>
          در بخش <span dir="ltr" className="font-mono text-slate-200">Profile → Details</span> فیلد{' '}
          <span dir="ltr" className="font-mono text-slate-200">Location</span> را پیدا کنید.
        </li>
        <li>
          کد بالا را به انتهای متن Location اضافه کنید؛ مثلاً{' '}
          <span dir="ltr" className="font-mono text-slate-200">Tehran {code}</span>. اگر Location
          خالی است، فقط همین کد را بگذارید. اگر chess.com اجازهٔ ذخیره نداد، همین کد را موقتاً در
          فیلد <span dir="ltr" className="font-mono text-slate-200">First and Last Name</span>{' '}
          بگذارید.
        </li>
        <li>تغییر را ذخیره کنید، به این صفحه برگردید و دکمهٔ «کد را ذخیره کردم» را بزنید.</li>
        <li>بعد از تأیید، کد را از Location یا Name پاک کنید تا پروفایل‌تان تمیز بماند.</li>
      </ol>

      <p className="rounded-lg border border-amber-400/25 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-amber-100/90">
        کد حداکثر ۱۵ دقیقه معتبر است. اگر chess.com تغییر Location را با تأخیر نشان داد، چند دقیقه
        صبر کنید و دوباره تلاش کنید.
      </p>
    </div>
  )
}

/** One attached profile, with everything the reader can do to it. */
function LinkedAccountCard({
  link,
  isBusy,
  job,
  onAutoSyncChange,
  onMergeHistoryChange,
  onUnlink,
  onReconnect,
  reconnectDisabled = false,
  autoSyncAllowed = true,
}: {
  link: LinkedAccountOverview
  isBusy: boolean
  job: ImportJob | null
  onAutoSyncChange: (enabled: boolean) => void
  onMergeHistoryChange: (enabled: boolean) => void
  onUnlink: () => void
  onReconnect?: () => void
  reconnectDisabled?: boolean
  autoSyncAllowed?: boolean
}) {
  const ratings = useMemo(
    () =>
      (Object.entries(link.ratings) as Array<[TimeClass, LinkedAccountOverview['ratings'][TimeClass]]>).filter(
        (entry): entry is [TimeClass, NonNullable<LinkedAccountOverview['ratings'][TimeClass]>] =>
          Boolean(entry[1])
      ),
    [link.ratings]
  )

  const correspondenceRatings = ratings.filter(([timeClass]) => timeClass === 'correspondence')
  const standardRatings = ratings.filter(([timeClass]) => timeClass !== 'correspondence')

  const renderRatingCard = ([timeClass, rating]: (typeof ratings)[number]) => {
    const meta = TIME_CLASS_CARD_META[timeClass]
    const series = link.ratingHistory[timeClass]
    return (
      <RatingCard
        key={timeClass}
        label={meta.label}
        iconSrc={meta.iconSrc}
        iconPath={meta.iconPath}
        rating={rating.rating}
        gamesPlayed={rating.games}
        history={series?.history}
        historyDates={series?.historyDates}
        testId={`sync-rating-${link.provider}-${timeClass}`}
      />
    )
  }

  return (
    <section
      className="space-y-4"
      data-testid={`sync-linked-${link.provider}`}
    >
      <div className="flex items-start justify-between gap-3" dir="ltr">
        <div className="flex items-center gap-3" dir="ltr">
          {link.profile.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={link.profile.avatarUrl}
              alt=""
              width={48}
              height={48}
              className="h-12 w-12 rounded-xl border border-[#3A3A3A] object-cover"
            />
          ) : (
            <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#3A3A3A] bg-[#333333] text-lg font-bold text-slate-400">
              {link.externalUsername.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="space-y-1">
            <p className="flex items-center gap-2 text-base font-bold text-slate-100" dir="ltr">
              <span className="justify-self-start">{link.externalUsername}</span>
              {link.profile.title ? (
                <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-xs font-bold text-amber-200">
                  {link.profile.title}
                </span>
              ) : null}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onUnlink}
          disabled={isBusy}
          data-testid={`sync-unlink-btn-${link.provider}`}
          aria-label="قطع اتصال"
          className="flex h-6 w-6 shrink-0 items-center justify-center self-center rounded-[4px] bg-[#8f3b3b] text-[#e8d3d3] shadow-[inset_0_1px_0_rgba(232,211,211,0.14),inset_0_-2px_3px_-2px_rgba(0,0,0,0.4),0_1px_1px_rgba(46,16,16,0.7),0_8px_18px_-10px_rgba(0,0,0,0.55)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#a04747] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,211,211,0.1),inset_0_-1px_2px_-1px_rgba(0,0,0,0.35),0_1px_2px_rgba(46,16,16,0.45)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="h-3.5 w-3.5">
            <path
              d="M10 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H10v-2H5.5V6H10V4Zm6.2 3.2-1.4 1.4 2 2H9v2h7.8l-2 2 1.4 1.4L21 12l-4.8-4.8Z"
              fill="currentColor"
            />
          </svg>
        </button>
      </div>

      {ratings.length > 0 ? (
        <div className="space-y-2" data-testid={`sync-ratings-${link.provider}`}>
          {standardRatings.length > 0 ? (
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {standardRatings.map(renderRatingCard)}
            </div>
          ) : null}
          {correspondenceRatings.map(renderRatingCard)}
        </div>
      ) : null}

      {link.lastSyncError ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2"
          data-testid={`sync-error-box-${link.provider}`}
        >
          <p className="text-xs text-rose-300" data-testid={`sync-error-${link.provider}`}>
            آخرین خطا: {link.lastSyncError}
          </p>
          {onReconnect && isLichessReconnectError(link.lastSyncError) ? (
            <button
              type="button"
              onClick={onReconnect}
              disabled={isBusy || reconnectDisabled}
              data-testid={`sync-reconnect-${link.provider}-btn`}
              className="shrink-0 rounded-lg border border-cyan-400/50 px-3 py-1.5 text-xs font-bold text-cyan-100 transition hover:bg-cyan-500/10 disabled:cursor-not-allowed disabled:opacity-60"
            >
              اتصال دوباره به lichess
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-2">
        {job ? (
          <div
            className="space-y-1 rounded-lg border border-cyan-400/30 bg-cyan-500/5 px-3 py-2"
            data-testid={`sync-import-job-${link.provider}`}
          >
            <p className="flex items-center gap-2 text-xs font-bold text-cyan-100">
              <span
                aria-hidden="true"
                className="h-3 w-3 animate-spin rounded-full border-2 border-cyan-200/30 border-t-cyan-200"
              />
              {job.status === 'queued'
                ? 'در صف اجرا؛ چند لحظه صبر کنید…'
                : job.stored > 0
                  ? `در حال ذخیره… ${toPersianDigits(String(job.stored))} بازی ذخیره شد`
                  : job.scanned > 0
                    ? `در حال خواندن تاریخچه… ${toPersianDigits(String(job.scanned))} بازی خوانده شد`
                    : 'شروع به خواندن تاریخچه…'}
            </p>
            <p className="text-[11px] leading-5 text-slate-400">
              واردسازی در پس‌زمینه ادامه دارد؛ بستن این صفحه آن را متوقف نمی‌کند.
            </p>
          </div>
        ) : null}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <label
              className="flex cursor-pointer items-center gap-2 text-xs text-slate-300"
              data-testid={`sync-auto-sync-${link.provider}`}
            >
              <input
                type="checkbox"
                checked={link.autoSync === true}
                onChange={(event) => onAutoSyncChange(event.target.checked)}
                disabled={isBusy || (!autoSyncAllowed && link.autoSync !== true)}
                title={
                  autoSyncAllowed
                    ? undefined
                    : 'همگام‌سازی خودکار در طرح نقره‌ای و طلایی فعال است.'
                }
                className="h-4 w-4 shrink-0 cursor-pointer accent-cyan-400 disabled:cursor-not-allowed"
              />
              <span>
                همگام‌سازی خودکار بازی‌های جدید هر ۲۴ ساعت
                {autoSyncAllowed ? null : ' (نقره‌ای یا طلایی)'}
              </span>
            </label>
            <HelpPopover label="راهنمای همگام‌سازی خودکار" testId="sync-auto-sync-help">
              <p>
                با فعال‌کردن این گزینه، سقف بازی‌های طرح شما همان لحظه از سایت مقصد گرفته می‌شود
                و از آن به بعد هر ۲۴ ساعت بازی‌های جدید به‌صورت خودکار اضافه می‌شوند.
              </p>
              <p className="mt-2">
                دریافت اولیه بسته به تعداد بازی‌ها ممکن است چند دقیقه طول بکشد؛ بستن این صفحه آن
                را متوقف نمی‌کند.
              </p>
            </HelpPopover>
          </div>
          <div className="flex items-center gap-2">
            <label
              className="flex cursor-pointer items-center gap-2 text-xs text-slate-300"
              data-testid={`sync-merge-history-${link.provider}`}
            >
              <input
                type="checkbox"
                checked={link.mergeHistory === true}
                onChange={(event) => onMergeHistoryChange(event.target.checked)}
                disabled={isBusy}
                className="h-4 w-4 shrink-0 cursor-pointer accent-cyan-400 disabled:cursor-not-allowed"
              />
              <span>ادغام این بازی‌ها با تاریخچه و ریتینگ پروفایل</span>
            </label>
            <HelpPopover label="راهنمای ادغام تاریخچه" testId="sync-merge-help">
              <p>
                با روشن‌بودن این گزینه، ریتینگ و تعداد بازی این حساب وارد پروفایل می‌شود.
                ریتینگ ذخیره‌شدهٔ پروفایل همان ریتینگ فعلی سایت مقصد است و بازی‌های واردشده با
                همان امتیازی که آن سایت داده حساب می‌شوند، نه با فرمول ما.
              </p>
              <p className="mt-2">
                بازی‌هایی که در چیلی‌چس انجام می‌دهید همچنان با Elo خودمان حساب می‌شوند و از
                همین ریتینگ جلو می‌روند: اگر بازی سایت داشته باشید، امتیاز شما بالای ۱۲۰۰
                به‌عنوان اختلاف روی ریتینگ سایت مقصد نگه داشته می‌شود. ریتینگ کلی پروفایل هم
                از دسته‌ای گرفته می‌شود که بیشترین بازی را در آن دارید.
              </p>
              <p className="mt-2">
                {link.provider === 'lichess'
                  ? 'لیچس Classical و Correspondence هم دارد؛ پروفایل چهار کارت Bullet، Blitz، Rapid و Daily دارد. Correspondence زیر Daily می‌رود، اما Classical کارت متناظری ندارد و فقط در تاریخچه می‌ماند؛ ریتینگ Rapid را با آن جابه‌جا نمی‌کنیم.'
                  : 'دسته‌های chess.com همان کارت‌های پروفایل‌اند: Bullet، Blitz، Rapid و Daily.'}
              </p>
              <p className="mt-2">
                تعداد هر کارت همان تعداد بازی ریت‌شدهٔ همهٔ سایت‌های متصل به‌علاوهٔ
                بازی‌های سایت خودمان است؛ پس با کارت‌های همین صفحه یکی است.
              </p>
              <p className="mt-2">
                با خاموش‌کردن گزینه، ریتینگ و تعداد بازی پروفایل به حالت فقط-سایت برمی‌گردد و
                بازی‌های واردشده فقط در تاریخچه همین صفحه می‌مانند.
              </p>
            </HelpPopover>
          </div>
        </div>
      </div>
    </section>
  )
}

export function SyncPage({ embedded = false }: { embedded?: boolean }) {
  const [owner, setOwner] = useState<Owner | null>(null)
  const [overview, setOverview] = useState<Overview | null>(null)
  const [chesscomName, setChesscomName] = useState('')
  const [chesscomChallenge, setChesscomChallenge] = useState<{
    username: string
    code: string
    expiresAt: string
  } | null>(null)
  const [busyProvider, setBusyProvider] = useState<SyncProvider | null>(null)
  const [activeJobs, setActiveJobs] = useState<ImportJob[]>([])
  // Job ids seen on the previous poll. A job that was here and is not any more has
  // finished or failed, and its final row is what the toast or the error is built from.
  const seenJobIdsRef = useRef<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [upgradeReason, setUpgradeReason] = useState<SyncUpgradeReason | null>(null)
  useReturnToast()
  const [selectedProvider, setSelectedProvider] = useState<SyncProvider>('lichess')
  const [games, setGames] = useState<ImportedGame[]>([])
  const [totalGames, setTotalGames] = useState(0)
  const [page, setPage] = useState(0)
  const gamesSectionRef = useRef<HTMLElement | null>(null)

  const goToPage = useCallback((next: number) => {
    setPage(next)
    gamesSectionRef.current?.scrollIntoView({ block: 'start' })
  }, [])
  const [resultFilter, setResultFilter] = useState<string>('')
  const [resultMenuOpen, setResultMenuOpen] = useState(false)
  const resultFilterLabel = resultFilter
    ? RESULT_LABELS[resultFilter as 'win' | 'loss' | 'draw']
    : 'همه'
  const [isLoadingGames, setIsLoadingGames] = useState(false)

  // Read after mount rather than during the server render: the owner lives in this
  // browser's storage, and a server that read it would render a screen for a reader who
  // does not exist on it.
  useEffect(() => {
    setOwner(readOwner())
  }, [])

  const loadOverview = useCallback(async (who: Owner) => {
    const data = await readApi<Overview>('/api/sync', who)
    setOverview(data)
    setChesscomChallenge(data.chesscomChallenge ?? null)
    return data
  }, [])

  useEffect(() => {
    if (!owner) return
    void loadOverview(owner).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : 'خواندن وضعیت ممکن نشد.')
    })
  }, [owner, loadOverview])

  const loadGames = useCallback(
    async (who: Owner, provider: SyncProvider, nextPage: number) => {
      setIsLoadingGames(true)
      try {
        const query = new URLSearchParams({
          owner: who.username,
          ownerKind: who.kind,
          provider,
          limit: String(PAGE_SIZE),
          offset: String(nextPage * PAGE_SIZE),
        })
        if (resultFilter) query.set('result', resultFilter)

        const data = await readApi<{
          games: ImportedGame[]
          total: number
        }>(`/api/sync/games?${query.toString()}`, who)

        setGames(data.games)
        setTotalGames(data.total)
      } catch (cause: unknown) {
        setGames([])
        setTotalGames(0)
        setError(cause instanceof Error ? cause.message : 'خواندن بازی‌ها ممکن نشد.')
      } finally {
        setIsLoadingGames(false)
      }
    },
    [resultFilter]
  )

  /**
   * Reads the background import queue, and closes out a job that finished since the last
   * poll.
   *
   * Failures are deliberately quiet: this is a progress strip, and a database that cannot
   * answer it must not put an error banner over a screen whose data loaded fine. It also
   * keeps an older deployment working — until the jobs table exists the route answers an
   * error, and this is simply no jobs to show.
   */
  const readJobs = useCallback(
    async (who: Owner, announce: boolean): Promise<void> => {
      let data: { activeJobs: ImportJob[]; latestJobs: ImportJob[] }
      try {
        data = await readApi<{ activeJobs: ImportJob[]; latestJobs: ImportJob[] }>(
          '/api/sync/jobs',
          who
        )
      } catch {
        return
      }

      setActiveJobs(data.activeJobs)
      const finished = seenJobIdsRef.current.filter(
        (id) => !data.activeJobs.some((job) => job.id === id)
      )
      seenJobIdsRef.current = data.activeJobs.map((job) => job.id)
      if (!announce) return

      for (const id of finished) {
        const job = data.latestJobs.find((entry) => entry.id === id)
        if (!job) continue
        if (job.status === 'done') {
          showAppToast(describeFinishedImportJob(job), 'success')
          await loadOverview(who).catch(() => undefined)
          // The list on screen belongs to one provider; a job for the other one only
          // changes the counts until that provider is opened.
          if (job.provider === selectedProvider) {
            await loadGames(who, job.provider, 0)
            setPage(0)
          }
        } else if (job.status === 'error') {
          setError(job.error ?? 'وارد کردن بازی‌ها در پس‌زمینه ناموفق ماند.')
        }
      }
    },
    [loadOverview, loadGames, selectedProvider]
  )

  // A job can be waiting from a previous visit, in which case the card should show it
  // without the reader having to press anything again.
  useEffect(() => {
    if (!owner) return
    void readJobs(owner, false)
  }, [owner, readJobs])

  // The job runs on the server whether or not its card is on screen; a hidden tab
  // does not need to hear about progress on every interval, and the return read
  // catches it up in one request.
  useVisiblePoll(
    () => (owner ? readJobs(owner, true) : Promise.resolve()),
    5000,
    { enabled: Boolean(owner && activeJobs.length > 0) },
  )

  /** Switches which provider's history is on screen, from the first page. */
  const handleSelectProvider = useCallback(
    (provider: SyncProvider) => {
      setSelectedProvider(provider)
      setPage(0)
    },
    []
  )

const links = overview?.links ?? []
  const lichessLink = links.find((link) => link.provider === 'lichess') ?? null
  const chesscomLink = links.find((link) => link.provider === 'chesscom') ?? null
  const selectedLink = selectedProvider === 'lichess' ? lichessLink : chesscomLink
  const lichessAvailable = overview?.capabilities.lichess.available ?? true
  const chesscomVerified = chesscomLink?.verified === true

  /**
   * Whether the selected platform is connected.
   *
   * Read from the overview rather than assumed, and it gates the game list below. Without
   * it the list asked for games on every visit — including the first, before anything has
   * been connected — and answered itself with "this account is not connected", which is
   * what the reader was told while sitting on a page whose whole job was to offer to
   * connect one. Not being connected yet is the normal state of this screen, not a fault.
   */
  const isProviderLinked =
    selectedLink !== null && (selectedLink.provider !== 'chesscom' || selectedLink.verified)

  // Re-read whenever the filters or the page change, so the list is always the answer to
  // the question currently on screen rather than to the one that was on it last.
  useEffect(() => {
    if (!owner) return
    if (!isProviderLinked) {
      setGames([])
      setTotalGames(0)
      setIsLoadingGames(false)
      return
    }
    void loadGames(owner, selectedProvider, page)
  }, [owner, selectedProvider, page, isProviderLinked, loadGames])

  const runAction = useCallback(
    async (provider: SyncProvider, action: (who: Owner) => Promise<unknown>) => {
      if (!owner) return
      setBusyProvider(provider)
      setError(null)
      try {
        await action(owner)
        const nextOverview = await loadOverview(owner)
        const nextLink = nextOverview.links.find((link) => link.provider === provider)
        if (nextLink && (provider !== 'chesscom' || nextLink.verified)) {
          await loadGames(owner, provider, 0)
        } else {
          setGames([])
          setTotalGames(0)
        }
        setPage(0)
      } catch (cause: unknown) {
        const code = planErrorCode(cause)
        if (code) {
          setUpgradeReason(code === 'PLAN_LIMIT' ? 'accounts' : 'sync')
          return
        }
        setError(cause instanceof Error ? cause.message : 'انجام عملیات ممکن نشد.')
      } finally {
        setBusyProvider(null)
      }
    },
    [owner, loadOverview, loadGames]
  )

  const handleStartChesscomVerification = async () => {
    if (!owner) return
    const username = (
      chesscomLink?.externalUsername ??
      chesscomChallenge?.username ??
      chesscomName
    ).trim()
    if (!username) return

    setBusyProvider('chesscom')
    setError(null)
    try {
      const payload = await postApi(owner, {
        action: 'start-chesscom-verification',
        username,
      })
      const challenge = payload.challenge as
        | { username: string; code: string; expiresAt: string }
        | undefined
      if (!challenge?.code) throw new Error('کد تأیید ساخته نشد.')
      setChesscomChallenge(challenge)
    } catch (cause: unknown) {
      const code = planErrorCode(cause)
      if (code) {
        setUpgradeReason(code === 'PLAN_LIMIT' ? 'accounts' : 'sync')
        return
      }
      setError(cause instanceof Error ? cause.message : 'ساخت کد تأیید ممکن نشد.')
    } finally {
      setBusyProvider(null)
    }
  }

  const handleVerifyChesscom = async () => {
    if (!owner || !chesscomChallenge) return

    setBusyProvider('chesscom')
    setError(null)
    try {
      const payload = await postApi(owner, { action: 'verify-chesscom' })
      const job = payload.job as ImportJob | undefined
      if (job) trackImportJob(job)
      setChesscomChallenge(null)
      setChesscomName('')
      await loadOverview(owner)
      await loadGames(owner, 'chesscom', 0)
      setPage(0)
      showAppToast(
        job
          ? 'مالکیت حساب chess.com تأیید شد؛ بازی‌ها در حال دریافت است.'
          : 'مالکیت حساب chess.com تأیید شد.',
        'success'
      )
    } catch (cause: unknown) {
      const code = planErrorCode(cause)
      if (code) {
        setUpgradeReason(code === 'PLAN_LIMIT' ? 'accounts' : 'sync')
        return
      }
      setError(cause instanceof Error ? cause.message : 'تأیید مالکیت ممکن نشد.')
    } finally {
      setBusyProvider(null)
    }
  }

  /**
   * Sends the reader to lichess to approve the link.
   *
   * A real navigation rather than a fetch: lichess renders a consent screen and sends the
   * browser back afterwards, and a fetch cannot follow a redirect the reader is meant to
   * see.
   */
  const handleLinkLichess = async () => {
    if (!owner) return
    setBusyProvider('lichess')
    setError(null)
    try {
      const payload = await postApi(owner, {
        action: 'lichess-authorize',
        returnTo: embedded ? SYNC_RETURN_TO.profileTab : SYNC_RETURN_TO.page,
      })
      const url = String(payload.authorizationUrl ?? '')
      if (!url) throw new Error('آدرس اتصال ساخته نشد.')
      window.location.href = url
    } catch (cause: unknown) {
      setBusyProvider(null)
      const code = planErrorCode(cause)
      if (code) {
        setUpgradeReason(code === 'PLAN_LIMIT' ? 'accounts' : 'sync')
        return
      }
      setError(cause instanceof Error ? cause.message : 'اتصال به lichess ممکن نشد.')
    }
  }

  /** Puts a queued import on the card and on the seen list, so its finish is reported. */
  const trackImportJob = (job: ImportJob) => {
    seenJobIdsRef.current = [...new Set([...seenJobIdsRef.current, job.id])]
    setActiveJobs((current) => [...current.filter((entry) => entry.id !== job.id), job])
  }

  /**
   * Stores whether the server should bring new games in once a day.
   *
   * Turning it on is also the reader asking for the history behind it: the daily run only
   * picks up what is new, so the plan's backlog is queued once, now. The overview is
   * re-read after both requests so the checkbox shows what the server actually stored.
   */
  const handleAutoSyncChange = async (provider: SyncProvider, enabled: boolean) => {
    if (!owner) return
    setBusyProvider(provider)
    setError(null)
    try {
      await postApi(owner, { action: 'set-auto-sync', provider, autoSync: enabled })

      const backlog = overview?.defaults.importGames ?? 2000
      if (enabled) {
        const payload = await postApi(owner, { action: 'import', provider, maxGames: backlog })
        const job = payload.job as ImportJob | undefined
        if (job) trackImportJob(job)
      }

      await loadOverview(owner)
      showAppToast(
        enabled
          ? backlog === 'all'
            ? 'همگام‌سازی خودکار فعال شد؛ همهٔ بازی‌ها در پس‌زمینه وارد می‌شود.'
            : `همگام‌سازی خودکار فعال شد؛ ${toPersianDigits(String(backlog))} بازی اخیر در پس‌زمینه وارد می‌شود.`
          : 'همگام‌سازی خودکار خاموش شد.',
        'success'
      )
    } catch (cause: unknown) {
      // The schedule may already be stored even when queueing the backlog failed, so the
      // checkbox has to show the server's answer rather than the click that came before it.
      await loadOverview(owner).catch(() => undefined)
      const code = planErrorCode(cause)
      if (code) {
        setUpgradeReason(code === 'PLAN_LIMIT' ? 'accounts' : 'auto-sync')
        return
      }
      setError(cause instanceof Error ? cause.message : 'ذخیرهٔ تنظیم همگام‌سازی خودکار ممکن نشد.')
    } finally {
      setBusyProvider(null)
    }
  }

  /**
   * Makes the link's imported games part of the player's own record, or stops them
   * counting. The profile read is the one that changes, so only the overview is refreshed
   * here; the profile itself is re-read when it is next opened.
   */
  const handleMergeHistoryChange = async (provider: SyncProvider, enabled: boolean) => {
    if (!owner) return
    setBusyProvider(provider)
    setError(null)
    try {
      await postApi(owner, { action: 'set-merge-history', provider, mergeHistory: enabled })
      await loadOverview(owner)
      showAppToast(
        enabled
          ? 'این بازی‌ها با تاریخچه و ریتینگ پروفایل ادغام شدند.'
          : 'ادغام با تاریخچه و ریتینگ پروفایل خاموش شد.',
        'success'
      )
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'ذخیرهٔ تنظیم ادغام با پروفایل ممکن نشد.')
    } finally {
      setBusyProvider(null)
    }
  }

  return (
    <div
      className={
        embedded
          ? 'text-slate-100'
          : 'flex min-h-screen flex-col bg-[#161616] text-slate-100 lg:flex-row'
      }
      data-testid="sync-page"
      role={embedded ? undefined : 'main'}
    >
      {embedded ? null : <PageRail activeDestinationId="sync" />}
      <div
        className={
          embedded
            ? 'flex min-w-0 flex-1 flex-col'
            : 'flex min-w-0 flex-1 flex-col bg-gradient-to-b from-[#242424] to-[#1B1B1B]'
        }
      >
        <div
          className={
            embedded
              ? 'flex w-full flex-1 flex-col gap-5 pt-1'
              : 'flex w-full flex-1 flex-col gap-5 px-5 py-6 pb-28 sm:py-8'
          }
        >
          {error ? (
            <p className="rounded-lg bg-rose-500/10 px-4 py-3 text-center text-sm text-rose-200">
              {error}
            </p>
          ) : null}

          <div
            className="flex flex-wrap items-end justify-between gap-3 border-b border-[#3A3A3A]"
            data-testid="sync-provider-tabs"
          >
            <div className="flex items-center gap-2 pb-2">
              <h2 className="text-sm font-bold text-slate-300">اتصال حساب</h2>
              <HelpPopover label="راهنمای بازی‌های دریافتی" testId="sync-import-help">
                <p className="font-semibold text-slate-200">lichess</p>
                <ul className="mt-1 list-disc space-y-1 pe-5">
                  <li>تا سقف طرح شما؛ نقره‌ای و طلایی کل تاریخچه را دریافت می‌کنند.</li>
                  <li>فقط شطرنج استاندارد؛ واریانت‌هایی مثل Crazyhouse، Chess960 و Atomic و بازی‌های ناتمام دریافت نمی‌شوند.</li>
                </ul>
                <p className="mt-3 font-semibold text-slate-200">chess.com</p>
                <ul className="mt-1 list-disc space-y-1 pe-5">
                  <li>تا سقف طرح شما از آرشیوهای chess.com.</li>
                  <li>نقره‌ای و طلایی همهٔ آرشیوها را دریافت می‌کنند.</li>
                  <li>واریانت‌ها و بازی‌های بدون PGN یا بدون نتیجه دریافت نمی‌شوند.</li>
                </ul>
              </HelpPopover>
            </div>
            <div role="tablist" aria-label="انتخاب سرویس همگام‌سازی" className="flex gap-8">
              {(['lichess', 'chesscom'] as SyncProvider[]).map((provider) => {
                const active = selectedProvider === provider
                return (
                  <button
                    key={provider}
                    type="button"
                    role="tab"
                    id={`sync-provider-tab-${provider}`}
                    aria-selected={active}
                    aria-controls={`sync-provider-panel-${provider}`}
                    onClick={() => handleSelectProvider(provider)}
                    data-testid={`sync-provider-tab-${provider}`}
                    className={[
                      '-mb-px border-b-2 px-2 py-2 text-sm font-semibold transition',
                      active
                        ? 'border-sky-300 text-white'
                        : 'border-transparent text-slate-400 hover:text-slate-200',
                    ].join(' ')}
                  >
                    {PROVIDER_LABELS[provider]}
                  </button>
                )
              })}
            </div>
          </div>

          {/* The connection and the games it brought in are one surface: the reader
              attaches an account and immediately sees the history it filled, so they
              sit in one column and are divided by a rule rather than by a gap between
              cards. */}
          <div className="flex flex-1 flex-col gap-5 py-5">
          {/* --- lichess ---------------------------------------------------------------- */}
          <section
            id="sync-provider-panel-lichess"
            role="tabpanel"
            aria-labelledby="sync-provider-tab-lichess"
            hidden={selectedProvider !== 'lichess'}
            data-testid="sync-provider-panel-lichess"
            className="space-y-3"
          >
            {lichessLink || owner?.kind === 'account' ? null : (
              <p className="text-xs leading-6 text-slate-400">
                با دکمهٔ زیر به صفحهٔ تأیید lichess منتقل می‌شوید و آنجا وارد حسابتان می‌شوید. رمز عبور شما
                هرگز به این سایت نمی‌رسد؛ فقط یک توکن دسترسی نگه داشته می‌شود و آن هم رمزنگاری‌شده.
              </p>
            )}
            {lichessLink ? (
              <LinkedAccountCard
                link={lichessLink}
                isBusy={busyProvider === 'lichess'}
                job={activeJobs.find((entry) => entry.provider === 'lichess') ?? null}
                onAutoSyncChange={(enabled) => void handleAutoSyncChange('lichess', enabled)}
                onMergeHistoryChange={(enabled) => void handleMergeHistoryChange('lichess', enabled)}
                autoSyncAllowed={overview?.plan?.autoSync ?? true}
                onUnlink={() =>
                  void runAction('lichess', (who) => postApi(who, { action: 'unlink', provider: 'lichess' }))
                }
                onReconnect={() => void handleLinkLichess()}
                reconnectDisabled={!lichessAvailable}
              />
            ) : (
              <button
                type="button"
                onClick={() => void handleLinkLichess()}
                disabled={busyProvider !== null || !lichessAvailable}
                data-testid="sync-link-lichess-btn"
                className="flex min-h-[48px] w-full items-center justify-center rounded-[13px] border border-[#67e8f9]/40 bg-[linear-gradient(145deg,#22d3ee,#0e7490)] px-4 text-[14px] font-semibold text-slate-950 shadow-[inset_0_1px_rgba(255,255,255,0.22),0_5px_18px_rgba(8,145,178,0.35)] transition hover:-translate-y-0.5 hover:brightness-[1.12] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0 disabled:hover:brightness-100"
              >
                {lichessAvailable ? 'اتصال با lichess' : 'اتصال lichess روی این سرور فعال نیست'}
              </button>
            )}
          </section>

          {/* --- chess.com --------------------------------------------------------------- */}
          <section
            id="sync-provider-panel-chesscom"
            role="tabpanel"
            aria-labelledby="sync-provider-tab-chesscom"
            hidden={selectedProvider !== 'chesscom'}
            data-testid="sync-provider-panel-chesscom"
            className="space-y-3"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-bold text-slate-100" dir="ltr">
                chess.com
              </h2>
              <span
                className={[
                  'rounded-full px-2.5 py-1 text-xs font-bold',
                  chesscomVerified
                    ? 'bg-emerald-500/15 text-emerald-200'
                    : 'bg-amber-500/15 text-amber-200',
                ].join(' ')}
                data-testid="sync-chesscom-status"
              >
                {chesscomVerified
                  ? 'مالکیت تأییدشده'
                  : chesscomLink
                    ? 'در انتظار تأیید'
                    : 'تأیید مالکیت با کد'}
              </span>
            </div>
            <p className="text-xs leading-6 text-slate-400">
              chess.com ورود رسمی برای برنامه‌های شخص ثالث باز نمی‌کند. برای اینکه مطمئن شویم این
              پروفایل مال شماست، یک کد یکبارمصرف در فیلد عمومی Location (یا در صورت نیاز Name)
              پروفایل chess.com می‌گذارید و ما آن را دوباره می‌خوانیم. بازی‌ها عمومی‌اند و این کد
              فقط مالکیت را تأیید می‌کند.
            </p>

            {chesscomLink && chesscomVerified ? (
              <LinkedAccountCard
                link={chesscomLink}
                isBusy={busyProvider === 'chesscom'}
                job={activeJobs.find((entry) => entry.provider === 'chesscom') ?? null}
                onAutoSyncChange={(enabled) => void handleAutoSyncChange('chesscom', enabled)}
                onMergeHistoryChange={(enabled) => void handleMergeHistoryChange('chesscom', enabled)}
                autoSyncAllowed={overview?.plan?.autoSync ?? true}
                onUnlink={() =>
                  void runAction('chesscom', (who) => postApi(who, { action: 'unlink', provider: 'chesscom' }))
                }
              />
            ) : (
              <div className="space-y-3">
                {chesscomLink ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/30 bg-amber-500/5 px-3 py-2.5">
                    <p className="text-xs leading-5 text-amber-100/90">
                      حساب{' '}
                      <span dir="ltr" className="font-bold">
                        {chesscomLink.externalUsername}
                      </span>{' '}
                      متصل است اما مالکیت آن تأیید نشده؛ تا تأیید نشود بازی‌ها وارد نمی‌شوند.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        void runAction('chesscom', (who) =>
                          postApi(who, { action: 'unlink', provider: 'chesscom' })
                        )
                      }
                      disabled={busyProvider !== null}
                      data-testid="sync-unlink-btn-chesscom-inline"
                      className="rounded-lg border border-rose-400/60 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      قطع اتصال
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      value={chesscomName}
                      onChange={(event) => setChesscomName(event.target.value)}
                      placeholder="نام کاربری chess.com"
                      dir="ltr"
                      data-testid="sync-chesscom-username-input"
                      className="flex-1 rounded-xl border border-[#3A3A3A] bg-[#1A1A1A] px-3 py-3 text-sm text-slate-100 outline-none ring-cyan-400 transition focus:ring-2"
                    />
                    <button
                      type="button"
                      onClick={() => void handleStartChesscomVerification()}
                      disabled={busyProvider !== null || chesscomName.trim().length === 0}
                      data-testid="sync-link-chesscom-btn"
                      className="flex min-h-[48px] shrink-0 items-center justify-center rounded-[13px] border border-[#67e8f9]/40 bg-[linear-gradient(145deg,#22d3ee,#0e7490)] px-4 text-[14px] font-semibold text-slate-950 shadow-[inset_0_1px_rgba(255,255,255,0.22),0_5px_18px_rgba(8,145,178,0.35)] transition hover:-translate-y-0.5 hover:brightness-[1.12] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0 disabled:hover:brightness-100"
                    >
                      {busyProvider === 'chesscom' ? 'در حال بررسی...' : 'دریافت کد تأیید'}
                    </button>
                  </div>
                )}

                {chesscomChallenge ? (
                  <>
                    <ChesscomVerificationGuide code={chesscomChallenge.code} />
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <button
                        type="button"
                        onClick={() => void handleVerifyChesscom()}
                        disabled={busyProvider !== null}
                        data-testid="sync-verify-chesscom-btn"
                        className="flex-1 rounded-xl bg-cyan-400 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {busyProvider === 'chesscom' ? 'در حال تأیید...' : 'کد را ذخیره کردم، تأیید کن'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleStartChesscomVerification()}
                        disabled={busyProvider !== null}
                        data-testid="sync-restart-chesscom-btn"
                        className="rounded-xl border border-[#3A3A3A] px-4 py-3 text-sm font-semibold text-slate-200 transition hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        کد تازه
                      </button>
                    </div>
                  </>
                ) : chesscomLink ? (
                  <button
                    type="button"
                    onClick={() => void handleStartChesscomVerification()}
                    disabled={busyProvider !== null}
                    data-testid="sync-verify-chesscom-start-btn"
                    className="w-full rounded-xl bg-cyan-400 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {busyProvider === 'chesscom' ? 'در حال بررسی...' : 'دریافت کد تأیید مالکیت'}
                  </button>
                ) : null}
              </div>
            )}
          </section>

          {/* --- imported history -------------------------------------------------------- */}
          {isProviderLinked ? (
            <section
              ref={gamesSectionRef}
              className="space-y-3 border-t border-[#3A3A3A] pt-5"
            >
              <div className="rounded-lg border border-[#3A3A3A] bg-[#1E1E1E]">
                <div className="flex items-stretch justify-between border-b border-[#3A3A3A]">
                  <span className="-mb-px border-b-2 border-sky-300 px-4 py-2 text-sm font-semibold text-white">
                    {totalGames > 0 ? `بازی‌ها (${String(totalGames)})` : 'بازی‌ها'}
                  </span>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setResultMenuOpen((open) => !open)}
                      data-testid="sync-result-filter"
                      className="flex h-full items-center gap-1.5 rounded-se-lg bg-[#1E1E1E] px-4 py-2 text-xs font-semibold text-[#f0f0f0] transition hover:bg-[#2b2b2b] focus:outline-none"
                    >
                      {resultFilterLabel}
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        className={`h-3 w-3 text-[#8A8A8A] transition-transform ${
                          resultMenuOpen ? 'rotate-180' : ''
                        }`}
                      >
                        <path fill="currentColor" d="M12 15.4 6.6 10h10.8L12 15.4z" />
                      </svg>
                    </button>
                    {resultMenuOpen ? (
                      <>
                        <button
                          type="button"
                          aria-hidden="true"
                          tabIndex={-1}
                          className="fixed inset-0 z-50 cursor-default"
                          onClick={() => setResultMenuOpen(false)}
                        />
                        <div
                          className="absolute end-0 top-full z-50 mt-1.5 w-max max-w-[calc(100vw-1.5rem)] min-w-[180px] rounded-lg border border-[#3A3A3A] bg-[#1E1E1E] p-1 shadow-lg shadow-black/50"
                          data-testid="sync-result-filter-sheet"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setResultFilter('')
                              setPage(0)
                              setResultMenuOpen(false)
                            }}
                            data-testid="sync-result-filter-all"
                            className={`block w-full rounded-md px-3 py-1.5 text-right text-xs font-semibold transition ${
                              resultFilter === ''
                                ? 'bg-[#333333] text-white'
                                : 'text-[#b3b3b3] hover:bg-[#333333]/60'
                            }`}
                          >
                            همه
                          </button>
                          <span className="block px-3 pt-1.5 text-[10px] font-bold text-[#8A8A8A]">
                            نتیجه
                          </span>
                          {(['win', 'loss', 'draw'] as const).map((value) => (
                            <button
                              key={value}
                              type="button"
                              onClick={() => {
                                setResultFilter(value)
                                setPage(0)
                                setResultMenuOpen(false)
                              }}
                              data-testid={`sync-result-filter-${value}`}
                              className={`block w-full rounded-md px-3 py-1.5 text-right text-xs font-semibold transition ${
                                resultFilter === value
                                  ? 'bg-[#333333] text-white'
                                  : 'text-[#b3b3b3] hover:bg-[#333333]/60'
                              }`}
                            >
                              {RESULT_LABELS[value]}
                            </button>
                          ))}
                        </div>
                      </>
                    ) : null}
                  </div>
                </div>

                {isLoadingGames ? (
                  <p className="px-3 py-6 text-center text-sm text-slate-400">
                    در حال بارگذاری بازی‌ها...
                  </p>
                ) : games.length === 0 ? (
                  <p className="px-3 py-6 text-center text-sm text-slate-400">
                    هنوز بازی‌ای وارد نشده است. پس از اتصال حساب، بازی‌ها بر اساس طرح شما
                    به‌صورت خودکار دریافت می‌شود.
                  </p>
                ) : (
                  <ul
                    className="overflow-hidden rounded-b-lg"
                    data-testid="sync-games-list"
                  >
                    {owner
                      ? games.map((game) => (
                          <SyncGameRow
                            key={game.externalGameId}
                            game={game}
                            owner={owner}
                          />
                        ))
                      : null}
                  </ul>
                )}
              </div>

              {totalGames > PAGE_SIZE ? (
                <nav
                  className="flex flex-wrap items-center justify-center gap-1.5"
                  aria-label="صفحه‌بندی تاریخچه"
                  data-testid="sync-pagination"
                >
                  <button
                    type="button"
                    onClick={() => goToPage(Math.max(0, page - 1))}
                    disabled={page === 0}
                    data-testid="sync-page-prev"
                    className="rounded-lg border border-[#3A3A3A] px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    قبلی
                  </button>
                  {paginationItems(page + 1, Math.ceil(totalGames / PAGE_SIZE)).map((item, index) =>
                    item === 'gap' ? (
                      <span key={`gap-${index}`} className="px-1 text-xs text-slate-500">
                        …
                      </span>
                    ) : (
                      <button
                        key={item}
                        type="button"
                        onClick={() => goToPage(item - 1)}
                        aria-current={item === page + 1 ? 'page' : undefined}
                        data-testid={`sync-page-number-${item}`}
                        className={[
                          'min-w-[2rem] rounded-lg border px-2 py-1.5 text-xs font-semibold transition',
                          item === page + 1
                            ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                            : 'border-[#3A3A3A] text-slate-300 hover:bg-[#333333]',
                        ].join(' ')}
                      >
                        {toPersianDigits(String(item))}
                      </button>
                    ),
                  )}
                  <button
                    type="button"
                    onClick={() => goToPage(page + 1)}
                    disabled={(page + 1) * PAGE_SIZE >= totalGames}
                    data-testid="sync-page-next"
                    className="rounded-lg border border-[#3A3A3A] px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    بعدی
                  </button>
                </nav>
              ) : null}
            </section>
          ) : null}
          </div>
        </div>
      </div>
      {upgradeReason ? (
        <SyncUpgradeDialog
          reason={upgradeReason}
          onClose={() => setUpgradeReason(null)}
        />
      ) : null}
    </div>
  )
}