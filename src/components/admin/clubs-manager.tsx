'use client'

import { useState } from 'react'
import { ChevronDown, Shield, Swords, Users } from 'lucide-react'

import { ClubEmblem } from '@/components/clubs/club-emblem'
import type { AdminClubsData, AdminWar } from '@/lib/clubs/admin'

const STATUS_LABEL: Record<string, string> = {
  upcoming: 'شروع نشده',
  active: 'در حال برگزاری',
  finished: 'پایان‌یافته',
}

export function AdminClubsManager({ initialData }: { initialData: AdminClubsData }) {
  const [data] = useState(initialData)

  return (
    <div className="space-y-6" data-testid="admin-clubs">
      <div className="grid gap-3 sm:grid-cols-3">
        <TotalCard
          icon={<Shield className="h-4 w-4" />}
          label="باشگاه‌های فعال"
          value={data.totals.clubs}
        />
        <TotalCard
          icon={<Users className="h-4 w-4" />}
          label="کل عضویت‌ها"
          value={data.totals.members}
        />
        <TotalCard
          icon={<Swords className="h-4 w-4" />}
          label="باشگاه‌های فعال در جنگ"
          value={data.totals.optedIn}
        />
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs leading-6 text-slate-400">
        این صفحه فقط برای دیدن است. جنگ با بازی کردن برگزار و امتیازدهی می‌شود؛
        ویرایش دستی جدول، نتیجه‌ای را جعل می‌کند که همهٔ اعضا می‌بینند.
      </div>

      {data.wars.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
          هنوز هیچ ماهی جنگ ثبت نشده است.
        </div>
      ) : (
        data.wars.map((war) => (
          <AdminWarSection
            key={war.id}
            war={war}
            current={war.id === data.currentWar?.id}
          />
        ))
      )}
    </div>
  )
}

function TotalCard({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode
  label: string
  value: number
}) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <p className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
        <span className="text-cyan-300">{icon}</span>
        {label}
      </p>
      <p className="mt-2 text-2xl font-black text-slate-100">
        {value.toLocaleString('fa-IR')}
      </p>
    </div>
  )
}

