'use client'

import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import { CalendarClock, Check, Loader2, Swords, X } from 'lucide-react'

import { ClubDateTimePicker } from '@/components/clubs/club-date-time-picker'
import { ClubDialogLayer } from '@/components/clubs/club-dialog-layer'
import { ClubEmblem } from '@/components/clubs/club-emblem'
import { showAppToast } from '@/components/ui/app-toast'
import { formatArenaTimeControl } from '@/lib/arena/category'
import { formatArenaSchedule } from '@/lib/arena/schedule'
import {
  CLUB_CHALLENGE_DESCRIPTION_MAX,
  parseClubChallengeTimeControl,
  validateClubChallengeInput,
} from '@/lib/clubs/challenges'
import {
  ClubClientError,
  fetchClubChallengeInbox,
  respondClubChallenge,
  sendClubChallenge,
} from '@/lib/clubs/client'
import type {
  ClubChallengeInbox,
  ClubChallengeStatus,
  ClubChallengeView,
} from '@/lib/clubs/types'

const inputClass =
  'club-input w-full rounded-xl border px-3 py-2.5 text-sm outline-none transition'
const labelClass = 'club-label block space-y-2 text-xs font-bold'
const primaryButton =
  'club-btn-primary inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-50'
const secondaryButton =
  'club-btn-secondary inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50'
const dangerButton =
  'club-btn-danger inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50'

const CATEGORY_LABEL = {
  bullet: 'بولت',
  blitz: 'بلیتز',
  rapid: 'راپید',
} as const

const STATUS_LABEL: Record<ClubChallengeStatus, string> = {
  pending: 'در انتظار',
  accepted: 'تایید شده',
  rejected: 'رد شده',
}

function statusBadgeClass(status: ClubChallengeStatus): string {
  if (status === 'accepted') {
    return 'border-emerald-400/40 bg-emerald-400/10 text-emerald-200'
  }
  if (status === 'rejected') {
    return 'border-rose-400/40 bg-rose-400/10 text-rose-200'
  }
  return 'club-badge-leader'
}

function defaultSchedule(): { startsAt: string; endsAt: string } {
  const step = 30 * 60 * 1000
  const startMs = Math.ceil((Date.now() + 60 * 60 * 1000) / step) * step
  return {
    startsAt: new Date(startMs).toISOString(),
    endsAt: new Date(startMs + 2 * 60 * 60 * 1000).toISOString(),
  }
}

