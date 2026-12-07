'use client'

import { useCallback, useEffect, useState } from 'react'
import type {
  ClientAnalysisRow,
  MultiAccountAlertRow,
  PlayBanAppealRow,
  PlayBanRow,
} from '@/lib/chess/anti-cheat/fair-play'
import { faDateTime, faNumber } from '@/components/admin/admin-format'

/**
 * The fair-play desk: what the browser claimed, what the server measured, and the
 * bans an administrator has issued.
 *
 * A disagreement is shown, not punished. The button that issues a ban is a
 * deliberate second step with a written reason, because the evidence is
 * statistical and a wrong six-month ban locks an honest person out.
 */

const inputClass =
  'w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none placeholder:text-slate-500 focus:border-cyan-400'
const buttonClass =
  'rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50'
const primaryButtonClass =
  'rounded-xl bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50'

const AGREEMENT_LABELS: Record<string, { label: string; className: string }> = {
  match: { label: 'هم‌خوان', className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' },
  overclaim: { label: 'ادعای بیشتر', className: 'border-sky-500/40 bg-sky-500/10 text-sky-200' },
  mismatch: { label: 'ناهم‌خوان', className: 'border-rose-500/40 bg-rose-500/10 text-rose-200' },
}

const VERDICT_LABELS: Record<string, string> = {
  clean: 'سالم',
  watch: 'قابل توجه',
  flagged: 'مشکوک',
}

function AgreementBadge({ agreement }: { agreement: string | null }) {
  if (!agreement) {
    return (
      <span className="inline-flex rounded-full border border-slate-600 bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-400">
        بررسی‌نشده
      </span>
    )
  }
  const meta = AGREEMENT_LABELS[agreement] ?? {
    label: agreement,
    className: 'border-slate-600 bg-slate-800 text-slate-300',
  }
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${meta.className}`}
    >
      {meta.label}
    </span>
  )
}

export function PlayBansManager() {
  const [bans, setBans] = useState<PlayBanRow[]>([])
  const [claims, setClaims] = useState<ClientAnalysisRow[]>([])
  const [multiAccounts, setMultiAccounts] = useState<MultiAccountAlertRow[]>([])
  const [appeals, setAppeals] = useState<PlayBanAppealRow[]>([])
  const [reviewReason, setReviewReason] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [username, setUsername] = useState('')
  const [months, setMonths] = useState(6)
  const [reason, setReason] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch('/api/admin/play-bans', { cache: 'no-store' })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        setError(payload?.error?.message ?? 'خواندن داده‌ها ممکن نشد.')
        return
      }
      setBans((payload?.bans ?? []) as PlayBanRow[])
      setClaims((payload?.claims ?? []) as ClientAnalysisRow[])
      setMultiAccounts((payload?.multiAccounts ?? []) as MultiAccountAlertRow[])
      setAppeals((payload?.appeals ?? []) as PlayBanAppealRow[])
    } catch {
      setError('ارتباط با سرور برقرار نشد.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const post = useCallback(
    async (body: Record<string, unknown>, done: string) => {
      setBusy(true)
      setError(null)
      setNotice(null)
      try {
        const response = await fetch('/api/admin/play-bans', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const payload = await response.json().catch(() => null)
        if (!response.ok) {
          setError(payload?.error?.message ?? 'ثبت تغییر ممکن نشد.')
          return
        }
        setNotice(done)
        await load()
      } catch {
        setError('ارتباط با سرور برقرار نشد.')
      } finally {
        setBusy(false)
      }
    },
    [load],
  )

  const issueBan = useCallback(
    (body: { username?: string; playerKey?: string }, label: string) => {
      if (!reason.trim()) {
        setError('برای منع، دلیل را بنویسید.')
        return
      }
      void post(
        { action: 'ban', ...body, months, reason: reason.trim() },
        `منع برای ${label} ثبت شد.`,
      )
    },
    [months, post, reason],
  )

  const now = Date.now()
  const activeBans = bans.filter(
    (ban) => ban.liftedAt === null && new Date(ban.bannedUntil).getTime() > now,
  )

  return (
    <section className="space-y-4" data-testid="admin-play-bans">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
        <h2 className="text-sm font-bold">منع از بازی آنلاین</h2>
        <p className="mt-1 text-[11px] leading-5 text-slate-400">
          پس از بررسی شواهد (تحلیل سمت سرور و اختلاف با ادعای مرورگر) اعمال می‌شود. منع
          فقط حساب ثبت‌شده را می‌گیرد؛ مهمان با مرورگر تازه دور می‌زند.
        </p>
        <div className="mt-3 grid gap-2 md:grid-cols-[1fr_120px_2fr_auto]">
          <input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="نام کاربری"
            className={inputClass}
            aria-label="نام کاربری برای منع"
          />
          <select
            value={months}
            onChange={(event) => setMonths(Number(event.target.value))}
            className={inputClass}
            aria-label="مدت منع"
          >
            {[1, 3, 6, 12].map((value) => (
              <option key={value} value={value}>
                {faNumber(value)} ماه
              </option>
            ))}
          </select>
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="دلیل منع"
            className={inputClass}
            aria-label="دلیل منع"
          />
          <button
            type="button"
            disabled={busy || username.trim().length === 0}
            onClick={() => issueBan({ username: username.trim() }, username.trim())}
            className={primaryButtonClass}
          >
            اعمال منع
          </button>
        </div>
      </div>

      {error ? (
        <p className="rounded-2xl border border-rose-700/60 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="rounded-2xl border border-emerald-700/60 bg-emerald-950/40 px-4 py-3 text-xs text-emerald-200">
          {notice}
        </p>
      ) : null}

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60">
        <div className="border-b border-slate-800 px-4 py-3">
          <h2 className="text-sm font-bold">منع‌های فعال</h2>
          <p className="mt-1 text-[11px] text-slate-500">
            {loading ? 'در حال خواندن…' : `${faNumber(activeBans.length)} منع فعال`}
          </p>
        </div>
        {activeBans.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-slate-500">منع فعالی نیست.</p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {activeBans.map((ban) => (
              <li
                key={ban.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-mono text-slate-200" dir="ltr">
                    {ban.playerKey}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-400">
                    تا {faDateTime(ban.bannedUntil)} · {ban.reason}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void post(
                      { action: 'lift', id: ban.id, reason: 'رفع دستی توسط مدیر' },
                      'منع برداشته شد.',
                    )
                  }
                  className={buttonClass}
                >
                  رفع منع
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60">
        <div className="border-b border-slate-800 px-4 py-3">
          <h2 className="text-sm font-bold">هشدارهای چنداکانتی</h2>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">
            یک مرورگر یا شبکه که بیش از یک حساب روی آن دیده شده. مرورگر مشترک شواهد
            قوی‌تری از شبکه مشترک است (خانواده یا مدرسه یک آدرس دارند).
          </p>
          <input
            value={reviewReason}
            onChange={(event) => setReviewReason(event.target.value)}
            placeholder="یادداشت بررسی (اختیاری)"
            className={`${inputClass} mt-2`}
            aria-label="یادداشت بررسی"
          />
        </div>
        {multiAccounts.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-slate-500">هشدار بازی نشده است.</p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {multiAccounts.map((alert) => (
              <li key={alert.id} className="space-y-2 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                    {alert.kind === 'browser' ? 'مرورگر مشترک' : 'شبکه مشترک'}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {faNumber(alert.distinctPlayers)} حساب · آخرین مشاهده {faDateTime(alert.lastSeenAt)}
                  </span>
                </div>
                <p className="font-mono text-[11px] text-slate-400" dir="ltr">
                  {alert.fingerprint}
                </p>
                <p className="text-slate-300" dir="auto">
                  {(alert.usernames.length ? alert.usernames : alert.playerKeys).join(' / ')}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void post(
                        { action: 'alert-status', id: alert.id, status: 'confirmed', reason: reviewReason },
                        'هشدار تأیید شد.',
                      )
                    }
                    className={buttonClass}
                  >
                    تأیید
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void post(
                        { action: 'alert-status', id: alert.id, status: 'dismissed', reason: reviewReason },
                        'هشدار رد شد.',
                      )
                    }
                    className={buttonClass}
                  >
                    رد
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60">
        <div className="border-b border-slate-800 px-4 py-3">
          <h2 className="text-sm font-bold">اعتراض‌های بازیکنان</h2>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">
            پذیرش اعتراض، منع مربوط را هم برمی‌دارد. رد آن منع را نگه می‌دارد.
          </p>
        </div>
        {appeals.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-slate-500">اعتراض بازی نشده است.</p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {appeals.map((appeal) => (
              <li key={appeal.id} className="space-y-2 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-slate-300" dir="ltr">
                    {appeal.username ?? appeal.playerKey}
                  </span>
                  <span className="text-[10px] text-slate-500">{faDateTime(appeal.createdAt)}</span>
                </div>
                <p className="whitespace-pre-wrap leading-6 text-slate-300">{appeal.message}</p>
                {appeal.contact ? (
                  <p className="text-[11px] text-slate-400" dir="auto">
                    راه ارتباطی: {appeal.contact}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void post(
                        { action: 'appeal-decision', id: appeal.id, decision: 'approved', reason: reviewReason },
                        'اعتراض پذیرفته و منع برداشته شد.',
                      )
                    }
                    className={primaryButtonClass}
                  >
                    پذیرش و رفع منع
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void post(
                        { action: 'appeal-decision', id: appeal.id, decision: 'rejected', reason: reviewReason },
                        'اعتراض رد شد.',
                      )
                    }
                    className={buttonClass}
                  >
                    رد
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60">
        <div className="border-b border-slate-800 px-4 py-3">
          <h2 className="text-sm font-bold">ادعاهای تحلیل مرورگر</h2>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">
            میانگین از دست رفتن سنتی‌پاون که مرورگر ادعا کرده، در برابر آنچه سرور اندازه
            گرفته. «ناهم‌خوان» یعنی ادعا بدتر از واقعیت بوده است.
          </p>
        </div>
        {claims.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-slate-500">
            هنوز ادعایی ثبت نشده است.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[52rem] text-right text-xs">
              <thead className="bg-slate-950/40 text-slate-500">
                <tr>
                  <th className="px-4 py-2 font-bold">اتاق</th>
                  <th className="px-4 py-2 font-bold">بازیکن</th>
                  <th className="px-4 py-2 font-bold">ادعا (سفید/سیاه)</th>
                  <th className="px-4 py-2 font-bold">سرور (سفید/سیاه)</th>
                  <th className="px-4 py-2 font-bold">حکم سرور</th>
                  <th className="px-4 py-2 font-bold">نتیجه</th>
                  <th className="px-4 py-2 font-bold">زمان</th>
                  <th className="px-4 py-2 font-bold" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {claims.map((claim) => (
                  <tr key={claim.id} className="align-top">
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-300" dir="ltr">
                      {claim.roomId}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-400" dir="ltr">
                      {claim.playerKey}
                    </td>
                    <td className="px-4 py-3 text-slate-300">
                      {claim.whiteMeanCpLoss === null ? '—' : claim.whiteMeanCpLoss}
                      {' / '}
                      {claim.blackMeanCpLoss === null ? '—' : claim.blackMeanCpLoss}
                    </td>
                    <td className="px-4 py-3 text-slate-300">
                      {claim.serverWhiteMeanCpLoss === null ? '—' : claim.serverWhiteMeanCpLoss}
                      {' / '}
                      {claim.serverBlackMeanCpLoss === null ? '—' : claim.serverBlackMeanCpLoss}
                    </td>
                    <td className="px-4 py-3 text-slate-400">
                      {claim.serverVerdict
                        ? (VERDICT_LABELS[claim.serverVerdict] ?? claim.serverVerdict)
                        : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <AgreementBadge agreement={claim.agreement} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-500">
                      {faDateTime(claim.submittedAt)}
                    </td>
                    <td className="px-4 py-3">
                      {claim.agreement === 'mismatch' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (!reason.trim()) {
                              setError('برای منع، دلیل را در فرم بالا بنویسید.')
                              return
                            }
                            issueBan({ playerKey: claim.playerKey }, claim.playerKey)
                          }}
                          className={buttonClass}
                        >
                          منع
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}
