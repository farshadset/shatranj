'use client'

import { useCallback, useEffect, useState } from 'react'
import type { AdminGameRow, CloseStaleResult } from '@/lib/admin/data'
import { faDateTime, faNumber, statusLabel } from '@/components/admin/admin-format'

/**
 * The room desk: a filtered page of games and the two maintenance levers.
 *
 * The levers post one action and then reload, so the table always shows the database's
 * answer rather than a guess at what the action did. The destructive one — pruning
 * abandoned rooms, which deletes their rows — asks before it runs, because there is no
 * undo for a deleted room.
 */

type GameListResponse = {
  games: AdminGameRow[]
  total: number
  page: number
  perPage: number
}

const STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'همه وضعیت‌ها' },
  { value: 'active', label: 'در جریان' },
  { value: 'waiting', label: 'در انتظار' },
  { value: 'finished', label: 'تمام‌شده (همه)' },
  { value: 'checkmate', label: 'کیش‌ومات' },
  { value: 'draw', label: 'مساوی' },
  { value: 'timeout', label: 'وقت تمام' },
]

const HOURS_OPTIONS = [4, 12, 24, 72]

const selectClass =
  'rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400'
const buttonClass =
  'rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50'

const VALID_STATUS_VALUES = ['all', ...STATUS_OPTIONS.map((option) => option.value)]