export function ChallengeComposeDialog({
  club,
  onClose,
}: {
  club: { id: string; name: string }
  onClose: () => void
}) {
  const titleId = useId()
  const [schedule] = useState(defaultSchedule)
  const [startsAt, setStartsAt] = useState(schedule.startsAt)
  const [endsAt, setEndsAt] = useState(schedule.endsAt)
  const [timeControl, setTimeControl] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const preview = useMemo(
    () => (timeControl.trim() ? parseClubChallengeTimeControl(timeControl) : null),
    [timeControl],
  )

  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault()
      if (busy) return
      const validation = validateClubChallengeInput({
        startsAt,
        endsAt,
        timeControl,
        description,
      })
      if (!validation.ok) {
        setError(validation.error.message)
        return
      }
      setBusy(true)
      setError(null)
      try {
        await sendClubChallenge(club.id, {
          startsAt: validation.value.startsAt,
          endsAt: validation.value.endsAt,
          timeControl,
          description: validation.value.description,
        })
        showAppToast(`درخواست چالش برای «${club.name}» ارسال شد.`, 'success')
        onClose()
      } catch (sendError: unknown) {
        setError(
          sendError instanceof ClubClientError
            ? sendError.message
            : 'ارسال درخواست چالش ممکن نشد.',
        )
      } finally {
        setBusy(false)
      }
    },
    [busy, club.id, club.name, description, endsAt, onClose, startsAt, timeControl],
  )

  return (
    <ClubDialogLayer onClose={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="club-dialog max-h-[90dvh] overflow-y-auto"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => void submit(event)}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id={titleId}
              className="club-dialog-title flex items-center gap-1.5 text-base font-black"
            >
              <Swords className="h-4 w-4" />
              ارسال چالش
            </h2>
            <p className="club-dialog-message mt-1 text-[11px]">
              درخواست برای باشگاه «{club.name}» فرستاده می‌شود. زمان‌ها به وقت تهران است.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن ارسال چالش"
            className="club-btn-ghost rounded-lg border p-1.5 transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error ? (
          <div className="club-error mt-4 rounded-xl border px-3 py-2 text-xs">{error}</div>
        ) : null}

        <div className="mt-4 space-y-3">
          <div className={labelClass}>
            <span>زمان شروع</span>
            <ClubDateTimePicker
              value={startsAt}
              onChange={setStartsAt}
              disabled={busy}
              testId="club-challenge-start"
            />
          </div>
          <div className={labelClass}>
            <span>زمان پایان</span>
            <ClubDateTimePicker
              value={endsAt}
              onChange={setEndsAt}
              disabled={busy}
              testId="club-challenge-end"
            />
          </div>
          <label className={labelClass}>
            <span>کنترل زمان مسابقه</span>
            <input
              value={timeControl}
              onChange={(event) => setTimeControl(event.target.value)}
              placeholder="1|2 bullet"
              dir="ltr"
              disabled={busy}
              className={`${inputClass} text-left`}
              data-testid="club-challenge-time-control"
            />
          </label>
          <div className="club-subtle flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[11px]">
            <span className="club-muted">مثلاً 1|2 bullet یا 3+2 blitz</span>
            {preview?.ok ? (
              <span className="club-gold font-bold" dir="ltr">
                {formatArenaTimeControl(preview.value.timeControlMs, preview.value.incrementMs)}{' '}
                {CATEGORY_LABEL[preview.value.category]}
              </span>
            ) : null}
          </div>
          <label className={labelClass}>
            <span>توضیحات (اختیاری)</span>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={3}
              maxLength={CLUB_CHALLENGE_DESCRIPTION_MAX}
              disabled={busy}
              className={`${inputClass} resize-none`}
              data-testid="club-challenge-description"
            />
            <span className="club-muted block text-left text-[10px]" dir="ltr">
              {description.length}/{CLUB_CHALLENGE_DESCRIPTION_MAX}
            </span>
          </label>
        </div>

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={secondaryButton}>
            انصراف
          </button>
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Swords className="h-4 w-4" />
            )}
            ارسال چالش
          </button>
        </div>
      </form>
    </ClubDialogLayer>
  )
}

