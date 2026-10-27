'use client'

import { useCallback, useEffect, useState } from 'react'
import type { AdminGuestRow, AdminPlayerRow } from '@/lib/admin/data'
import { faDateTime, faNumber } from '@/components/admin/admin-format'

/**
 * The register of accounts and the guests' ladder, side by side.
 *
 * Read-only on purpose: editing a rating or a username from the panel would have to
 * agree with every place the ladder, the history and the profiles cache do their sums,
 * and a panel that could break those silently is worth less than a list that answers
 * "who plays on this site". The two tables are genuinely two populations — an account
 * has a name, a guest is only a browser — so the kind is a parameter, not a merged list
 * pretending they compare.
 */

type RegisteredResponse = {
  players: AdminPlayerRow[]
  total: number
  page: number
  perPage: number
}

type GuestsResponse = {
  guests: AdminGuestRow[]
  total: number
  page: number
  perPage: number
}

const selectClass =
  'rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-400'
const buttonClass =
  'rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50'
const tabClass =
  'rounded-xl border px-3 py-2 text-xs font-bold transition'

type PlayerKind = 'registered' | 'guests'

export function PlayersManager({ initialKind }: { initialKind?: string }) {
  const [kind, setKind] = useState<PlayerKind>(
    initialKind === 'guests' ? 'guests' : 'registered',
  )
  const [search, setSearch] = useState('')
  const [order, setOrder] = useState('recent')
  const [page, setPage] = useState(1)
  const [registered, setRegistered] = useState<RegisteredResponse | null>(null)
  const [guests, setGuests] = useState<GuestsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({
        kind,
        search,
        order,
        page: String(page),
        perPage: '25',
      })
      const response = await fetch(`/api/admin/players?${params}`, { cache: 'no-store' })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'خواندن فهرست بازیکنان ناموفق بود.')
        return
      }
      if (kind === 'guests') {
        setGuests(payload as GuestsResponse)
      } else {
        setRegistered(payload as RegisteredResponse)
      }
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setLoading(false)
    }
  }, [kind, search, order, page])

  useEffect(() => {
    void load()
  }, [load])

  function switchKind(next: PlayerKind) {
    setKind(next)
    setPage(1)
    setSearch('')
  }

  const data = kind === 'guests' ? guests : registered
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.perPage)) : 1

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {((
          [
            { value: 'registered' as PlayerKind, label: 'حساب‌های ثبت‌شده' },
            { value: 'guests' as PlayerKind, label: 'مهمان‌ها' },
          ]
        )).map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => switchKind(option.value)}
            data-testid={`admin-players-kind-${option.value}`}
            className={`${tabClass} ${
              kind === option.value
                ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                : 'border-slate-700 text-slate-300 hover:border-slate-500'
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {kind === 'registered' ? (
          <input
            value={search}
            onChange={(event) => {
              setPage(1)
              setSearch(event.target.value)
            }}
            placeholder="جست‌وجوی نام بازیکن…"
            className={`${selectClass} min-w-48 flex-1`}
            data-testid="admin-players-search"
          />
        ) : (
          <p className="flex-1 text-xs text-slate-500">
            مهمان‌ها شناسهٔ مرورگر دارند، نه نام — به‌جای جست‌وجو، شناسه را از جدول بازی‌ها بردارید.
          </p>
        )}
        {kind === 'registered' ? (
          <select
            value={order}
            onChange={(event) => {
              setPage(1)
              setOrder(event.target.value)
            }}
            className={selectClass}
          >
            <option value="recent">تازه‌ترین فعالیت</option>
            <option value="rating">امتیاز</option>
            <option value="games_played">تعداد بازی</option>
          </select>
        ) : null}
        <button type="button" className={buttonClass} onClick={() => void load()}>
          بازخوانی
        </button>
      </div>

      {error ? <p className="text-xs text-rose-300" role="alert">{error}</p> : null}

      {kind === 'guests' ? (
        <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60">
          <table className="w-full min-w-[560px] text-right text-xs" data-testid="admin-guests-table">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="px-3 py-3 font-medium">شناسهٔ مرورگر</th>
                <th className="px-3 py-3 font-medium">امتیاز</th>
                <th className="px-3 py-3 font-medium">بازی‌ها</th>
                <th className="px-3 py-3 font-medium">آخرین تغییر</th>
              </tr>
            </thead>
            <tbody>
              {loading && !guests ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-slate-500">
                    در حال خواندن…
                  </td>
                </tr>
              ) : guests && guests.guests.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-slate-500">
                    هنوز مهمانی رتبه‌بندی نشده است.
                  </td>
                </tr>
              ) : (
                guests?.guests.map((guest) => (
                  <tr key={guest.clientId} className="border-b border-slate-800/60 last:border-0">
                    <td className="px-3 py-3 font-mono text-[11px] text-slate-300" dir="ltr">
                      {guest.clientId || '—'}
                    </td>
                    <td className="px-3 py-3">{faNumber(guest.rating)}</td>
                    <td className="px-3 py-3">{faNumber(guest.gamesPlayed)}</td>
                    <td className="px-3 py-3 text-slate-400">{faDateTime(guest.updatedAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60">
          <table className="w-full min-w-[640px] text-right text-xs" data-testid="admin-players-table">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="px-3 py-3 font-medium">نام</th>
                <th className="px-3 py-3 font-medium">امتیاز</th>
                <th className="px-3 py-3 font-medium">بازی‌ها</th>
                <th className="px-3 py-3 font-medium">عضویت</th>
                <th className="px-3 py-3 font-medium">آخرین فعالیت</th>
              </tr>
            </thead>
            <tbody>
              {loading && !registered ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                    در حال خواندن…
                  </td>
                </tr>
              ) : registered && registered.players.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                    بازیکنی با این جست‌وجو پیدا نشد.
                  </td>
                </tr>
              ) : (
                registered?.players.map((player) => (
                  <tr key={player.id} className="border-b border-slate-800/60 last:border-0">
                    <td className="px-3 py-3 font-bold text-slate-100" dir="ltr">
                      {player.username}
                    </td>
                    <td className="px-3 py-3">{faNumber(player.rating)}</td>
                    <td className="px-3 py-3">{faNumber(player.gamesPlayed)}</td>
                    <td className="px-3 py-3 text-slate-400">{faDateTime(player.createdAt)}</td>
                    <td className="px-3 py-3 text-slate-400">{faDateTime(player.lastActiveAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>
          {data
            ? `مجموع: ${faNumber(data.total)} ${kind === 'guests' ? 'مهمان' : 'بازیکن'}`
            : '—'}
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
