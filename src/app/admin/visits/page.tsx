import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireAdminPage } from '@/lib/admin/guard'
import { AdminShell } from '@/components/admin/admin-shell'
import { readVisits, type VisitSummary } from '@/lib/admin/visits'
import { faNumber, faShortDate } from '@/components/admin/admin-format'

export const metadata: Metadata = {
  title: 'بازدیدها | پنل مدیریت',
  description: 'بازدید صفحه‌ها به‌صورت تجمیعی: دستگاه، شهر و مدت ماندن.',
}

/** Not cached: the counts move all day and the window comes from the URL. */
export const dynamic = 'force-dynamic'

const WINDOWS = [7, 30, 90] as const

const COUNTRY_LABELS: Record<string, string> = {
  IR: 'ایران',
  TR: 'ترکیه',
  US: 'آمریکا',
  DE: 'آلمان',
  AE: 'امارات',
  GB: 'بریتانیا',
  CA: 'کانادا',
  SE: 'سوئد',
  NL: 'هلند',
  FR: 'فرانسه',
}

function countryLabel(code: string): string {
  if (!code) return ''
  return COUNTRY_LABELS[code] ?? code
}

function minutes(seconds: number): string {
  return faNumber(Math.round(seconds / 60))
}

function Card({ title, value, hint }: { title: string; value: string; hint?: string }) {
  return (
    <div className="rounded-[4px] bg-[#262421] p-4 ring-1 ring-inset ring-[#3f3b38]">
      <p className="text-[10px] font-bold text-[#8f8a84]">{title}</p>
      <p className="mt-1 text-xl font-black text-[#f3efe8]">{value}</p>
      {hint ? <p className="mt-0.5 text-[10px] text-[#7f7a73]">{hint}</p> : null}
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[4px] bg-[#262421] ring-1 ring-inset ring-[#3f3b38]">
      <p className="border-b border-[#3f3b38] px-4 py-2.5 text-xs font-bold text-[#e6e3de]">
        {title}
      </p>
      <div className="px-4 py-2">{children}</div>
    </div>
  )
}

function Rows({ rows }: { rows: Array<{ label: string; hint?: string; value: string }> }) {
  if (rows.length === 0) {
    return <p className="py-2 text-[11px] text-[#7f7a73]">چیزی ثبت نشده.</p>
  }
  return (
    <table className="w-full text-right text-[11px]">
      <tbody>
        {rows.map((row) => (
          <tr key={row.label} className="border-b border-[#302d2a] last:border-0">
            <td className="py-1.5 text-[#d9d5cd]">
              {row.label}
              {row.hint ? <span className="mr-1.5 text-[10px] text-[#7f7a73]">{row.hint}</span> : null}
            </td>
            <td className="w-16 py-1.5 text-left font-bold text-[#f3efe8]">{row.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Tables({ summary }: { summary: VisitSummary }) {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Section title="روز به روز">
        <Rows
          rows={summary.days.slice(0, 14).map((day) => ({
            label: faShortDate(day.day),
            hint: `${minutes(day.seconds)} دقیقه`,
            value: faNumber(day.views),
          }))}
        />
      </Section>
      <Section title="شهرها">
        <Rows
          rows={summary.cities.map((city) => ({
            label: city.label,
            hint: countryLabel(city.country),
            value: faNumber(city.views),
          }))}
        />
      </Section>
      <Section title="دستگاه">
        <Rows rows={summary.devices.map((device) => ({ label: device.label, value: faNumber(device.views) }))} />
      </Section>
      <Section title="سیستم‌عامل">
        <Rows
          rows={summary.operatingSystems.map((system) => ({
            label: system.label,
            value: faNumber(system.views),
          }))}
        />
      </Section>
      <div className="lg:col-span-2">
        <Section title="صفحه‌ها">
          <Rows rows={summary.paths.map((path) => ({ label: path.label, value: faNumber(path.views) }))} />
        </Section>
      </div>
    </div>
  )
}

export default async function AdminVisitsPage(
  props: {
    searchParams: Promise<{ days?: string }>
  }
) {
  const searchParams = await props.searchParams;
  const principal = await requireAdminPage('sessions.view')
  if (!principal) return notFound()

  const requested = Number(searchParams.days)
  const days = (WINDOWS as readonly number[]).includes(requested) ? requested : 7

  let summary: VisitSummary | null = null
  try {
    summary = await readVisits(days)
  } catch {
    summary = null
  }

  const today = new Date().toISOString().slice(0, 10)
  const todayViews = summary?.days.find((day) => day.day === today)?.views ?? 0

  return (
    <AdminShell
      active="visits"
      permissions={principal.permissions}
      title="بازدیدها"
      description="هر بازدید یک بار نمایش صفحه است، نه یک نفر: هیچ شناسه‌ای از بازدیدکننده ذخیره نمی‌شود."
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {WINDOWS.map((window) => (
            <Link
              key={window}
              href={`/admin/visits?days=${window}`}
              className={`rounded-[4px] px-3 py-1.5 text-[11px] font-bold transition-colors ${
                window === days
                  ? 'bg-[#2F6A66] text-[#E8E2D4]'
                  : 'bg-[#2F2C29] text-[#b9b5ae] hover:text-[#E8E2D4]'
              }`}
            >
              {faNumber(window)} روز
            </Link>
          ))}
        </div>

        {!summary ? (
          <p className="rounded-[4px] bg-[#2F2C29] px-4 py-3 text-sm text-[#e6e3de] ring-1 ring-inset ring-[#3f3b38]">
            دادهٔ بازدیدها در دسترس نیست.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Card title="امروز" value={faNumber(todayViews)} hint="بازدید صفحه" />
              <Card title="کل بازدیدها" value={faNumber(summary.totalViews)} hint={`در ${faNumber(days)} روز`} />
              <Card title="کل زمان" value={`${minutes(summary.totalSeconds)} دقیقه`} />
              <Card
                title="میانگین هر بازدید"
                value={
                  summary.totalViews > 0
                    ? `${faNumber(Math.round(summary.totalSeconds / summary.totalViews))} ثانیه`
                    : '—'
                }
              />
            </div>
            <Tables summary={summary} />
          </>
        )}
      </div>
    </AdminShell>
  )
}
