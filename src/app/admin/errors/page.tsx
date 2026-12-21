import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireAdminPage } from '@/lib/admin/guard'
import { AdminShell } from '@/components/admin/admin-shell'
import {
  AdminDataUnavailableError,
  getClientEvents,
  type AdminClientEventGroup,
} from '@/lib/admin/data'
import { faDateTime, faNumber } from '@/components/admin/admin-format'

export const metadata: Metadata = {
  title: 'خطاها | پنل مدیریت',
  description:
    'خطاهای مرورگر، درخواست‌های ناموفق، نشانه‌های نارضایتی و بازیابی‌های خودکار بازیکنان.',
}

/** Not cached: this page's whole point is what happened in the last few hours. */
export const dynamic = 'force-dynamic'

const DAY_OPTIONS = [
  { days: 1, label: '۲۴ ساعت' },
  { days: 7, label: '۷ روز' },
  { days: 30, label: '۳۰ روز' },
]

const KIND_LABELS: Record<string, string> = {
  error: 'خطا',
  frustration: 'نارضایتی',
  network: 'شبکه',
}

const KIND_CLASSES: Record<string, string> = {
  error: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
  frustration: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  network: 'border-sky-500/40 bg-sky-500/10 text-sky-200',
}

/**
 * Some events are reports from the page that it repaired itself. They travel in
 * the frustration bucket because they are still friction, but the label must say
 * what they are so a repair is not mistaken for a new failure.
 */
const EVENT_NAME_LABELS: Record<string, string> = {
  'auto-recovery': 'بازیابی خودکار',
}

