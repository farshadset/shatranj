import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requireAdminPage } from '@/lib/admin/guard'
import { AdminShell } from '@/components/admin/admin-shell'
import { AdminBackupControls } from '@/components/admin/admin-backup-controls'
import {
  AdminDataUnavailableError,
  listBackupRuns,
  type BackupRun,
} from '@/lib/admin/data'
import { faDateTime, faNumber } from '@/components/admin/admin-format'

export const metadata: Metadata = {
  title: 'بکاپ‌ها | پنل مدیریت',
  description: 'وضعیت بکاپ روزانه و تست ریستور ماهانه.',
}

export const dynamic = 'force-dynamic'

const STATUS_LABELS: Record<BackupRun['status'], string> = {
  requested: 'در صف',
  running: 'در حال اجرا',
  succeeded: 'موفق',
  failed: 'ناموفق',
}

const STATUS_CLASSES: Record<BackupRun['status'], string> = {
  requested: 'border-sky-500/40 bg-sky-500/10 text-sky-200',
  running: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  succeeded: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  failed: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
}

const KIND_LABELS: Record<BackupRun['kind'], string> = {
  backup: 'بکاپ',
  restore_test: 'تست ریستور',
}

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** How long ago an ISO timestamp was, or null when there is none to read. */
function ageOf(iso: string | null): number | null {
  if (!iso) return null
  const value = Date.parse(iso)
  if (!Number.isFinite(value)) return null
  return Math.max(0, Date.now() - value)
}

function faAge(ms: number): string {
  const hours = Math.floor(ms / HOUR_MS)
  if (hours < 1) return 'کمتر از یک ساعت'
  if (hours < 48) return `${faNumber(hours)} ساعت`
  return `${faNumber(Math.floor(hours / 24))} روز`
}

type BackupHealth = {
  tone: 'ok' | 'warn' | 'bad'
  lines: string[]
}

/**
 * The one-glance answer for the admin: is the daily dump still arriving, does it
 * have an offsite copy, and has anyone proved a dump can be restored?
 *
 * The thresholds are the promises the host script makes, not arbitrary colours:
 * the dump runs daily, so 36 hours is late and 72 is broken; the restore test runs
 * monthly, so 45 days is late and 90 is broken. A missing backup is bad, never
 * just a warning: there is nothing to restore from.
 */
function backupHealth(
  backupAge: number | null,
  restoreAge: number | null,
  latestFailed: boolean,
  offsite: string | null,
): BackupHealth {
  const lines: string[] = []
  let tone: BackupHealth['tone'] = 'ok'

  if (backupAge === null) {
    tone = 'bad'
    lines.push('هنوز بکاپ موفقی ثبت نشده است.')
  } else if (backupAge > 72 * HOUR_MS) {
    tone = 'bad'
    lines.push(`آخرین بکاپ موفق ${faAge(backupAge)} پیش بود؛ باید روزانه باشد.`)
  } else if (backupAge > 36 * HOUR_MS) {
    if (tone === 'ok') tone = 'warn'
    lines.push(`آخرین بکاپ ${faAge(backupAge)} پیش بود؛ دیرتر از روزانه.`)
  } else {
    lines.push(`آخرین بکاپ ${faAge(backupAge)} پیش.`)
  }

  if (backupAge !== null && !offsite) {
    if (tone === 'ok') tone = 'warn'
    lines.push('آخرین بکاپ کپی بیرونی ندارد؛ فقط روی سرور است.')
  } else if (offsite) {
    lines.push('کپی بیرونی ثبت شده است.')
  }

  if (latestFailed) {
    if (tone === 'ok') tone = 'warn'
    lines.push('آخرین اجرا ناموفق بود؛ خطایش را در جدول ببین.')
  }

  if (restoreAge === null) {
    if (tone === 'ok') tone = 'warn'
    lines.push('تست ریستور هنوز اجرا نشده است.')
  } else if (restoreAge > 90 * DAY_MS) {
    tone = 'bad'
    lines.push(`آخرین تست ریستور ${faAge(restoreAge)} پیش بود؛ ماهانه باید اجرا شود.`)
  } else if (restoreAge > 45 * DAY_MS) {
    if (tone === 'ok') tone = 'warn'
    lines.push(`آخرین تست ریستور ${faAge(restoreAge)} پیش بود.`)
  } else {
    lines.push(`آخرین تست ریستور ${faAge(restoreAge)} پیش.`)
  }

  return { tone, lines }
}

