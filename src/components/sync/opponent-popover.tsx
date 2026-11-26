'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ExternalLink } from 'lucide-react'
import { formatPersianDate, toPersianDigits } from '@/lib/news/format'
import type { LinkedAccountProfile, LinkedRating, SyncProvider, TimeClass } from '@/lib/sync/types'

interface Owner {
  username: string
  kind: 'account' | 'guest'
}

interface OpponentRecord {
  /** From the owner's side, the same direction as `result` on the stored game. */
  win: number
  loss: number
  draw: number
  games: number
}

interface OpponentProfileResponse {
  provider: SyncProvider
  username: string
  profile: LinkedAccountProfile | null
  ratings: Partial<Record<TimeClass, LinkedRating>>
  totalGames: number | null
  record: OpponentRecord
  profileUrl: string
  profileError: string | null
}

const TIME_CLASS_LABELS: Record<TimeClass, string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Classical',
  daily: 'Daily',
  correspondence: 'Correspondence',
}

const PROVIDER_LABELS: Record<SyncProvider, string> = {
  lichess: 'lichess',
  chesscom: 'chess.com',
}

function initialAvatar(name: string): { background: string; letter: string } {
  const seed = Array.from(name).reduce(
    (total, character) => (total * 31 + character.charCodeAt(0)) % 360,
    0
  )
  return {
    background: `hsl(${seed} 45% 22%)`,
    letter: Array.from(name.trim())[0]?.toUpperCase() ?? '?',
  }
}

function Avatar({ name, src }: { name: string; src: string | null }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
  }, [src])
  const fallback = initialAvatar(name)
  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        width={56}
        height={56}
        onError={() => setFailed(true)}
        className="h-14 w-14 shrink-0 rounded-xl border border-[#3A3A3A] object-cover"
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className="grid h-14 w-14 shrink-0 place-items-center rounded-xl border border-[#3A3A3A] text-lg font-black text-white"
      style={{ background: fallback.background }}
    >
      {fallback.letter}
    </span>
  )
}

