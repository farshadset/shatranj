'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { formatRelativeTime, toPersianDigits } from '@/lib/news/format'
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
 * What is shown is what has been read already. Where a linked platform has gone stale this
 * offers to bring it up to date and does so only when it is asked — a page load that
 * quietly spent somebody else's bandwidth on a large download would be a page load nobody
 * agreed to.
 */

const GUEST_OWNER_STORAGE_KEY = 'chess-sync-guest-owner'
const PROFILE_USERNAME_STORAGE_KEY = 'chess-profile-name'

interface Owner {
  username: string
  kind: 'account' | 'guest'
}

/** The same guest key the sync screen keeps, so both read one history. */
function readOwner(): Owner | null {
  const storedName = localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim().toLowerCase() ?? ''
  if (/^[a-z0-9_]{3,24}$/.test(storedName)) {
    return { username: storedName, kind: 'account' }
  }

  let guest = localStorage.getItem(GUEST_OWNER_STORAGE_KEY)?.trim() ?? ''
  if (!/^guest-[a-z0-9]{8,32}$/.test(guest)) return null
  return { username: guest, kind: 'guest' }
}

const SOURCE_LABELS: Record<HistorySource, string> = {
  site: 'این سایت',
  lichess: 'lichess',
  chesscom: 'chess.com',
}

const SOURCE_BADGES: Record<HistorySource, string> = {
  site: 'bg-cyan-400/15 text-cyan-200',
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
  unknown: 'bg-slate-800 text-slate-400 border-slate-700',
}

const TIME_CLASS_LABELS: Record<string, string> = {
  bullet: 'بولت',
  blitz: 'بلیتز',
  rapid: 'رپید',
  classical: 'کلاسیک',
  correspondence: 'مکاتبه‌ای',
  daily: 'روزانه',
}

const PAGE_SIZE = 25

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
  const [catchingUp, setCatchingUp] = useState<SyncProvider | null>(null)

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

  /** Asks one platform to catch up, then reads the list again. */
  const handleCatchUp = async (provider: SyncProvider) => {
    if (!owner) return
    setCatchingUp(provider)
    setError(null)
    try {
      await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'catch-up',
          provider,
          owner: owner.username,
          ownerKind: owner.kind,
        }),
      })
      await load(owner, 0, source, result)
      setPage(0)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : 'به‌روزرسانی ممکن نشد.')
    } finally {
      setCatchingUp(null)
    }
  }

  const staleProviders = useMemo(
    () => (data?.staleness ?? []).filter((entry) => entry.stale),
    [data]
  )
  const total = data?.totals.all ?? 0
  const shown = data?.entries.length ?? 0

  return (
    <div className="space-y-3" data-testid="my-games-panel">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-slate-200">بازی‌های من</p>
        <p className="text-xs text-slate-400" data-testid="history-total">
          {toPersianDigits(String(total))} بازی
        </p>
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
                  ? 'border-cyan-400 bg-cyan-500/10'
                  : 'border-slate-700 bg-slate-950/50 hover:border-slate-500',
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

      {staleProviders.length > 0 ? (
        <div className="space-y-2 rounded-lg border border-amber-400/30 bg-amber-500/5 p-3">
          <p className="text-xs leading-5 text-amber-100">
            تاریخچهٔ {staleProviders.map((p) => SOURCE_LABELS[p.provider]).join(' و ')} ممکن است
            جدیدتر از چیزی باشد که اینجا ذخیره شده.
          </p>
          <div className="flex flex-wrap gap-2">
            {staleProviders.map((provider) => (
              <button
                key={provider.provider}
                type="button"
                onClick={() => void handleCatchUp(provider.provider)}
                disabled={catchingUp !== null}
                data-testid={`history-catchup-${provider.provider}`}
                className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {catchingUp === provider.provider
                  ? 'در حال دریافت...'
                  : `به‌روزرسانی ${SOURCE_LABELS[provider.provider]}`}
              </button>
            ))}
            <Link
              href="/sync"
              data-testid="history-manage-links"
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800"
            >
              مدیریت اتصال‌ها
            </Link>
          </div>
        </div>
      ) : null}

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
                ? 'border-cyan-400 bg-cyan-500/10 text-cyan-200'
                : 'border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200',
            ].join(' ')}
          >
            {value === 'all' ? 'همه' : RESULT_LABELS[value]}
          </button>
        ))}
      </div>

      {isLoading && shown === 0 ? (
        <p className="rounded-lg border border-slate-700 bg-slate-950/50 px-3 py-6 text-center text-xs text-slate-400">
          در حال خواندن تاریخچه...
        </p>
      ) : shown === 0 ? (
        <p
          className="rounded-lg border border-slate-700 bg-slate-950/50 px-3 py-6 text-center text-xs leading-6 text-slate-400"
          data-testid="history-empty"
        >
          هنوز بازی‌ای اینجا نیست. با بازی کردن در این سایت، یا با اتصال حساب chess.com یا lichess از صفحهٔ
          همگام‌سازی، بازی‌هایت اینجا کنار هم جمع می‌شوند.
        </p>
      ) : (
        <ul className="space-y-2" data-testid="history-list">
          {data?.entries.map((entry) => (
            <li
              key={`${entry.source}:${entry.id}`}
              data-testid={`history-row-${entry.source}-${entry.id}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/55 px-3 py-2"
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
                {entry.accuracy ? (
                  <span className="font-bold text-cyan-300">
                    {toPersianDigits(entry.accuracy.toFixed(1))}%
                  </span>
                ) : null}
                {entry.timeClass ? (
                  <span className="rounded bg-slate-800 px-1.5 py-0.5">
                    {TIME_CLASS_LABELS[entry.timeClass] ?? entry.timeClass}
                  </span>
                ) : null}
                <span>{formatRelativeTime(entry.playedAt)}</span>
                {entry.source === 'site' ? (
                  <Link
                    href={viewerHref(entry)}
                    data-testid={`history-open-${entry.source}-${entry.id}`}
                    className="rounded border border-slate-700 px-2 py-0.5 text-slate-300 transition hover:border-cyan-400/50 hover:text-cyan-200"
                  >
                    تماشا
                  </Link>
                ) : entry.url ? (
                  <>
                    <Link
                      href={viewerHref(entry)}
                      data-testid={`history-open-${entry.source}-${entry.id}`}
                      className="rounded border border-slate-700 px-2 py-0.5 text-slate-300 transition hover:border-cyan-400/50 hover:text-cyan-200"
                    >
                      تماشا
                    </Link>
                    <a
                      href={entry.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="rounded border border-slate-700 px-2 py-0.5 text-slate-400 transition hover:border-cyan-400/50 hover:text-cyan-200"
                    >
                      اصلی
                    </a>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {total > PAGE_SIZE ? (
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setPage((current) => Math.max(0, current - 1))}
            disabled={page === 0}
            data-testid="history-page-prev"
            className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            قبلی
          </button>
          <span className="text-[11px] text-slate-400">
            {toPersianDigits(String(page * PAGE_SIZE + 1))} تا{' '}
            {toPersianDigits(String(Math.min(total, (page + 1) * PAGE_SIZE)))}
          </span>
          <button
            type="button"
            onClick={() => setPage((current) => current + 1)}
            disabled={(page + 1) * PAGE_SIZE >= total}
            data-testid="history-page-next"
            className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            بعدی
          </button>
        </div>
      ) : null}
    </div>
  )
}