export function GamesManager({
  initialStatus,
  initialBot,
}: {
  initialStatus?: string
  initialBot?: string
}) {
  const [status, setStatus] = useState(
    initialStatus && VALID_STATUS_VALUES.includes(initialStatus) ? initialStatus : 'all',
  )
  const [bot, setBot] = useState(
    initialBot === 'human' || initialBot === 'bot' ? initialBot : 'all',
  )
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [hours, setHours] = useState(24)
  const [data, setData] = useState<GameListResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({
        status,
        bot,
        search,
        page: String(page),
        perPage: '25',
      })
      const response = await fetch(`/api/admin/games?${params}`, { cache: 'no-store' })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'خواندن فهرست بازی‌ها ناموفق بود.')
        return
      }
      setData(payload as GameListResponse)
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setLoading(false)
    }
  }, [status, bot, search, page])

  useEffect(() => {
    void load()
  }, [load])

  async function runAction(action: string, extra: Record<string, unknown> = {}) {
    if (busyAction) return
    setBusyAction(action)
    setMessage(null)
    setError(null)
    try {
      const response = await fetch('/api/admin/games', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, hours, ...extra }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'عملیات ناموفق بود.')
        return
      }
      describeResult(action, payload)
      await load()
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setBusyAction(null)
    }
  }

  function describeResult(action: string, payload: Record<string, unknown>) {
    if (action === 'close_stale') {
      const result = payload as unknown as CloseStaleResult
      setMessage(
        `بسته شدند — انتظار: ${faNumber(result.closedWaiting)}، وقت تمام: ${faNumber(
          result.closedFlagFall,
        )}، رهاشده: ${faNumber(result.closedAbandoned)}، بدون مسابقه: ${faNumber(
          result.closedNoContest,
        )}`,
      )
      return
    }
    if (action === 'prune_rooms') {
      setMessage(`${faNumber(Number(payload.deleted))} اتاق متروک حذف شد.`)
      return
    }
    if (action === 'void_rating' || action === 'restore_rating') {
      setMessage(action === 'void_rating' ? 'امتیاز آن اتاق باطل شد.' : 'امتیاز آن اتاق بازگردانده شد.')
    }
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.perPage)) : 1

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4" data-testid="admin-games-levers">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-slate-400">
            گونهٔ بسته‌سازی
            <select
              value={hours}
              onChange={(event) => setHours(Number(event.target.value))}
              className={`${selectClass} mt-1 block`}
              data-testid="admin-games-hours"
            >
              {HOURS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  انتظار بیش از {option} ساعت
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={buttonClass}
            disabled={busyAction !== null}
            onClick={() => void runAction('close_stale')}
            data-testid="admin-close-stale-btn"
          >
            {busyAction === 'close_stale' ? 'در حال بستن…' : 'بستن بازی‌های معطل'}
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={busyAction !== null}
            onClick={() => {
              if (
                window.confirm(
                  'اتاق‌های متروک برای همیشه پاک می‌شوند. ادامه می‌دهید؟',
                )
              ) {
                void runAction('prune_rooms')
              }
            }}
            data-testid="admin-prune-rooms-btn"
          >
            {busyAction === 'prune_rooms' ? 'در حال پاک‌سازی…' : 'پاک‌سازی اتاق‌های متروک'}
          </button>
        </div>
        {message ? (
          <p className="mt-3 text-xs text-emerald-300" data-testid="admin-games-message">
            {message}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={status}
          onChange={(event) => {
            setPage(1)
            setStatus(event.target.value)
          }}
          className={selectClass}
          data-testid="admin-games-status-filter"
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <select
          value={bot}
          onChange={(event) => {
            setPage(1)
            setBot(event.target.value)
          }}
          className={selectClass}
        >
          <option value="all">همه بازی‌ها</option>
          <option value="human">بازی انسانی</option>
          <option value="bot">بازی با ربات</option>
        </select>
        <input
          value={search}
          onChange={(event) => {
            setPage(1)
            setSearch(event.target.value)
          }}
          placeholder="جست‌وجوی شناسه اتاق…"
          className={`${selectClass} min-w-48 flex-1`}
          data-testid="admin-games-search"
        />
        <button type="button" className={buttonClass} onClick={() => void load()}>
          بازخوانی
        </button>
      </div>

      {error ? <p className="text-xs text-rose-300" role="alert">{error}</p> : null}

      <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60">
        <table className="w-full min-w-[720px] text-right text-xs" data-testid="admin-games-table">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="px-3 py-3 font-medium">اتاق</th>
              <th className="px-3 py-3 font-medium">وضعیت</th>
              <th className="px-3 py-3 font-medium">حریفان</th>
              <th className="px-3 py-3 font-medium">حرکت‌ها</th>
              <th className="px-3 py-3 font-medium">وقت</th>
              <th className="px-3 py-3 font-medium">آخرین تغییر</th>
              <th className="px-3 py-3 font-medium">عمل</th>
            </tr>
          </thead>
          <tbody>
            {loading && !data ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                  در حال خواندن…
                </td>
              </tr>
            ) : data && data.games.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                  بازی‌ای با این فیلترها نیست.
                </td>
              </tr>
            ) : (
              data?.games.map((game) => (
                <tr key={game.roomId} className="border-b border-slate-800/60 last:border-0">
                  <td className="px-3 py-3 font-mono text-[11px] text-cyan-300" dir="ltr">
                    {game.roomId}
                  </td>
                  <td className="px-3 py-3">
                    <StatusBadge status={game.status} voided={game.voided} />
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-col gap-1.5">
                      <PlayerLeaf
                        name={game.whiteName}
                        rating={game.whiteRating}
                        color="white"
                      />
                      <PlayerLeaf
                        name={game.blackName}
                        rating={game.blackRating}
                        color="black"
                      />
                    </div>
                  </td>
                  <td className="px-3 py-3">{faNumber(game.moveCount)}</td>
                  <td className="px-3 py-3">
                    <TimeControlCell
                      timeControlMs={game.timeControlMs}
                      incrementMs={game.incrementMs}
                      correspondence={game.correspondence}
                      botGame={game.opponentIsBot}
                    />
                  </td>
                  <td className="px-3 py-3 text-slate-400">{faDateTime(game.updatedAt)}</td>
                  <td className="px-3 py-3">
                    <button
                      type="button"
                      className={
                        game.voided
                          ? 'rounded-lg border border-emerald-700/70 px-2 py-1 text-[11px] font-bold text-emerald-300 transition hover:border-emerald-500'
                          : 'rounded-lg border border-amber-700/70 px-2 py-1 text-[11px] font-bold text-amber-300 transition hover:border-amber-500'
                      }
                      disabled={busyAction !== null}
                      data-testid={`admin-game-rating-${game.voided ? 'restore' : 'void'}`}
                      onClick={() => {
                        if (
                          game.voided ||
                          window.confirm(
                            `امتیازِ بازیِ اتاق «${game.roomId}» باطل شود؟ تا وقتی که بازگردانده نشود، این بازی در رتبه‌بندی حساب نمی‌آید.`,
                          )
                        ) {
                          void runAction(game.voided ? 'restore_rating' : 'void_rating', {
                            roomId: game.roomId,
                          })
                        }
                      }}
                    >
                      {game.voided ? 'بازگرداندن امتیاز' : 'ابطال امتیاز'}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>
          {data ? `مجموع: ${faNumber(data.total)} بازی` : '—'}
        </span>
        <span className="flex items-center gap-2">
          <button
            type="button"
            className={buttonClass}
            disabled={page <= 1 || loading}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            پیشین
          </button>
          <span>
            صفحه {faNumber(page)} از {faNumber(totalPages)}
          </span>
          <button
            type="button"
            className={buttonClass}
            disabled={loading || page >= totalPages}
            onClick={() => setPage((current) => current + 1)}
          >
            بعدی
          </button>
        </span>
      </div>
    </section>
  )
}

function StatusBadge({ status, voided }: { status: string; voided: boolean }) {
  const tone =
    status === 'active'
      ? 'bg-cyan-500/15 text-cyan-300'
      : status === 'waiting'
        ? 'bg-amber-500/15 text-amber-300'
        : status === 'checkmate'
          ? 'bg-emerald-500/15 text-emerald-300'
          : 'bg-slate-700/40 text-slate-300'
  return (
    <span className="inline-flex items-center gap-2">
      <span className={`rounded-lg px-2 py-1 text-[11px] font-bold ${tone}`}>
        {statusLabel(status)}
      </span>
      {voided ? (
        <span className="rounded-lg bg-rose-500/15 px-2 py-1 text-[11px] font-bold text-rose-300">
          امتیاز باطل
        </span>
      ) : null}
    </span>
  )
}

/**
 * A seat, in the shape the site's own player strips use: initial chit, seat colour,
 * name, and a rating only when one is actually known.
 *
 * The chit's colour is hashed from the name, so the same player gets the same colour on
 * every row — not the site's authored accents, but stable enough to tell seats apart at
 * a glance in a list.
 */
const AVATAR_COLOURS = [
  '#511F4D', '#1F3D51', '#51431F', '#2F511F', '#511F2A', '#3A511F', '#1F2A51', '#512E1F',
]

function PlayerLeaf({
  name,
  rating,
  color,
}: {
  name: string | null
  rating: number | null
  color: 'white' | 'black'
}) {
  if (!name) return <p className="text-xs text-slate-500">—</p>
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  const initial = [...name][0] ?? '?'
  return (
    <p className="flex items-center gap-2 text-xs text-slate-300">
      <span
        aria-hidden="true"
        className="grid h-6 w-6 shrink-0 place-items-center rounded-md border border-slate-600/60 text-[10px] font-black text-white"
        style={{ background: AVATAR_COLOURS[hash % AVATAR_COLOURS.length] }}
      >
        {initial}
      </span>
      <span
        aria-hidden="true"
        className={`h-3 w-3 shrink-0 rounded-[3px] border border-slate-400 ${
          color === 'white' ? 'bg-white' : 'bg-slate-950'
        }`}
      />
      <span className="truncate font-semibold" dir="ltr">
        {name}
      </span>
      {rating !== null ? (
        <span className="text-slate-400" dir="ltr">
          ({rating})
        </span>
      ) : null}
    </p>
  )
}

/** The same three webps the home page's rating cards and history use. */
const TIME_CLASS_ICONS: Record<string, string> = {
  bullet: '/icons/time-controls/bullet.webp',
  blitz: '/icons/time-controls/blitz.webp',
  rapid: '/icons/time-controls/rapid.webp',
}

/** Daily star, the site's fall-through glyph for time controls without a webp. */
const DAILY_ICON_PATH =
  'm.93 11.63c3.3-1.33 3.77-2.83 1.77-5.77l-.93-1.33 1.63.5c3.4 1 4.6.1 4.63-3.43l.03-1.6 1 1.27c2.17 2.8 3.7.1 5.87 0l1-1.27.03 1.6c.03 3.53 1.23 4.43 4.63 3.43l1.63-.5-.93 1.33c-2 2.93-1.53 4.43 1.77 5.77l.93.37-.93.37c-3.3 1.33-3.77 2.83-1.77 5.77l.93 1.33-1.63-.5c-3.4-1-4.6-.1-4.63 3.43l-.03 1.6-1-1.27c-2.17-2.8-3.7-2.8-5.87 0l-1 1.27-.03-1.6c-.03-3.53-1.23-4.43-4.63-3.43l-1.63.5.93-1.33c2-2.93 1.53-4.43-1.77-5.77l-.93-.37zm5.07.37c0 3.19 2.86 6 6 6 3.18 0 6-2.82 6-6 0-3.14-2.81-6-6-6-3.15 0-6 2.85-6 6zm2 0c0-2.32 1.68-4 4-4 2.35 0 4 1.68 4 4 0 2.35-1.65 4-4 4-2.32 0-4-1.65-4-4zm0 0'

function TimeControlCell({
  timeControlMs,
  incrementMs,
  correspondence,
  botGame,
}: {
  timeControlMs: number
  incrementMs: number
  correspondence: boolean
  botGame: boolean
}) {
  const minutes = Math.round(timeControlMs / 60000)
  const incrementSeconds = Math.round(incrementMs / 1000)
  const timeClass = minutes < 3 ? 'bullet' : minutes <= 10 ? 'blitz' : 'rapid'
  const iconSrc = TIME_CLASS_ICONS[timeClass]
  // A bot game is played without time at all, so its stored time control is a column
  // value and never a deadline; showing that column as a clock would suggest a rule
  // that does not exist. The row says so plainly instead.
  if (botGame) {
    return (
      <span className="block text-[10px] font-bold text-slate-300" dir="ltr">
        ∞ بی‌زمان
      </span>
    )
  }
  return (
    <span className="flex items-center gap-2">
      {iconSrc ? (
        <img
          src={iconSrc}
          alt=""
          width={32}
          height={32}
          className="h-8 w-8 shrink-0 object-contain"
        />
      ) : (
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-8 w-8 shrink-0 text-amber-400">
          <path fill="currentColor" d={DAILY_ICON_PATH} />
        </svg>
      )}
      <span className="block text-[10px] font-bold text-slate-300" dir="ltr">
        {correspondence ? 'چندروزه' : `${minutes}|${incrementSeconds}`}
      </span>
    </span>
  )
}
