'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { PROFILE_USERNAME_STORAGE_KEY } from '@/lib/profile/constants'
import { formatRelativeTime, toPersianDigits } from '@/lib/news/format'
import type {
  ImportSummary,
  ImportedGame,
  LinkedAccount,
  SyncProvider,
  TimeClass,
} from '@/lib/sync/types'
import { MobileTabBar } from "@/components/home/mobile-tab-bar"

/**
 * The sync screen: attach a chess.com or lichess profile, and bring its games in.
 *
 * A page of its own rather than another section of the home shell, for the reason the news
 * page is: this is somewhere to go, with its own address, and the round trip to lichess
 * for a login has to come back to a specific screen with a message on it. The layout is
 * the one the rest of the site uses — the same colours, the same card shapes, a way back to
 * the home screen — so this is not the one page in the app that navigates somewhere else.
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
  const storedName = localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim().toLowerCase() ?? ''
  if (/^[a-z0-9_]{3,24}$/.test(storedName)) {
    return { username: storedName, kind: 'account' }
  }

  let guest = localStorage.getItem(GUEST_OWNER_STORAGE_KEY)?.trim() ?? ''
  if (!/^guest-[a-z0-9]{8,32}$/.test(guest)) {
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
): Promise<{ error?: { message?: string } } & Record<string, unknown>> {
  const response = await fetch('/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ ...body, owner: owner.username, ownerKind: owner.kind }),
  })
  const payload = (await response.json().catch(() => ({}))) as {
    error?: { message?: string }
  } & Record<string, unknown>
  if (!response.ok) {
    throw new Error(payload.error?.message ?? 'درخواست ناموفق بود.')
  }
  return payload
}

interface Overview {
  links: LinkedAccount[]
  capabilities: {
    lichess: { available: boolean; clientId: string }
    chesscom: { available: boolean }
  }
  defaults: { importGames: number }
}

/** The name of each speed in Persian, and the same colours the time-control tiles use. */
const TIME_CLASS_LABELS: Record<TimeClass, string> = {
  bullet: 'بولت',
  blitz: 'بلیتز',
  rapid: 'رپید',
  classical: 'کلاسیک',
  correspondence: 'مکاتبه‌ای',
  daily: 'روزانه',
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

/** The colour each outcome is written in, matching the dots used elsewhere in the app. */
const RESULT_CLASSES: Record<ImportedGame['result'], string> = {
  win: 'bg-emerald-500/15 text-emerald-200 border-emerald-400/40',
  loss: 'bg-rose-500/15 text-rose-200 border-rose-400/40',
  draw: 'bg-slate-500/15 text-slate-300 border-slate-400/30',
  unknown: 'bg-slate-800 text-slate-400 border-slate-700',
}

/** How many games one import may be asked for, and what each choice costs the reader. */
const IMPORT_SIZES = [
  { value: 100, label: '۱۰۰ بازی' },
  { value: 200, label: '۲۰۰ بازی' },
  { value: 500, label: '۵۰۰ بازی' },
]

const PAGE_SIZE = 25

/**
 * What the address says when the reader comes back from lichess.
 *
 * Read once on mount and then cleared, so a refresh does not replay an old success
 * message next to a link that has since been removed.
 */
function useReturnMessage(): string | null {
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const linked = params.get('linked')
    if (!linked) return

    if (linked === 'lichess') {
      setMessage('حساب lichess با موفقیت متصل شد.')
    } else if (linked === 'denied') {
      setMessage('اتصال به lichess لغو شد.')
    } else {
      setMessage('اتصال به lichess ناموفق بود. دوباره تلاش کنید.')
    }

    // Cleared rather than left in the address, so the message belongs to this visit and
    // not to every one after it.
    window.history.replaceState({}, '', window.location.pathname)
  }, [])

  return message
}