export function ChallengeInboxDialog({
  club,
  canRespond,
  onClose,
  onChanged,
}: {
  club: { id: string; name: string }
  canRespond: boolean
  onClose: () => void
  onChanged?: (pendingCount: number) => void
}) {
  const titleId = useId()
  const [inbox, setInbox] = useState<ClubChallengeInbox | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [responding, setResponding] = useState<{
    id: string
    action: 'accept' | 'reject'
  } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setInbox(await fetchClubChallengeInbox(club.id))
    } catch (loadError: unknown) {
      setError(
        loadError instanceof ClubClientError
          ? loadError.message
          : 'دریافت چالش‌ها ممکن نشد.',
      )
    } finally {
      setLoading(false)
    }
  }, [club.id])

  useEffect(() => {
    void load()
  }, [load])

  const respond = useCallback(
    async (challenge: ClubChallengeView, action: 'accept' | 'reject') => {
      if (responding) return
      setResponding({ id: challenge.id, action })
      setError(null)
      try {
        const result = await respondClubChallenge(club.id, challenge.id, action)
        setInbox((current) =>
          current
            ? {
                ...current,
                challenges: current.challenges.map((row) =>
                  row.id === result.challenge.id ? result.challenge : row,
                ),
                pendingCount: result.pendingCount,
              }
            : current,
        )
        showAppToast(
          action === 'accept' ? 'چالش تایید شد.' : 'چالش رد شد.',
          action === 'accept' ? 'success' : 'info',
        )
        onChanged?.(result.pendingCount)
      } catch (respondError: unknown) {
        setError(
          respondError instanceof ClubClientError
            ? respondError.message
            : 'بررسی چالش ممکن نشد.',
        )
      } finally {
        setResponding(null)
      }
    },
    [club.id, onChanged, responding],
  )

  const pendingCount = inbox?.pendingCount ?? 0

  return (
    <ClubDialogLayer onClose={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="club-dialog max-h-[90dvh] overflow-y-auto"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id={titleId}
              className="club-dialog-title flex items-center gap-1.5 text-base font-black"
            >
              <Swords className="h-4 w-4" />
              چالش‌های باشگاه
            </h2>
            <p className="club-dialog-message mt-1 text-[11px]">
              درخواست‌های رسیده به «{club.name}»
              {pendingCount > 0
                ? ` — ${pendingCount.toLocaleString('fa-IR')} در انتظار بررسی`
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن چالش‌ها"
            className="club-btn-ghost rounded-lg border p-1.5 transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error ? (
          <div className="club-error mt-4 rounded-xl border px-3 py-2 text-xs">{error}</div>
        ) : null}

        {loading ? (
          <div className="club-soft flex items-center justify-center py-12 text-sm">
            <Loader2 className="club-gold ml-2 h-5 w-5 animate-spin" />
            در حال خواندن چالش‌ها…
          </div>
        ) : !inbox || inbox.challenges.length === 0 ? (
          <div className="club-soft py-12 text-center text-sm">
            هنوز درخواست چالشی به این باشگاه نرسیده است.
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {inbox.challenges.map((challenge) => (
              <article
                key={challenge.id}
                className="club-card rounded-xl border p-3"
                data-testid="club-challenge-row"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <ClubEmblem emblem={challenge.fromClub.emblem} size="sm" />
                    <div className="min-w-0">
                      <p className="club-ink truncate text-sm font-black">
                        {challenge.fromClub.name}
                      </p>
                      <p className="club-muted text-[10px]" dir="ltr">
                        {challenge.fromClub.tag}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-bold ${statusBadgeClass(challenge.status)}`}
                  >
                    {STATUS_LABEL[challenge.status]}
                  </span>
                </div>

                <div className="club-soft mt-3 flex items-start gap-1.5 text-[11px] leading-6">
                  <CalendarClock className="club-gold mt-1 h-3.5 w-3.5 shrink-0" />
                  <span>{formatArenaSchedule(challenge.startsAt, challenge.endsAt)}</span>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="club-chip rounded-md border px-2 py-0.5 text-[10px] font-bold" dir="ltr">
                    {formatArenaTimeControl(challenge.timeControlMs, challenge.incrementMs)}
                  </span>
                  <span className="club-chip rounded-md border px-2 py-0.5 text-[10px] font-bold">
                    {CATEGORY_LABEL[challenge.category]}
                  </span>
                </div>

                {challenge.description ? (
                  <p className="club-soft mt-2 whitespace-pre-wrap break-words text-[11px] leading-6">
                    {challenge.description}
                  </p>
                ) : null}

                {challenge.status === 'pending' ? (
                  canRespond ? (
                    <div className="mt-3 flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => void respond(challenge, 'reject')}
                        disabled={responding !== null}
                        className={dangerButton}
                      >
                        {responding?.id === challenge.id && responding.action === 'reject' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : null}
                        رد
                      </button>
                      <button
                        type="button"
                        onClick={() => void respond(challenge, 'accept')}
                        disabled={responding !== null}
                        className={primaryButton}
                      >
                        {responding?.id === challenge.id && responding.action === 'accept' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-4 w-4" />
                        )}
                        تایید
                      </button>
                    </div>
                  ) : (
                    <p className="club-muted mt-3 text-[10px]">
                      در انتظار بررسی مدیر باشگاه
                    </p>
                  )
                ) : null}
              </article>
            ))}
          </div>
        )}
      </div>
    </ClubDialogLayer>
  )
}