const HEALTH_CLASSES: Record<BackupHealth['tone'], string> = {
  ok: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  warn: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  bad: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
}

const HEALTH_TITLES: Record<BackupHealth['tone'], string> = {
  ok: 'بکاپ‌ها سالم‌اند',
  warn: 'بکاپ‌ها نیاز به بررسی دارند',
  bad: 'بکاپ‌ها در خطرند',
}

function StatusBadge({ status }: { status: BackupRun['status'] }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${
        STATUS_CLASSES[status]
      }`}
    >
      {STATUS_LABELS[status]}
    </span>
  )
}

function formatBytes(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const mb = value / (1024 * 1024)
  if (mb >= 1024) return `${faNumber(Math.round((mb / 1024) * 10) / 10)} GB`
  return `${faNumber(Math.round(mb * 10) / 10)} MB`
}

function formatDuration(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const seconds = Math.round(value / 1000)
  if (seconds < 60) return `${faNumber(seconds)} ثانیه`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return `${faNumber(minutes)} دقیقه${rest ? ` و ${faNumber(rest)} ثانیه` : ''}`
}

function detailSummary(run: BackupRun): string {
  const details = run.details
  if (!details || typeof details !== 'object' || Array.isArray(details)) return '—'
  const entries = Object.entries(details)
  if (entries.length === 0) return '—'
  return entries
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(' · ')
}

function RunCard({
  title,
  run,
  empty,
}: {
  title: string
  run: BackupRun | undefined
  empty: string
}) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <h2 className="text-xs font-bold text-slate-400">{title}</h2>
      {run ? (
        <>
          <div className="mt-2 flex items-center gap-2">
            <StatusBadge status={run.status} />
            <span className="text-xs text-slate-400">{faDateTime(run.finishedAt ?? run.requestedAt)}</span>
          </div>
          <p className="mt-2 text-xs leading-6 text-slate-300">
            {run.kind === 'backup'
              ? `${formatBytes(run.sizeBytes)} · ${run.offsite ?? 'بدون کپی بیرونی'}`
              : detailSummary(run)}
          </p>
          {run.error ? (
            <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-rose-300">{run.error}</p>
          ) : null}
        </>
      ) : (
        <p className="mt-2 text-xs leading-6 text-slate-500">{empty}</p>
      )}
    </div>
  )
}

export default async function AdminBackupsPage() {
  const principal = await requireAdminPage('backups.view')
  if (!principal) return notFound()

  let runs: BackupRun[] = []
  let unavailable: string | null = null
  try {
    // The whole list feeds the health summary, not just the table: the monthly
    // restore test would fall out of the last 20 rows in a busy month and be
    // reported as never run.
    runs = await listBackupRuns(100)
  } catch (error) {
    unavailable =
      error instanceof AdminDataUnavailableError
        ? error.message
        : 'وضعیت بکاپ‌ها خوانده نشد.'
  }

  const lastBackup = runs.find((run) => run.kind === 'backup')
  const lastRestore = runs.find((run) => run.kind === 'restore_test')
  const lastGoodBackup = runs.find(
    (run) => run.kind === 'backup' && run.status === 'succeeded',
  )
  const lastGoodRestore = runs.find(
    (run) => run.kind === 'restore_test' && run.status === 'succeeded',
  )
  const health = backupHealth(
    ageOf(lastGoodBackup?.finishedAt ?? null),
    ageOf(lastGoodRestore?.finishedAt ?? null),
    runs[0]?.status === 'failed',
    lastGoodBackup?.offsite ?? null,
  )
  const tableRuns = runs.slice(0, 20)

  return (
    <AdminShell
      active="backups"
      permissions={principal.permissions}
      title="بکاپ‌ها"
      description="بکاپ روزانهٔ دیتابیس، کپی بیرونی و تست ریستور ماهانه."
    >
      {unavailable ? (
        <div
          className="rounded-2xl border border-amber-700/60 bg-slate-900/60 p-6 text-sm"
          data-testid="admin-backups-unavailable"
        >
          <p className="font-bold text-amber-300">وضعیت بکاپ در دسترس نیست</p>
          <p className="mt-2 text-xs leading-6 text-slate-400">{unavailable}</p>
          <p className="mt-2 text-xs leading-6 text-slate-500">
            اگر مهاجرت <code className="text-amber-300">backup_runs</code> هنوز اعمال نشده، اول
            آن را اجرا کنید.
          </p>
        </div>
      ) : (
        <div className="space-y-4" data-testid="admin-backups">
          <section
            className={`rounded-2xl border p-4 ${HEALTH_CLASSES[health.tone]}`}
            data-testid="admin-backups-health"
          >
            <h2 className="text-sm font-bold">{HEALTH_TITLES[health.tone]}</h2>
            <ul className="mt-1 space-y-0.5 text-xs leading-6">
              {health.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>

          <section className="grid gap-3 md:grid-cols-2">
            <RunCard title="آخرین بکاپ" run={lastBackup} empty="هنوز بکاپی ثبت نشده است." />
            <RunCard
              title="آخرین تست ریستور"
              run={lastRestore}
              empty="هنوز تست ریستوری ثبت نشده است."
            />
          </section>

          <AdminBackupControls />

          <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60">
            <div className="border-b border-slate-800 px-4 py-3">
              <h2 className="text-sm font-bold">تاریخچه</h2>
              <p className="mt-1 text-xs text-slate-500">
                فقط ۲۰ ردیف آخر. بکاپ خودکار روزانه و تست ریستور ماهانه توسط اسکریپت میزبان
                ثبت می‌شوند.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-right text-xs">
                <thead className="bg-slate-950/40 text-slate-500">
                  <tr>
                    <th className="px-4 py-2 font-bold">نوع</th>
                    <th className="px-4 py-2 font-bold">وضعیت</th>
                    <th className="px-4 py-2 font-bold">درخواست</th>
                    <th className="px-4 py-2 font-bold">پایان</th>
                    <th className="px-4 py-2 font-bold">حجم</th>
                    <th className="px-4 py-2 font-bold">مدت</th>
                    <th className="px-4 py-2 font-bold">مقصد</th>
                  </tr>
                </thead>
                <tbody>
                  {tableRuns.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        ردیفی ثبت نشده است.
                      </td>
                    </tr>
                  ) : (
                    tableRuns.map((run) => (
                      <tr key={run.id} className="border-t border-slate-800/80 align-top">
                        <td className="px-4 py-3 font-bold text-slate-200">
                          {KIND_LABELS[run.kind]}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={run.status} />
                          {run.error ? (
                            <p className="mt-1 max-w-[240px] text-[10px] leading-4 text-rose-300">
                              {run.error}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-slate-400">{faDateTime(run.requestedAt)}</td>
                        <td className="px-4 py-3 text-slate-400">{faDateTime(run.finishedAt)}</td>
                        <td className="px-4 py-3 text-slate-300">{formatBytes(run.sizeBytes)}</td>
                        <td className="px-4 py-3 text-slate-300">{formatDuration(run.durationMs)}</td>
                        <td className="px-4 py-3 text-slate-400">
                          <span className="block max-w-[220px] truncate" title={run.offsite ?? run.filePath ?? ''}>
                            {run.offsite ?? run.filePath ?? '—'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </AdminShell>
  )
}