export function OpponentPopoverTrigger({
  username,
  provider,
  owner,
  rating,
  timeClass,
  gameId,
}: {
  username: string
  provider: SyncProvider
  owner: Owner
  rating: number | null
  timeClass: TimeClass | null
  gameId: string
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [placement, setPlacement] = useState<{
    left: number
    top?: number
    bottom?: number
    width: number
  } | null>(null)
  const [data, setData] = useState<OpponentProfileResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const updatePlacement = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const width = Math.min(340, window.innerWidth - 16)
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8))
    const opensUp = rect.top > window.innerHeight * 0.55
    setPlacement(
      opensUp
        ? { left, bottom: window.innerHeight - rect.top + 8, width }
        : { left, top: rect.bottom + 8, width }
    )
  }, [])

  const close = useCallback(() => setOpen(false), [])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    const query = new URLSearchParams({
      owner: owner.username,
      ownerKind: owner.kind,
      provider,
      username,
    })
    fetch(`/api/sync/opponent?${query.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json().catch(() => ({}))) as
          | OpponentProfileResponse
          | { error?: { message?: string } }
        if (!response.ok) {
          throw new Error(
            'error' in payload
              ? payload.error?.message ?? 'دریافت اطلاعات بازیکن ممکن نشد.'
              : 'دریافت اطلاعات بازیکن ممکن نشد.'
          )
        }
        return payload as OpponentProfileResponse
      })
      .then((payload) => {
        if (!cancelled) setData(payload)
      })
      .catch((cause: unknown) => {
        if (!cancelled && !(cause instanceof DOMException && cause.name === 'AbortError')) {
          setLoadError(cause instanceof Error ? cause.message : 'دریافت اطلاعات بازیکن ممکن نشد.')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [open, owner.kind, owner.username, provider, username])

  useEffect(() => {
    if (!open) return
    updatePlacement()
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      close()
      triggerRef.current?.focus()
    }
    const onViewportChange = () => updatePlacement()
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
    }
  }, [open, close, updatePlacement])

  const profile = data?.profile ?? null
  const displayUsername = data?.username ?? username
  const ratingValue = timeClass
    ? data?.ratings?.[timeClass]?.rating ?? rating
    : rating
  const joinedAt = profile?.joinedAt ? formatPersianDate(profile.joinedAt) : null
  // The API reports results from the owner's side; this card describes the opponent.
  const opponentRecord = data
    ? { win: data.record.loss, draw: data.record.draw, loss: data.record.win }
    : null
  const profileUrl =
    data?.profileUrl ??
    (provider === 'lichess'
      ? `https://lichess.org/@/${encodeURIComponent(username)}`
      : `https://www.chess.com/member/${encodeURIComponent(username)}`)

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        dir="ltr"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation()
          if (open) {
            setOpen(false)
            return
          }
          updatePlacement()
          setOpen(true)
        }}
        data-testid={`sync-opponent-${gameId}`}
        title={username}
        className="max-w-[12rem] truncate rounded-sm font-semibold underline-offset-2 transition hover:text-white hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7DD3FC]"
      >
        {username}
      </button>

      {open && placement
        ? createPortal(
            <div
              ref={panelRef}
              role="dialog"
              aria-label={`اطلاعات ${displayUsername}`}
              data-testid="sync-opponent-popover"
              dir="rtl"
              style={{
                position: 'fixed',
                left: placement.left,
                width: placement.width,
                maxHeight: 'min(70vh, 430px)',
                overflowY: 'auto',
                ...(placement.top !== undefined
                  ? { top: placement.top }
                  : { bottom: placement.bottom }),
              }}
              className="z-50 overflow-hidden rounded-xl border border-[#3A3A3A] bg-[#1E1E1E] text-slate-100 shadow-[0_18px_50px_rgba(0,0,0,0.55)]"
            >
              <div className="flex items-start gap-3 p-4">
                <Avatar name={displayUsername} src={profile?.avatarUrl ?? null} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      dir="ltr"
                      className="truncate text-sm font-bold text-slate-100"
                      data-testid="sync-opponent-popover-username"
                    >
                      {displayUsername}
                    </span>
                    {profile?.title ? (
                      <span className="rounded bg-[#333333] px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                        {profile.title}
                      </span>
                    ) : null}
                  </div>
                  {profile?.displayName ? (
                    <p className="mt-0.5 truncate text-xs text-slate-400" dir="ltr">
                      {profile.displayName}
                    </p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
                    {typeof ratingValue === 'number' ? (
                      <span className="rounded bg-[#2A2A2A] px-1.5 py-0.5 font-semibold text-slate-200">
                        {timeClass ? TIME_CLASS_LABELS[timeClass] : 'امتیاز'}{' '}
                        {toPersianDigits(String(ratingValue))}
                      </span>
                    ) : null}
                    <span className="text-[10px] uppercase tracking-wide text-[#8A8A8A]">
                      {PROVIDER_LABELS[provider]}
                    </span>
                    {joinedAt ? <span>عضو از {joinedAt}</span> : null}
                    {typeof data?.totalGames === 'number' ? (
                      <span>{toPersianDigits(String(data.totalGames))} بازی</span>
                    ) : null}
                  </div>
                  {loading ? (
                    <p className="mt-2 text-[10px] text-[#8A8A8A]">در حال خواندن پروفایل…</p>
                  ) : null}
                  {loadError ? (
                    <p className="mt-2 text-[10px] text-rose-300">{loadError}</p>
                  ) : null}
                  {data?.profileError ? (
                    <p className="mt-2 text-[10px] text-amber-300">{data.profileError}</p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={close}
                  aria-label="بستن"
                  data-testid="sync-opponent-popover-close"
                  className="shrink-0 rounded-full border border-[#3A3A3A] px-2 text-xs font-bold leading-5 text-slate-400 transition hover:border-[#8A8A8A] hover:text-slate-100"
                >
                  ×
                </button>
              </div>

              <div className="border-t border-[#3A3A3A] px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-300">رکورد حریف در برابر شما</span>
                  <span
                    className="flex items-center gap-1 text-sm font-bold"
                    dir="ltr"
                    data-testid="sync-opponent-popover-record"
                  >
                    {opponentRecord ? (
                      <>
                        <span className="text-emerald-400">
                          {toPersianDigits(String(opponentRecord.win))}
                        </span>
                        <span className="text-slate-600">/</span>
                        <span className="text-slate-200">
                          {toPersianDigits(String(opponentRecord.draw))}
                        </span>
                        <span className="text-slate-600">/</span>
                        <span className="text-rose-300">
                          {toPersianDigits(String(opponentRecord.loss))}
                        </span>
                      </>
                    ) : (
                      <span className="text-slate-500">…</span>
                    )}
                  </span>
                </div>
                <p className="mt-1 text-[10px] text-[#8A8A8A]">
                  برد / مساوی / باخت حریف در بازی‌های واردشده
                </p>
              </div>

              <div className="flex gap-2 border-t border-[#3A3A3A] p-3">
                <a
                  href={profileUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  data-testid="sync-opponent-popover-link"
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-[4px] bg-[#2F6A66] px-3 py-2 text-xs font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px]"
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                  مشاهده در {PROVIDER_LABELS[provider]}
                </a>
                <button
                  type="button"
                  onClick={close}
                  className="rounded-[4px] border border-[#3A3A3A] px-3 py-2 text-xs font-semibold text-slate-300 transition hover:bg-[#333333] hover:text-slate-100"
                >
                  بستن
                </button>
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  )
}
