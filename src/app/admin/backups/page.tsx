import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'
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
  const jar = cookies()
  if (!(await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value))) {
    return notFound()
  }

  let runs: BackupRun[] = []
  let unavailable: string | null = null
  try {
    runs = await listBackupRuns(20)
  } catch (error) {
    unavailable =
      error instanceof AdminDataUnavailableError
        ? error.message
        : 'وضعیت بکاپ‌ها خوانده نشد.'
  }

  const lastBackup = runs.find((run) => run.kind === 'backup')
  const lastRestore = runs.find((run) => run.kind === 'restore_test')

  return (
    <AdminShell
      active="backups"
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
                  {runs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                        ردیفی ثبت نشده است.
                      </td>
                    </tr>
                  ) : (
                    runs.map((run) => (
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