function KindBadge({ kind, name }: { kind: string; name?: string }) {
  const isRecovery = name === 'auto-recovery'
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${
        isRecovery
          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
          : (KIND_CLASSES[kind] ?? 'border-slate-600 bg-slate-800 text-slate-300')
      }`}
    >
      {isRecovery ? 'بازیابی خودکار' : (KIND_LABELS[kind] ?? kind)}
    </span>
  )
}

function detailText(detail: AdminClientEventGroup['detail']): string {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return ''
  const entries = Object.entries(detail)
  if (entries.length === 0) return ''
  return entries
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(' · ')
}

export default async function AdminErrorsPage(
  props: {
    searchParams: Promise<{ days?: string }>
  }
) {
  const searchParams = await props.searchParams;
  const principal = await requireAdminPage('errors.view')
  if (!principal) return notFound()

  const requestedDays = Number(searchParams.days)
  const days = DAY_OPTIONS.some((option) => option.days === requestedDays) ? requestedDays : 7

  let summary: Awaited<ReturnType<typeof getClientEvents>> | null = null
  let unavailable: string | null = null
  try {
    summary = await getClientEvents(days)
  } catch (error) {
    unavailable =
      error instanceof AdminDataUnavailableError
        ? error.message
        : 'خواندن رویدادها ممکن نشد.'
  }

  const autoRecoveryCount = summary
    ? summary.groups
        .filter((group) => group.name === 'auto-recovery')
        .reduce((total, group) => total + group.count, 0)
    : 0

  return (
    <AdminShell
      active="errors"
      permissions={principal.permissions}
      title="خطاها"
      description="خطاهای ثبت‌شده از مرورگر بازیکنان، درخواست‌های ناموفق، نشانه‌هایی مثل کلیک تکراری یا کلیکی که کاری نکرده، و بازیابی‌های خودکاری که صفحه بدون آزار بازیکن انجام داده — پیش از آنکه بازیکن آن را گزارش کند."
    >
      <div data-testid="admin-errors" className="space-y-6">
        <div className="flex flex-wrap items-center gap-2">
          {DAY_OPTIONS.map((option) => (
            <Link
              key={option.days}
              href={`/admin/errors?days=${option.days}`}
              aria-current={option.days === days ? 'page' : undefined}
              className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
                option.days === days
                  ? 'bg-cyan-400 text-slate-950'
                  : 'border border-slate-700 text-slate-300 hover:border-slate-500'
              }`}
            >
              {option.label}
            </Link>
          ))}
        </div>

        {unavailable ? (
          <div className="rounded-2xl border border-amber-700/60 bg-slate-900/60 p-6 text-sm text-amber-200">
            {unavailable}
          </div>
        ) : summary && summary.total === 0 ? (
          <div
            className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center"
            data-testid="admin-errors-empty"
          >
            <p className="text-sm font-bold text-slate-200">در این بازه چیزی ثبت نشده است</p>
            <p className="mt-2 text-xs leading-6 text-slate-400">
              یعنی یا خطایی رخ نداده، یا بازیکنان بدون گزارش دادن رفته‌اند و سیگنالی نمانده.
              بازهٔ بزرگ‌تری را ببینید.
            </p>
          </div>
        ) : summary ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {[
                { label: 'رویدادها', value: summary.total },
                { label: 'مرورگرهای درگیر', value: summary.distinctClients },
                { label: 'گروه‌ها', value: summary.groups.length },
                { label: 'بازیابی خودکار', value: autoRecoveryCount },
                {
                  label: 'آخرین رویداد',
                  text: summary.recent[0] ? faDateTime(summary.recent[0].createdAt) : '—',
                },
              ].map((card: { label: string; value?: number; text?: string }) => (
                <div
                  key={card.label}
                  className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
                >
                  <p className="text-xs text-slate-400">{card.label}</p>
                  <p className="mt-2 text-xl font-bold text-slate-100">
                    {card.value !== undefined ? faNumber(card.value) : card.text}
                  </p>
                </div>
              ))}
            </div>

            {summary.truncated ? (
              <p className="text-xs text-amber-300">
                شمارش‌ها بر پایهٔ {faNumber(2000)} رویداد آخر است؛ کل رویدادهای این بازه{' '}
                {faNumber(summary.total)} است.
              </p>
            ) : null}

            <section className="space-y-3">
              <h2 className="text-sm font-bold text-slate-200">گروه‌ها</h2>
              <div className="overflow-x-auto rounded-2xl border border-slate-800">
                <table className="w-full min-w-[52rem] text-right text-xs">
                  <thead className="bg-slate-900/80 text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-bold">نوع</th>
                      <th className="px-3 py-2 font-bold">نام</th>
                      <th className="px-3 py-2 font-bold">تعداد</th>
                      <th className="px-3 py-2 font-bold">مرورگر</th>
                      <th className="px-3 py-2 font-bold">مسیر</th>
                      <th className="px-3 py-2 font-bold">آخرین</th>
                      <th className="px-3 py-2 font-bold">نمونه</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {summary.groups.map((group) => (
                      <tr key={group.fingerprint} className="align-top">
                        <td className="px-3 py-3">
                          <KindBadge kind={group.kind} name={group.name} />
                        </td>
                        <td className="px-3 py-3">
                          <p className="text-[11px] font-bold text-slate-200">
                            {EVENT_NAME_LABELS[group.name] ?? group.name}
                          </p>
                          <p className="mt-1 font-mono text-[10px] text-slate-500">
                            {EVENT_NAME_LABELS[group.name] ? `${group.name} · ` : ''}
                            {group.fingerprint}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-slate-200">{faNumber(group.count)}</td>
                        <td className="px-3 py-3 text-slate-300">{faNumber(group.clients)}</td>
                        <td className="px-3 py-3 font-mono text-[11px] text-slate-400">
                          {group.route ?? '—'}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap text-slate-400">
                          {faDateTime(group.lastSeen)}
                        </td>
                        <td className="px-3 py-3">
                          <details className="max-w-md">
                            <summary className="cursor-pointer text-cyan-300">جزئیات</summary>
                            {group.message ? (
                              <p className="mt-2 whitespace-pre-wrap break-words text-[11px] text-slate-300">
                                {group.message}
                              </p>
                            ) : null}
                            {detailText(group.detail) ? (
                              <p className="mt-1 break-words text-[11px] text-slate-400">
                                {detailText(group.detail)}
                              </p>
                            ) : null}
                            {group.stack ? (
                              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-950/80 p-2 text-[10px] leading-5 text-slate-400">
                                {group.stack}
                              </pre>
                            ) : null}
                          </details>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="text-sm font-bold text-slate-200">آخرین رویدادها</h2>
              <div className="overflow-x-auto rounded-2xl border border-slate-800">
                <table className="w-full min-w-[52rem] text-right text-xs">
                  <thead className="bg-slate-900/80 text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-bold">زمان</th>
                      <th className="px-3 py-2 font-bold">نوع</th>
                      <th className="px-3 py-2 font-bold">نام</th>
                      <th className="px-3 py-2 font-bold">مسیر</th>
                      <th className="px-3 py-2 font-bold">اتاق</th>
                      <th className="px-3 py-2 font-bold">مرورگر</th>
                      <th className="px-3 py-2 font-bold">پیام</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {summary.recent.map((event) => (
                      <tr key={event.id} className="align-top">
                        <td className="px-3 py-2 whitespace-nowrap text-slate-400">
                          {faDateTime(event.createdAt)}
                        </td>
                        <td className="px-3 py-2">
                          <KindBadge kind={event.kind} name={event.name} />
                          {event.source === 'server' ? (
                            <span className="mr-1 inline-flex rounded-full border border-slate-600 px-2 py-0.5 text-[10px] text-slate-400">
                              سرور
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-200">
                          {EVENT_NAME_LABELS[event.name] ?? event.name}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-400">
                          {event.route ?? '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-400">
                          {event.roomId ?? '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-[10px] text-slate-500">
                          {event.clientId ?? '—'}
                        </td>
                        <td className="max-w-xs px-3 py-2 break-words text-slate-300">
                          {event.message ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ) : null}
      </div>
    </AdminShell>
  )
}
