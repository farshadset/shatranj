'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import Link from 'next/link'
import { getClientId } from '@/lib/chess/client'
import { formatRelativeTime, toPersianDigits } from '@/lib/news/format'
import {
  GUEST_OWNER_PATTERN,
  PROFILE_USERNAME_STORAGE_KEY,
  isStoredUsername,
  normalizeUsername,
} from '@/lib/profile/constants'
import { paginationItems } from '@/lib/sync/pagination'
import type { HistoryEntry, HistorySource, HistoryTotals } from '@/lib/history/types'
import type { SyncProvider } from '@/lib/sync/types'

/**
 * Everything the reader has played, on every board, in one list.
 *
 * The point of the panel is that the reader should not have to know which board a game was
 * on to find it. The games here and the games on chess.com and lichess are interleaved by
 * date, each row saying where it came from, and the totals beside the filters say how
 * much is on each.
 *
 * What is shown is what has been read already, and a linked platform that has gone past
 * its import age catches itself up rather than asking to: the same catch-up the history
 * table used to offer as a banner, run quietly and only when this panel is on screen.
 */

const GUEST_OWNER_STORAGE_KEY = 'chess-sync-guest-owner'

interface Owner {
  username: string
  kind: 'account' | 'guest'
}

/** The same guest key the sync screen keeps, so both read one history. */
function readOwner(): Owner | null {
  const storedName = normalizeUsername(
    localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY) ?? '',
  )
  if (isStoredUsername(storedName)) {
    return { username: storedName, kind: 'account' }
  }

  let guest = localStorage.getItem(GUEST_OWNER_STORAGE_KEY)?.trim() ?? ''
  if (!GUEST_OWNER_PATTERN.test(guest)) return null
  return { username: guest, kind: 'guest' }
}

const SOURCE_LABELS: Record<HistorySource, string> = {
  site: 'این سایت',
  lichess: 'lichess',
  chesscom: 'chess.com',
}

const SOURCE_BADGES: Record<HistorySource, string> = {
  site: 'bg-[#333333] text-[#f0f0f0]',
  lichess: 'bg-slate-400/15 text-slate-200',
  chesscom: 'bg-amber-400/15 text-amber-200',
}

const RESULT_LABELS: Record<HistoryEntry['result'], string> = {
  win: 'برد',
  loss: 'باخت',
  draw: 'مساوی',
  unknown: '—',
}

const RESULT_CLASSES: Record<HistoryEntry['result'], string> = {
  win: 'bg-emerald-500/15 text-emerald-200 border-emerald-400/40',
  loss: 'bg-rose-500/15 text-rose-200 border-rose-400/40',
  draw: 'bg-slate-500/15 text-slate-300 border-slate-400/30',
  unknown: 'bg-[#333333] text-[#b3b3b3] border-[#3A3A3A]',
}

const TIME_CLASS_LABELS: Record<string, string> = {
  bullet: 'بولت',
  blitz: 'بلیتز',
  rapid: 'رپید',
  classical: 'کلاسیک',
  correspondence: 'مکاتبه‌ای',
  daily: 'روزانه',
}

const PAGE_SIZE = 15

/**
 * The minimum gap between this browser asking one platform to catch itself up.
 *
 * The staleness the server reports turns over only when an import has actually landed,
 * so in the normal cycle this cooldown never binds — it exists for the failure case,
 * where a catch-up comes back empty or the read that follows still says "stale". Without
 * it, a platform that was briefly unreachable would be asked again on every reload
 * while the reader was watching the list.
 */
const AUTO_CATCH_UP_COOLDOWN_MS = 10 * 60 * 1000
const AUTO_CATCH_UP_STORAGE_KEY = 'chill-history-auto-catchup'

function autoCatchUpStorageKey(owner: Owner, provider: SyncProvider): string {
  return `${AUTO_CATCH_UP_STORAGE_KEY}:${owner.username}:${provider}`
}

