'use client'

import { useState } from 'react'
import { Clock3, Crown, Swords, UserRound, X } from 'lucide-react'

import type { ClassroomParticipant } from '@/lib/classroom/types'

const MINUTE_OPTIONS = [1, 3, 5, 10, 15, 20, 30, 45, 60]
const INCREMENT_OPTIONS = [0, 1, 2, 3, 5, 10, 15, 30]

export interface ClassroomMatchStart {
  whiteId: string
  blackId: string
  timeControlMs: number
  incrementMs: number
}

function ChoiceButton({
  active,
  disabled = false,
  onClick,
  children,
}: {
  active: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={[
        'flex w-full items-center gap-2 rounded-[5px] border px-2.5 py-2 text-right text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        active
          ? 'border-[#2F6A66] bg-[#2F6A66]/20 text-[#f0f0f0]'
          : 'border-[#3f3b38] bg-[#1e1e1e] text-[#d8d3cb] hover:border-[#5a554f] hover:bg-[#2F2C29]',
      ].join(' ')}
    >
      {children}
    </button>
  )
}

export function ClassroomMatchDialog({
  participant,
  participants,
  busy,
  onClose,
  onStart,
}: {
  participant: ClassroomParticipant
  participants: ClassroomParticipant[]
  busy: boolean
  onClose: () => void
  onStart: (input: ClassroomMatchStart) => void
}) {
  const opponents = [...participants]
    .filter((entry) => entry.id !== participant.id)
    .sort((a, b) =>
      a.role === b.role ? a.name.localeCompare(b.name, 'fa') : a.role === 'host' ? -1 : 1,
    )
  const [opponentId, setOpponentId] = useState(() => opponents[0]?.id ?? '')
  const [minutes, setMinutes] = useState(5)
  const [incrementSeconds, setIncrementSeconds] = useState(0)
  const [colour, setColour] = useState<'white' | 'black'>('white')

  const opponent = opponents.find((entry) => entry.id === opponentId) ?? null
  const opponentColour = colour === 'white' ? 'black' : 'white'
  const canStart = Boolean(opponent) && !busy

  const start = () => {
    if (!canStart || !opponent) return
    onStart({
      whiteId: colour === 'white' ? participant.id : opponent.id,
      blackId: colour === 'black' ? participant.id : opponent.id,
      timeControlMs: minutes * 60_000,
      incrementMs: incrementSeconds * 1_000,
    })
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-3"
      dir="rtl"
      onClick={() => {
        if (!busy) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="شروع مسابقه"
        className="flex max-h-[calc(100dvh-24px)] w-full max-w-[430px] flex-col overflow-hidden rounded-[6px] border border-[#3f3b38] bg-[#262421] text-[#f0f0f0] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#3f3b38] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[5px] bg-[#2F6A66]/20 text-[#8fcfc8]">
              <Swords className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold">شروع مسابقه</h2>
              <p className="mt-0.5 truncate text-[10px] text-[#9f9a92]">
                بازی زمان‌دار بین {participant.name} و یک نفر دیگر
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="بستن"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <section>
            <p className="mb-1.5 text-[11px] font-bold text-[#b9b5ae]">بازیکن اول</p>
            <div className="flex items-center gap-2 rounded-[5px] border border-[#3f3b38] bg-[#1e1e1e] px-2.5 py-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#2F2C29] text-[#d8d3cb]">
                {participant.role === 'host' ? (
                  <Crown className="h-3.5 w-3.5" />
                ) : (
                  <UserRound className="h-3.5 w-3.5" />
                )}
              </span>
              <span className="min-w-0 flex-1 truncate text-xs font-semibold">
                {participant.name}
              </span>
              <span className="shrink-0 text-[10px] text-[#9f9a92]">
                {participant.role === 'host' ? 'مربی' : 'دانش‌آموز'}
              </span>
            </div>
          </section>

          <section>
            <p className="mb-1.5 text-[11px] font-bold text-[#b9b5ae]">بازیکن دوم</p>
            <div className="space-y-1.5">
              {opponents.length === 0 ? (
                <p className="rounded-[4px] border border-dashed border-[#3f3b38] px-2.5 py-3 text-center text-[10px] text-[#9f9a92]">
                  هنوز دانش‌آموزی وارد کلاس نشده است.
                </p>
              ) : null}
              {opponents.map((entry) => (
                <ChoiceButton
                  key={entry.id}
                  active={entry.id === opponentId}
                  disabled={busy}
                  onClick={() => setOpponentId(entry.id)}
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2F2C29] text-[#d8d3cb]">
                    {entry.role === 'host' ? (
                      <Crown className="h-3 w-3" />
                    ) : (
                      <UserRound className="h-3 w-3" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                  <span className="shrink-0 text-[10px] font-normal text-[#9f9a92]">
                    {entry.role === 'host' ? 'مربی' : 'دانش‌آموز'}
                  </span>
                </ChoiceButton>
              ))}
            </div>
          </section>

          <section>
            <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold text-[#b9b5ae]">
              <Clock3 className="h-3.5 w-3.5" />
              زمان مسابقه
            </p>
            <div className="grid grid-cols-2 gap-2">
              <label className="min-w-0">
                <span className="mb-1 block text-[10px] text-[#9f9a92]">زمان آغازین (دقیقه)</span>
                <select
                  value={minutes}
                  disabled={busy}
                  onChange={(event) => setMinutes(Number(event.target.value))}
                  className="h-9 w-full rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] px-2 text-xs text-[#f0f0f0] outline-none focus:border-[#2F6A66] disabled:opacity-40"
                >
                  {MINUTE_OPTIONS.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0">
                <span className="mb-1 block text-[10px] text-[#9f9a92]">
                  زمان افزوده هر حرکت (ثانیه)
                </span>
                <select
                  value={incrementSeconds}
                  disabled={busy}
                  onChange={(event) => setIncrementSeconds(Number(event.target.value))}
                  className="h-9 w-full rounded-[4px] border border-[#3f3b38] bg-[#1e1e1e] px-2 text-xs text-[#f0f0f0] outline-none focus:border-[#2F6A66] disabled:opacity-40"
                >
                  {INCREMENT_OPTIONS.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="mt-1.5 text-[10px] text-[#9f9a92]">
              زمان افزوده، به‌ازای هر حرکت به ساعت همان بازیکن اضافه می‌شود.
            </p>
          </section>

          <section>
            <p className="mb-1.5 text-[11px] font-bold text-[#b9b5ae]">
              رنگ {participant.name}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <ChoiceButton
                active={colour === 'white'}
                disabled={busy}
                onClick={() => setColour('white')}
              >
                <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-[#8c877f] bg-[#f0f0f0]" />
                <span>سفید</span>
              </ChoiceButton>
              <ChoiceButton
                active={colour === 'black'}
                disabled={busy}
                onClick={() => setColour('black')}
              >
                <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-[#6b665f] bg-[#1a1a1a]" />
                <span>سیاه</span>
              </ChoiceButton>
            </div>
            {opponent ? (
              <p className="mt-1.5 rounded-[4px] bg-[#2F2C29] px-2.5 py-2 text-[10px] text-[#b9b5ae]">
                <span className="font-semibold text-[#f0f0f0]">{participant.name}</span>{' '}
                {colour === 'white' ? 'سفید' : 'سیاه'} ·{' '}
                <span className="font-semibold text-[#f0f0f0]">{opponent.name}</span>{' '}
                {opponentColour === 'white' ? 'سفید' : 'سیاه'}
              </p>
            ) : (
              <p className="mt-1.5 text-[10px] text-[#9f9a92]">
                رنگ نفر دوم خودبه‌خود مخالف انتخاب شما می‌شود.
              </p>
            )}
            <p className="mt-2 rounded-[4px] border border-[#7a623b] bg-[#3a3020] px-2.5 py-2 text-[10px] leading-5 text-[#f0dca8]">
              با شروع مسابقه، تخته از وضعیت شروع بازنشانی می‌شود و حرکات و رسم‌های فعلی
              پاک می‌شوند.
            </p>
          </section>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[#3f3b38] px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-[4px] px-3 py-2 text-xs font-semibold text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:opacity-40"
          >
            انصراف
          </button>
          <button
            type="button"
            onClick={start}
            disabled={!canStart}
            className="flex items-center gap-1.5 rounded-[4px] bg-[#2F6A66] px-4 py-2 text-xs font-bold text-[#E8E2D4] transition-colors hover:bg-[#3A7D78] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Swords className="h-3.5 w-3.5" />
            {busy ? 'در حال شروع…' : 'شروع مسابقه'}
          </button>
        </div>
      </div>
    </div>
  )
}