function AdminWarSection({ war, current }: { war: AdminWar; current: boolean }) {
  const [open, setOpen] = useState(current)

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-right transition hover:bg-slate-900"
      >
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-black text-slate-100">
            {war.name}
            <span
              className={[
                'rounded-md border px-1.5 py-0.5 text-[10px] font-bold',
                war.status === 'active'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : war.status === 'finished'
                    ? 'border-slate-600 bg-slate-700/20 text-slate-300'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-200',
              ].join(' ')}
            >
              {STATUS_LABEL[war.status]}
            </span>
            {current ? (
              <span className="rounded-md bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200">
                ماه جاری
              </span>
            ) : null}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {faDate(war.startsAt)} تا {faDate(war.endsAt)} ·{' '}
            {war.groups.length.toLocaleString('fa-IR')} گروه ·{' '}
            {war.matches.length.toLocaleString('fa-IR')} بازی
          </p>
        </div>
        <ChevronDown
          className={`h-4 w-4 text-slate-500 transition ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open ? (
        <div className="border-t border-slate-800 p-4">
          {war.groups.length === 0 ? (
            <p className="text-xs text-slate-500">در این جنگ گروهی ساخته نشده است.</p>
          ) : (
            <div className="grid gap-3 xl:grid-cols-2">
              {war.groups.map((group) => (
                <div
                  key={group.id}
                  className="overflow-hidden rounded-xl border border-slate-800"
                >
                  <div className="flex items-center justify-between bg-slate-950/60 px-3 py-2">
                    <p className="text-xs font-black text-slate-200">{group.name}</p>
                    <p className="text-[10px] text-slate-500">
                      {group.standings.length.toLocaleString('fa-IR')} باشگاه
                    </p>
                  </div>
                  <table className="w-full text-right text-[11px]">
                    <thead className="text-slate-500">
                      <tr>
                        <th className="px-2 py-1.5 font-bold">#</th>
                        <th className="px-2 py-1.5 font-bold">باشگاه</th>
                        <th className="px-2 py-1.5 font-bold">امتیاز</th>
                        <th className="px-2 py-1.5 font-bold">ب/م/ب</th>
                        <th className="px-2 py-1.5 font-bold">Δ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.standings.map((standing, index) => (
                        <tr key={standing.clubId} className="border-t border-slate-800/70">
                          <td className="px-2 py-1.5 text-slate-500">
                            {standing.place ?? index + 1}
                          </td>
                          <td className="px-2 py-1.5">
                            <span className="inline-flex items-center gap-1.5">
                              <ClubEmblem emblem={standing.emblem} size="sm" />
                              <span className="font-bold text-slate-200">
                                {standing.name}
                              </span>
                              <span className="text-slate-600" dir="ltr">
                                [{standing.tag}]
                              </span>
                            </span>
                          </td>
                          <td className="px-2 py-1.5 font-black text-amber-300">
                            {standing.points.toLocaleString('fa-IR')}
                          </td>
                          <td className="px-2 py-1.5 text-slate-400" dir="ltr">
                            {standing.wins}/{standing.draws}/{standing.losses}
                          </td>
                          <td className="px-2 py-1.5">
                            {standing.ratingDelta === null ? (
                              <span className="text-slate-600">—</span>
                            ) : (
                              <span
                                className={
                                  standing.ratingDelta >= 0
                                    ? 'text-emerald-300'
                                    : 'text-rose-300'
                                }
                                dir="ltr"
                              >
                                {standing.ratingDelta > 0 ? '+' : ''}
                                {standing.ratingDelta}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          )}

          {war.matches.length > 0 ? (
            <div className="mt-4">
              <p className="mb-2 text-xs font-black text-slate-300">بازی‌های اخیر</p>
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full min-w-[720px] text-right text-[11px]">
                  <thead className="bg-slate-950/60 text-slate-500">
                    <tr>
                      <th className="px-2 py-1.5 font-bold">چالش</th>
                      <th className="px-2 py-1.5 font-bold">سفید</th>
                      <th className="px-2 py-1.5 font-bold">سیاه</th>
                      <th className="px-2 py-1.5 font-bold">نتیجه</th>
                      <th className="px-2 py-1.5 font-bold">وضعیت</th>
                      <th className="px-2 py-1.5 font-bold">زمان</th>
                    </tr>
                  </thead>
                  <tbody>
                    {war.matches.map((match) => (
                      <tr key={match.id} className="border-t border-slate-800/70">
                        <td className="px-2 py-1.5 text-slate-400">{match.challengeName}</td>
                        <td className="px-2 py-1.5 text-slate-200">
                          {match.white.username}
                          <span className="mr-1 text-[10px] text-slate-600" dir="ltr">
                            [{match.white.clubTag}]
                          </span>
                        </td>
                        <td className="px-2 py-1.5 text-slate-200">
                          {match.black.username}
                          <span className="mr-1 text-[10px] text-slate-600" dir="ltr">
                            [{match.black.clubTag}]
                          </span>
                        </td>
                        <td className="px-2 py-1.5 font-bold text-amber-300" dir="ltr">
                          {match.status === 'finished'
                            ? `${match.whiteScore} - ${match.blackScore}`
                            : '—'}
                        </td>
                        <td className="px-2 py-1.5 text-slate-400">{matchStatus(match.status)}</td>
                        <td className="px-2 py-1.5 text-slate-500">
                          {match.settledAt ? faDateTime(match.settledAt) : faDateTime(match.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

function matchStatus(status: string): string {
  if (status === 'matched') return 'در انتظار شروع'
  if (status === 'playing') return 'در حال بازی'
  if (status === 'finished') return 'تمام‌شده'
  return 'لغوشده'
}

function faDate(value: string): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(
      new Date(value),
    )
  } catch {
    return ''
  }
}

function faDateTime(value: string): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(value))
  } catch {
    return ''
  }
}