/**
 * Where the viewer's own copy of a game lives.
 *
 * The date rides along because chess.com publishes no endpoint for a single game — the
 * smallest unit is a month's archive — so the loader has to be told which month to ask for.
 * It is a hint, not the game's date of record: the server only uses it to choose the
 * archive and re-reads the real date out of what comes back.
 */
function viewerHref(entry: HistoryEntry): string {
  const query = entry.playedAt ? `?playedAt=${encodeURIComponent(entry.playedAt)}` : ''
  return `/game/${entry.source}/${encodeURIComponent(entry.id)}${query}`
}

interface HistoryResponse {
  entries: HistoryEntry[]
  totals: HistoryTotals
  staleness: Array<{ provider: SyncProvider; lastImportedAt: string | null; stale: boolean }>
  error?: { message?: string }
}

export function MyGamesPanel() {
  const [owner, setOwner] = useState<Owner | null>(null)
  const [data, setData] = useState<HistoryResponse | null>(null)
  const [source, setSource] = useState<HistorySource | 'all'>('all')
  const [result, setResult] = useState<string>('')
  const [page, setPage] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  /** The catch-ups this tab has already sent, so a re-render cannot send them twice. */
  const pendingCatchUps = useRef<Set<SyncProvider>>(new Set())

  useEffect(() => {
    setOwner(readOwner())
  }, [])

  const load = useCallback(
    async (who: Owner, nextPage: number, nextSource: HistorySource | 'all', nextResult: string) => {
      setIsLoading(true)
      setError(null)
      try {
        const query = new URLSearchParams({
          owner: who.username,
          ownerKind: who.kind,
          limit: String(PAGE_SIZE),
          offset: String(nextPage * PAGE_SIZE),
        })
        // The browser key is a guest's identity; an account reads only its own games.
        if (who.kind === 'guest') query.set('clientId', getClientId())
        if (nextSource !== 'all') query.set('source', nextSource)
        if (nextResult) query.set('result', nextResult)

        const response = await fetch(`/api/history?${query.toString()}`, { cache: 'no-store' })
        const payload = (await response.json().catch(() => ({}))) as HistoryResponse
        if (!response.ok) {
          throw new Error(payload.error?.message ?? 'خواندن تاریخچه ممکن نشد.')
        }
        setData(payload)
      } catch (cause: unknown) {
        setError(cause instanceof Error ? cause.message : 'خواندن تاریخچه ممکن نشد.')
      } finally {
        setIsLoading(false)
      }
    },
    []
  )

  useEffect(() => {
    if (!owner) return
    void load(owner, page, source, result)
  }, [owner, page, source, result, load])

  /**
   * Brings one stale platform up to date, quietly, while its list is on screen.
   *
   * Nobody presses a button for this any more. The server says which link has gone
   * past its import age, the rows here say nothing has changed on this website, and
   * what is missed lives on the provider's board: so this asks the server's own
   * catch-up action to read the few new games, then re-reads the list. A panel the
   * reader is not looking at never spends a provider's bandwidth — the trigger is
   * this list's response saying a link is stale, not the clock.
   */
  const autoCatchUp = useCallback(
    (who: Owner, provider: SyncProvider) => {
      if (pendingCatchUps.current.has(provider)) return
      const storageKey = autoCatchUpStorageKey(who, provider)
      const last = Number(window.localStorage.getItem(storageKey) ?? 0)
      if (Number.isFinite(last) && Date.now() - last < AUTO_CATCH_UP_COOLDOWN_MS) return
      // Written before the request, so an import that fails still waits its next
      // window rather than being read again at every reload until it succeeds.
      window.localStorage.setItem(storageKey, String(Date.now()))
      pendingCatchUps.current.add(provider)
      void (async () => {
        try {
          await fetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'catch-up',
              provider,
              owner: who.username,
              ownerKind: who.kind,
            }),
          })
          // The list may hold newer rows now; the page that is being read is
          // re-read as it is, rather than jumping the reader to page one.
          await load(who, page, source, result)
        } catch (cause: unknown) {
          // Logged, not shown: the list on screen is a day short at worst, and a
          // failure banner here would read as the history being broken when the
          // honest state is that it is a few games behind.
          console.warn('[history] auto catch-up failed for', provider, cause)
        } finally {
          pendingCatchUps.current.delete(provider)
        }
      })()
    },
    [load, page, source, result]
  )
  const staleProviders = useMemo(
    () => (data?.staleness ?? []).filter((entry) => entry.stale),
    [data]
  )

  /**
   * The trigger: whatever the list says is stale is asked to catch up, once each.
   * Re-runs of this effect re-enter `autoCatchUp`'s guards, which is what makes it
   * safe to leave wired to every dependency the list reads.
   */
  useEffect(() => {
    if (!owner || staleProviders.length === 0) return
    for (const stale of staleProviders) {
      autoCatchUp(owner, stale.provider)
    }
  }, [owner, staleProviders, autoCatchUp])

  const total = data?.totals.all ?? 0
  const shown = data?.entries.length ?? 0

  return (
    <div className="space-y-3" data-testid="my-games-panel">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-slate-200">بازی‌های من</p>
        <div className="flex items-center gap-3">
          {/* The stale banner is gone — its catch-up runs on its own now — and the
              link it carried to /sync rides here instead, so the way to change what
              is linked loses no home. */}
          <Link
            href="/sync"
            data-testid="history-manage-links"
            className="text-xs text-slate-400 underline-offset-4 transition hover:text-slate-200 hover:underline"
          >
            مدیریت اتصال‌ها
          </Link>
          <p className="text-xs text-slate-400" data-testid="history-total">
            {toPersianDigits(String(total))} بازی
          </p>
        </div>
      </div>

      {error ? (
        <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-center text-xs text-rose-200">{error}</p>
      ) : null}

      {/* Where the games came from, and the share each board holds of the total. */}
      <div className="grid grid-cols-3 gap-2">
        {(['site', 'lichess', 'chesscom'] as HistorySource[]).map((board) => {
          const count = data?.totals.bySource[board] ?? 0
          const isActive = source === board
          return (
            <button
              key={board}
              type="button"
              onClick={() => {
                setSource(isActive ? 'all' : board)
                setPage(0)
              }}
              data-testid={`history-source-${board}`}
              className={[
                'rounded-lg border px-2 py-2 text-center transition',
                isActive
                  ? 'border-[#b3b3b3] bg-[#333333]'
                  : 'border-[#3A3A3A] bg-[#1E1E1E] hover:border-[#4d4d4d]',
              ].join(' ')}
            >
              <span className="block text-[11px] text-slate-400">{SOURCE_LABELS[board]}</span>
              <span className="block text-sm font-bold text-slate-100">
                {toPersianDigits(String(count))}
              </span>
            </button>
          )
        })}
      </div>

      <div className="flex flex-wrap gap-2">
        {(['all', 'win', 'loss', 'draw'] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => {
              setResult(value === 'all' ? '' : value)
              setPage(0)
            }}
            data-testid={`history-result-${value}`}
            className={[
              'rounded-full border px-3 py-1 text-xs font-semibold transition',
              result === (value === 'all' ? '' : value)
                ? 'border-[#b3b3b3] bg-[#333333] text-white'
                : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200',
            ].join(' ')}
          >
            {value === 'all' ? 'همه' : RESULT_LABELS[value]}
          </button>
        ))}
      </div>

      {isLoading && shown === 0 ? (
        <p className="rounded-lg border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-6 text-center text-xs text-[#b3b3b3]">
          در حال خواندن تاریخچه...
        </p>
      ) : shown === 0 ? (
        <div
          className="rounded-lg border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-6 text-center"
          data-testid="history-empty"
        >
          <p className="text-sm font-semibold text-slate-100">
            تاریخچه خالی است
          </p>
          <p className="mt-1 text-xs leading-6 text-[#b3b3b3]">
            اولین بازی‌ات را همین حالا شروع کن.
          </p>
          <Link
            href="/?tab=game"
            data-testid="history-empty-cta"
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)]"
          >
            <Play className="h-5 w-5 shrink-0" />
            شروع بازی
          </Link>
        </div>
      ) : (
        <ul className="space-y-2" data-testid="history-list">
          {data?.entries.map((entry) => (
            <li
              key={`${entry.source}:${entry.id}`}
              data-testid={`history-row-${entry.source}-${entry.id}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#3A3A3A] bg-[#1E1E1E] px-3 py-2"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-100">
                  <span
                    className={[
                      'rounded-md border px-1.5 py-0.5 text-[10px] font-bold',
                      RESULT_CLASSES[entry.result],
                    ].join(' ')}
                  >
                    {RESULT_LABELS[entry.result]}
                  </span>
                  <span
                    className={[
                      'rounded px-1.5 py-0.5 text-[10px] font-bold',
                      SOURCE_BADGES[entry.source],
                    ].join(' ')}
                    dir={entry.source === 'site' ? 'rtl' : 'ltr'}
                  >
                    {SOURCE_LABELS[entry.source]}
                  </span>
                  <span className="truncate" dir="ltr">
                    {entry.playerColor === 'black' ? '♟ ' : '♙ '}
                    {entry.opponentUsername ?? 'نامشخص'}
                  </span>
                </p>
                <p className="truncate text-[11px] text-slate-500" dir="ltr">
                  {entry.eco ? `${entry.eco} · ` : ''}
                  {entry.opening ?? entry.timeControl ?? '—'}
                </p>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                {entry.timeClass ? (
                  <span className="rounded bg-[#333333] px-1.5 py-0.5">
                    {TIME_CLASS_LABELS[entry.timeClass] ?? entry.timeClass}
                  </span>
                ) : null}
                <span>{formatRelativeTime(entry.playedAt)}</span>
                {entry.source === 'site' ? (
                  <Link
                    href={viewerHref(entry)}
                    data-testid={`history-open-${entry.source}-${entry.id}`}
                    className="rounded border border-[#3A3A3A] px-2 py-0.5 text-[#b3b3b3] transition hover:border-[#4d4d4d] hover:text-[#f0f0f0]"
                  >
                    تماشا
                  </Link>
                ) : entry.url ? (
                  <>
                    <Link
                      href={viewerHref(entry)}
                      data-testid={`history-open-${entry.source}-${entry.id}`}
                      className="rounded border border-[#3A3A3A] px-2 py-0.5 text-[#b3b3b3] transition hover:border-[#4d4d4d] hover:text-[#f0f0f0]"
                    >
                      تماشا
                    </Link>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {total > PAGE_SIZE ? (
        <nav
          className="mt-4 flex flex-wrap items-center justify-center gap-1.5"
          aria-label="صفحه‌بندی تاریخچه"
          data-testid="history-pagination"
        >
          <button
            type="button"
            onClick={() => setPage((current) => Math.max(0, current - 1))}
            disabled={page === 0}
            data-testid="history-page-prev"
            className="rounded-lg border border-[#3A3A3A] px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-50"
          >
            قبلی
          </button>
          {paginationItems(page + 1, Math.ceil(total / PAGE_SIZE)).map((item, index) =>
            item === 'gap' ? (
              <span key={`gap-${index}`} className="px-1 text-xs text-slate-500">
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                onClick={() => setPage(item - 1)}
                aria-current={item === page + 1 ? 'page' : undefined}
                data-testid={`history-page-number-${item}`}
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
            onClick={() => setPage((current) => current + 1)}
            disabled={(page + 1) * PAGE_SIZE >= total}
            data-testid="history-page-next"
            className="rounded-lg border border-[#3A3A3A] px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-50"
          >
            بعدی
          </button>
        </nav>
      ) : null}
    </div>
  )
}