/** One attached profile, with everything the reader can do to it. */
function LinkedAccountCard({
  link,
  isBusy,
  importSize,
  onImportSizeChange,
  onRefresh,
  onImport,
  onUnlink,
}: {
  link: LinkedAccount
  isBusy: boolean
  importSize: number
  onImportSizeChange: (value: number) => void
  onRefresh: () => void
  onImport: () => void
  onUnlink: () => void
}) {
  const ratings = useMemo(
    () =>
      (Object.entries(link.ratings) as Array<[TimeClass, LinkedAccount['ratings'][TimeClass]]>).filter(
        (entry): entry is [TimeClass, NonNullable<LinkedAccount['ratings'][TimeClass]>] =>
          Boolean(entry[1])
      ),
    [link.ratings]
  )

  return (
    <section
      className="space-y-4 rounded-2xl border border-slate-700 bg-slate-900/70 p-5"
      data-testid={`sync-linked-${link.provider}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          {link.profile.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={link.profile.avatarUrl}
              alt=""
              width={48}
              height={48}
              className="h-12 w-12 rounded-full border border-slate-700 object-cover"
            />
          ) : (
            <span className="flex h-12 w-12 items-center justify-center rounded-full border border-slate-700 bg-slate-800 text-lg font-bold text-slate-400">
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
            <p className="text-xs text-slate-400">{PROVIDER_LABELS[link.provider]}</p>
          </div>
        </div>
        <span
          className={[
            'shrink-0 rounded-full px-2.5 py-1 text-xs font-bold',
            link.verified
              ? 'bg-emerald-500/15 text-emerald-200'
              : 'bg-amber-500/15 text-amber-200',
          ].join(' ')}
          data-testid={`sync-verification-${link.provider}`}
        >
          {link.verified ? 'تأیید‌شده با ورود به lichess' : 'تأییدنشده'}
        </span>
      </div>

      {ratings.length > 0 ? (
        <div
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          data-testid={`sync-ratings-${link.provider}`}
        >
          {ratings.map(([timeClass, rating]) => (
            <div
              key={timeClass}
              className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2"
            >
              <p className="text-xs text-slate-400">{TIME_CLASS_LABELS[timeClass]}</p>
              <p className="text-lg font-bold text-slate-100" dir="ltr">
                {toPersianDigits(String(rating.rating))}
              </p>
              <p className="text-xs text-slate-500" dir="ltr">
                {rating.record.win}W / {rating.record.loss}L / {rating.record.draw}D
              </p>
            </div>
          ))}
        </div>
      ) : null}

      <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
        <p>
          بازی‌های وارد‌شده:{' '}
          <span className="font-bold text-slate-200" data-testid={`sync-imported-count-${link.provider}`}>
            {toPersianDigits(String(link.importedGameCount))}
          </span>
        </p>
        {link.totalGames !== null ? (
          <p>
            کل بازی‌های ثبت‌شده در {PROVIDER_LABELS[link.provider]}:{' '}
            <span className="font-bold text-slate-200">{toPersianDigits(String(link.totalGames))}</span>
          </p>
        ) : null}
        <p>آخرین همگام‌سازی: {formatRelativeTime(link.lastImportedAt ?? link.lastSyncedAt)}</p>
        {link.lastSyncError ? (
          <p className="text-rose-300" data-testid={`sync-error-${link.provider}`}>
            آخرین خطا: {link.lastSyncError}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <label className="block space-y-1">
          <span className="text-xs text-slate-400">چند بازی وارد شود؟</span>
          <select
            value={importSize}
            onChange={(event) => onImportSizeChange(Number(event.target.value))}
            data-testid={`sync-import-size-${link.provider}`}
            className="w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none ring-cyan-400 transition focus:ring-2"
          >
            {IMPORT_SIZES.map((size) => (
              <option key={size.value} value={size.value}>
                {size.label}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs leading-5 text-slate-500">
          تاریخچه به‌صورت عمومی از API خود {PROVIDER_LABELS[link.provider]} خوانده می‌شود. اجرای دوباره
          بازی‌های موجود را به‌روز می‌کند و تکراری نمی‌سازد.
        </p>
        <p className="text-xs leading-5 text-slate-500">
          از هر بازی نتیجه، اپنینگ، دقت و ریتینگ‌ها نگه داشته می‌شود، نه متن حرکت‌ها. هر دو سایت بدون
          ورود هم بازی‌ها را منتشر می‌کنند، پس اگر روزی لازم شد متن دوباره از خودشان خوانده می‌شود و
          نگه‌داشتن آن برای هر بازی سه برابر بیشتر از کل بقیهٔ اطلاعات جا می‌گیرد.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onImport}
            disabled={isBusy}
            data-testid={`sync-import-btn-${link.provider}`}
            className="flex-1 rounded-lg bg-cyan-400 px-3 py-2 text-sm font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isBusy ? 'در حال دریافت...' : 'همگام‌سازی بازی‌ها'}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isBusy}
            data-testid={`sync-refresh-btn-${link.provider}`}
            className="rounded-lg border border-slate-600 px-3 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            به‌روزرسانی
          </button>
          <button
            type="button"
            onClick={onUnlink}
            disabled={isBusy}
            data-testid={`sync-unlink-btn-${link.provider}`}
            className="rounded-lg border border-rose-400/60 px-3 py-2 text-sm font-semibold text-rose-200 transition hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-60"
          >
            قطع اتصال
          </button>
        </div>
      </div>
    </section>
  )
}

/** One imported game, as a row in the history. */
function GameRow({ game }: { game: ImportedGame }) {
  return (
    <li
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5"
      data-testid={`sync-game-${game.externalGameId}`}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-100">
          <span
            className={[
              'rounded-md border px-2 py-0.5 text-xs font-bold',
              RESULT_CLASSES[game.result],
            ].join(' ')}
          >
            {RESULT_LABELS[game.result]}
          </span>
          <span className="truncate" dir="ltr">
            {game.ownerColor === 'black' ? '♟ ' : '♙ '}
            {game.opponentUsername ?? 'نامشخص'}
          </span>
          {game.opponentRating ? (
            <span className="text-xs font-normal text-slate-400" dir="ltr">
              {game.ownerRating ?? '—'} / {game.opponentRating}
            </span>
          ) : null}
        </p>
        <p className="truncate text-xs text-slate-500" dir="ltr">
          {game.eco ? `${game.eco} · ` : ''}
          {game.opening ?? game.timeControl ?? '—'}
        </p>
      </div>
      <div className="flex items-center gap-3 text-xs text-slate-400">
        {game.accuracy ? (
          <span className="font-bold text-cyan-300" title="دقت">
            {toPersianDigits(game.accuracy.toFixed(1))}%
          </span>
        ) : null}
        {game.timeClass ? (
          <span className="rounded bg-slate-800 px-2 py-0.5">{TIME_CLASS_LABELS[game.timeClass]}</span>
        ) : null}
        {game.rated === false ? <span className="text-slate-600">غیررتبه‌ای</span> : null}
        <span>{formatRelativeTime(game.playedAt)}</span>
        {game.url ? (
          <a
            href={game.url}
            target="_blank"
            rel="noreferrer noopener"
            className="rounded border border-slate-700 px-2 py-0.5 text-slate-300 transition hover:border-cyan-400/50 hover:text-cyan-200"
          >
            مشاهده
          </a>
        ) : null}
      </div>
    </li>
  )
}

export function SyncPage() {
  const [owner, setOwner] = useState<Owner | null>(null)
  const [overview, setOverview] = useState<Overview | null>(null)
  const [chesscomName, setChesscomName] = useState('')
  const [busyProvider, setBusyProvider] = useState<SyncProvider | null>(null)
  const [importSize, setImportSize] = useState(200)
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  const returnMessage = useReturnMessage()

  const [selectedProvider, setSelectedProvider] = useState<SyncProvider>('lichess')
  const [games, setGames] = useState<ImportedGame[]>([])
  const [totalGames, setTotalGames] = useState(0)
  const [openings, setOpenings] = useState<Array<{ eco: string | null; opening: string | null; count: number }>>([])
  const [page, setPage] = useState(0)
  const [resultFilter, setResultFilter] = useState<string>('')
  const [ecoFilter, setEcoFilter] = useState<string>('')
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
    setImportSize((current) => current || data.defaults.importGames)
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
        if (ecoFilter) query.set('eco', ecoFilter)

        const data = await readApi<{
          games: ImportedGame[]
          total: number
          openings: Array<{ eco: string | null; opening: string | null; count: number }>
        }>(`/api/sync/games?${query.toString()}`, who)

        setGames(data.games)
        setTotalGames(data.total)
        setOpenings(data.openings)
      } catch (cause: unknown) {
        setGames([])
        setTotalGames(0)
        setError(cause instanceof Error ? cause.message : 'خواندن بازی‌ها ممکن نشد.')
      } finally {
        setIsLoadingGames(false)
      }
    },
    [resultFilter, ecoFilter]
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

  /**
   * Whether the selected platform is connected.
   *
   * Read from the overview rather than assumed, and it gates the game list below. Without
   * it the list asked for games on every visit — including the first, before anything has
   * been connected — and answered itself with "this account is not connected", which is
   * what the reader was told while sitting on a page whose whole job was to offer to
   * connect one. Not being connected yet is the normal state of this screen, not a fault.
   */
  const isProviderLinked = selectedLink !== null

  // Re-read whenever the filters or the page change, so the list is always the answer to
  // the question currently on screen rather than to the one that was on it last.
  useEffect(() => {
    if (!owner) return
    if (!isProviderLinked) {
      setGames([])
      setTotalGames(0)
      setOpenings([])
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
      setSummary(null)
      try {
        await action(owner)
        await loadOverview(owner)
        await loadGames(owner, provider, 0)
        setPage(0)
      } catch (cause: unknown) {
        setError(cause instanceof Error ? cause.message : 'انجام عملیات ممکن نشد.')
      } finally {
        setBusyProvider(null)
      }
    },
    [owner, loadOverview, loadGames]
  )

  const handleLinkChesscom = () => {
    void runAction('chesscom', (who) => postApi(who, { action: 'link-chesscom', username: chesscomName }))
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
      const payload = await postApi(owner, { action: 'lichess-authorize' })
      const url = String(payload.authorizationUrl ?? '')
      if (!url) throw new Error('آدرس اتصال ساخته نشد.')
      window.location.href = url
    } catch (cause: unknown) {
      setBusyProvider(null)
      setError(cause instanceof Error ? cause.message : 'اتصال به lichess ممکن نشد.')
    }
  }

  const handleImport = (provider: SyncProvider) => {
    void runAction(provider, async (who) => {
      const payload = await postApi(who, {
        action: 'import',
        provider,
        maxGames: importSize,
      })
      setSummary((payload.summary as ImportSummary | undefined) ?? null)
    })
  }

  return (
    <main className="flex min-h-screen flex-col bg-[#080D1E] text-slate-100" data-testid="sync-page">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 py-6 sm:py-8">
        <header className="flex items-center justify-between gap-3">
          <Link
            href="/"
            data-testid="sync-back-btn"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-4 w-4"
            >
              <path d="M9 6l6 6-6 6" />
            </svg>
            خانه
          </Link>
          <h1 className="text-lg font-bold text-slate-100">همگام سازی</h1>
        </header>

        <p className="text-sm leading-7 text-slate-400">
          حساب خود را در chess.com یا lichess وصل کنید تا ریتینگ‌ها و تاریخچه بازی‌هایتان از API عمومی
          همان سرویس خوانده و اینجا ذخیره شود. هیچ چیز از سایت آن‌ها خراشیده نمی‌شود؛ همه‌چیز از
          اندپوینت‌های رسمی و عمومی خوانده می‌شود.
        </p>

        {returnMessage ? (
          <p className="rounded-lg bg-cyan-500/10 px-4 py-3 text-center text-sm text-cyan-100">
            {returnMessage}
          </p>
        ) : null}
        {error ? (
          <p className="rounded-lg bg-rose-500/10 px-4 py-3 text-center text-sm text-rose-200">
            {error}
          </p>
        ) : null}
        {summary ? (
          <p
            className="rounded-lg bg-emerald-500/10 px-4 py-3 text-center text-sm text-emerald-200"
            data-testid="sync-summary"
          >
            {toPersianDigits(String(summary.stored))} بازی خوانده شد — {toPersianDigits(String(summary.inserted))} جدید و{' '}
            {toPersianDigits(String(summary.updated))} به‌روزشده
            {summary.skipped > 0
              ? `، ${toPersianDigits(String(summary.skipped))} بازی خارج از چرخهٔ استاندارد کنار گذاشته شد`
              : ''}
            .
          </p>
        ) : null}

        {/* --- lichess ---------------------------------------------------------------- */}
        <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-100" dir="ltr">
              lichess.org
            </h2>
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-bold text-emerald-200">
              ورود رسمی (OAuth)
            </span>
          </div>
          <p className="text-xs leading-6 text-slate-400">
            با دکمهٔ زیر به صفحهٔ تأیید lichess منتقل می‌شوید و آنجا وارد حسابتان می‌شوید. رمز عبور شما
            هرگز به این سایت نمی‌رسد؛ فقط یک توکن دسترسی نگه داشته می‌شود و آن هم رمزنگاری‌شده.
          </p>
          {lichessLink ? (
            <LinkedAccountCard
              link={lichessLink}
              isBusy={busyProvider === 'lichess'}
              importSize={importSize}
              onImportSizeChange={setImportSize}
              onRefresh={() =>
                void runAction('lichess', (who) => postApi(who, { action: 'refresh', provider: 'lichess' }))
              }
              onImport={() => handleImport('lichess')}
              onUnlink={() =>
                void runAction('lichess', (who) => postApi(who, { action: 'unlink', provider: 'lichess' }))
              }
            />
          ) : (
            <button
              type="button"
              onClick={() => void handleLinkLichess()}
              disabled={busyProvider !== null || !lichessAvailable}
              data-testid="sync-link-lichess-btn"
              className="w-full rounded-xl bg-cyan-400 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {lichessAvailable ? 'اتصال با lichess' : 'اتصال lichess روی این سرور فعال نیست'}
            </button>
          )}
        </section>

        {/* --- chess.com --------------------------------------------------------------- */}
        <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-900/70 p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-100" dir="ltr">
              chess.com
            </h2>
            <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-200">
              فقط نام کاربری
            </span>
          </div>
          <p className="text-xs leading-6 text-slate-400">
            chess.com برای برنامه‌های ثالث‌party ورود رسمی باز نمی‌کند، بنابراین مالکیت با ورود به سایت
            قابل اثبات نیست. نام کاربری‌تان را بنویسید تا همان پروفایل عمومی خوانده شود.
          </p>
          {chesscomLink ? (
            <LinkedAccountCard
              link={chesscomLink}
              isBusy={busyProvider === 'chesscom'}
              importSize={importSize}
              onImportSizeChange={setImportSize}
              onRefresh={() =>
                void runAction('chesscom', (who) => postApi(who, { action: 'refresh', provider: 'chesscom' }))
              }
              onImport={() => handleImport('chesscom')}
              onUnlink={() =>
                void runAction('chesscom', (who) => postApi(who, { action: 'unlink', provider: 'chesscom' }))
              }
            />
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={chesscomName}
                onChange={(event) => setChesscomName(event.target.value)}
                placeholder="نام کاربری chess.com"
                dir="ltr"
                data-testid="sync-chesscom-username-input"
                className="flex-1 rounded-xl border border-slate-600 bg-slate-950 px-3 py-3 text-sm text-slate-100 outline-none ring-cyan-400 transition focus:ring-2"
              />
              <button
                type="button"
                onClick={handleLinkChesscom}
                disabled={busyProvider !== null || chesscomName.trim().length === 0}
                data-testid="sync-link-chesscom-btn"
                className="rounded-xl bg-cyan-400 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busyProvider === 'chesscom' ? 'در حال بررسی...' : 'اتصال'}
              </button>
            </div>
          )}
        </section>

        {/* --- imported history -------------------------------------------------------- */}
        {selectedLink ? (
          <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-900/70 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-bold text-slate-100">تاریخچهٔ وارد‌شده</h2>
              <div className="flex rounded-lg bg-slate-900/80 p-1">
                {(['lichess', 'chesscom'] as SyncProvider[]).map((provider) => (
                  <button
                    key={provider}
                    type="button"
                    onClick={() => handleSelectProvider(provider)}
                    data-testid={`sync-tab-${provider}`}
                    className={[
                      'rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                      selectedProvider === provider ? 'bg-cyan-400 text-slate-950' : 'text-slate-300 hover:bg-slate-800',
                    ].join(' ')}
                  >
                    {PROVIDER_LABELS[provider]}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(['all', 'win', 'loss', 'draw'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setResultFilter(value === 'all' ? '' : value)
                    setPage(0)
                  }}
                  data-testid={`sync-result-filter-${value}`}
                  className={[
                    'rounded-full border px-3 py-1 text-xs font-semibold transition',
                    resultFilter === (value === 'all' ? '' : value)
                      ? 'border-cyan-400 bg-cyan-500/10 text-cyan-200'
                      : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200',
                  ].join(' ')}
                >
                  {value === 'all' ? 'همه' : RESULT_LABELS[value]}
                </button>
              ))}
              {ecoFilter ? (
                <button
                  type="button"
                  onClick={() => {
                    setEcoFilter('')
                    setPage(0)
                  }}
                  data-testid="sync-eco-filter-clear"
                  className="rounded-full border border-cyan-400 bg-cyan-500/10 px-3 py-1 text-xs font-semibold text-cyan-200"
                >
                  {ecoFilter} ×
                </button>
              ) : null}
            </div>

            {openings.length > 0 ? (
              <div className="flex flex-wrap gap-1.5" data-testid="sync-openings">
                {openings.map((entry) => {
                  const key = entry.eco ?? entry.opening ?? ''
                  if (!key) return null
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setEcoFilter(entry.eco ?? '')
                        setPage(0)
                      }}
                      title={entry.opening ?? entry.eco ?? ''}
                      data-testid={`sync-opening-${key}`}
                      className={[
                        'rounded bg-slate-800/70 px-2 py-1 text-xs font-semibold text-slate-300 transition hover:bg-slate-800',
                        ecoFilter === (entry.eco ?? '') ? 'bg-cyan-500/20 text-cyan-200' : '',
                      ].join(' ')}
                      dir="ltr"
                    >
                      {entry.eco ?? entry.opening} · {toPersianDigits(String(entry.count))}
                    </button>
                  )
                })}
              </div>
            ) : null}

            {isLoadingGames ? (
              <p className="rounded-xl border border-slate-700 bg-slate-950/55 px-3 py-6 text-center text-sm text-slate-400">
                در حال بارگذاری بازی‌ها...
              </p>
            ) : games.length === 0 ? (
              <p className="rounded-xl border border-slate-700 bg-slate-950/55 px-3 py-6 text-center text-sm text-slate-400">
                هنوز بازی‌ای وارد نشده است. دکمهٔ «همگام‌سازی بازی‌ها» را بزنید.
              </p>
            ) : (
              <ul className="space-y-2" data-testid="sync-games-list">
                {games.map((game) => (
                  <GameRow key={game.externalGameId} game={game} />
                ))}
              </ul>
            )}

            {totalGames > PAGE_SIZE ? (
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.max(0, current - 1))}
                  disabled={page === 0}
                  data-testid="sync-page-prev"
                  className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  قبلی
                </button>
                <span className="text-xs text-slate-400">
                  {toPersianDigits(String(page * PAGE_SIZE + 1))} تا{' '}
                  {toPersianDigits(String(Math.min(totalGames, (page + 1) * PAGE_SIZE)))} از{' '}
                  {toPersianDigits(String(totalGames))}
                </span>
                <button
                  type="button"
                  onClick={() => setPage((current) => current + 1)}
                  disabled={(page + 1) * PAGE_SIZE >= totalGames}
                  data-testid="sync-page-next"
                  className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  بعدی
                </button>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
      <MobileTabBar activeTab="home" />
    </main>
  )
}