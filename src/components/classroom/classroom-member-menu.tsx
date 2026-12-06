'use client'

import { useEffect, useState } from 'react'
import {
  Ban,
  ChevronRight,
  Circle,
  MessageSquare,
  Mic,
  MicOff,
  Swords,
  UserMinus,
  Video,
  VideoOff,
} from 'lucide-react'

import type { ClassroomControl, ClassroomParticipant } from '@/lib/classroom/types'

export const MEMBER_MENU_WIDTH = 232

const KICK_DURATIONS = [
  { label: '۱۵ دقیقه', ms: 15 * 60_000 },
  { label: '۳۰ دقیقه', ms: 30 * 60_000 },
  { label: '۱ ساعت', ms: 60 * 60_000 },
] as const

const MAX_MANUAL_KICK_MS = 30 * 24 * 60 * 60_000

const KICK_UNITS = [
  { key: 'minutes', label: 'دقیقه', ms: 60_000 },
  { key: 'hours', label: 'ساعت', ms: 60 * 60_000 },
  { key: 'days', label: 'روز', ms: 24 * 60 * 60_000 },
] as const

type KickUnit = (typeof KICK_UNITS)[number]['key']
type ManualKick = Record<KickUnit, string>

const EMPTY_MANUAL_KICK: ManualKick = { minutes: '', hours: '', days: '' }

function normalizeCount(value: string): string {
  return value
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/\D/g, '')
    .slice(0, 4)
}

function MenuItem({
  icon,
  label,
  active = false,
  danger = false,
  disabled = false,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  active?: boolean
  danger?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={[
        'flex w-full items-center gap-2 rounded-[4px] px-2.5 py-2 text-right text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        danger
          ? 'text-red-200 hover:bg-red-950/60'
          : active
            ? 'bg-[#2F6A66]/20 text-[#E8E2D4]'
            : 'text-[#d8d3cb] hover:bg-[#403d39] hover:text-[#f0f0f0]',
      ].join(' ')}
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {active ? <span className="shrink-0 text-[10px] text-[#8fcfc8]">فعال</span> : null}
    </button>
  )
}

function ChannelToggle({
  icon,
  label,
  blocked,
  disabled,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  blocked: boolean
  disabled: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={blocked}
      disabled={disabled}
      title={`${blocked ? 'باز کردن' : 'بستن'} ${label}`}
      onClick={onClick}
      className={[
        'flex min-w-0 flex-col items-center gap-1 rounded-[4px] px-1 py-2 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        blocked
          ? 'bg-[#2F2C29] text-[#d8d3cb] hover:bg-[#403d39] hover:text-[#f0f0f0]'
          : 'bg-[#2F6A66] text-[#E8E2D4] hover:bg-[#3A7D78]',
      ].join(' ')}
    >
      <span className="flex h-4 w-4 items-center justify-center">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  )
}

function SeatDot({ colour }: { colour: 'white' | 'black' }) {
  return (
    <span
      className={[
        'h-3.5 w-3.5 rounded-full border',
        colour === 'white'
          ? 'border-[#8c877f] bg-[#f0f0f0]'
          : 'border-[#6b665f] bg-[#1a1a1a]',
      ].join(' ')}
    />
  )
}

export function ClassroomMemberMenu({
  participant,
  top,
  left,
  busy,
  matchActive = false,
  onClose,
  onControl,
  onModerate,
  onKick,
  onStartMatch,
}: {
  participant: ClassroomParticipant
  top: number
  left: number
  busy: boolean
  matchActive?: boolean
  onClose: () => void
  onControl: (control: ClassroomControl) => void
  onModerate: (patch: {
    chatMuted?: boolean
    micMuted?: boolean
    cameraMuted?: boolean
  }) => void
  onKick: (durationMs: number) => void
  onStartMatch: () => void
}) {
  const [stage, setStage] = useState<'root' | 'kick'>('root')
  const [manualKick, setManualKick] = useState<ManualKick>(EMPTY_MANUAL_KICK)
  const manualKickMs = KICK_UNITS.reduce(
    (total, unit) => total + (Number(manualKick[unit.key]) || 0) * unit.ms,
    0,
  )
  const manualKickValid = manualKickMs > 0 && manualKickMs <= MAX_MANUAL_KICK_MS

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    const onViewportChange = () => onClose()
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
    }
  }, [onClose])

  return (
    <>
      <div className="fixed inset-0 z-[80]" aria-hidden="true" onClick={onClose} />
      <div
        role="menu"
        aria-label={`مدیریت ${participant.name}`}
        dir="rtl"
        className="fixed z-[90] overflow-hidden rounded-[5px] border border-[#3f3b38] bg-[#262421] text-[#f0f0f0] shadow-2xl"
        style={{ top, left, width: MEMBER_MENU_WIDTH, maxWidth: 'calc(100vw - 16px)' }}
      >
        <div className="border-b border-[#3f3b38] px-3 py-2">
          <p className="truncate text-xs font-bold">{participant.name}</p>
        </div>

        {stage === 'root' ? (
          <div className="p-1.5">
            <p className="px-2 py-1 text-[10px] font-bold text-[#7e766f]">نقش در بازی</p>
            <MenuItem
              icon={<SeatDot colour="white" />}
              label="بازیکن سفید"
              active={participant.control === 'white'}
              disabled={busy}
              onClick={() => onControl('white')}
            />
            <MenuItem
              icon={<SeatDot colour="black" />}
              label="بازیکن سیاه"
              active={participant.control === 'black'}
              disabled={busy}
              onClick={() => onControl('black')}
            />
            {participant.control !== 'none' ? (
              <MenuItem
                icon={<Circle className="h-3.5 w-3.5" />}
                label="لغو نقش بازی"
                disabled={busy}
                onClick={() => onControl('none')}
              />
            ) : null}

            <div className="my-1 border-t border-[#3f3b38]" />

            <MenuItem
              icon={<Swords className="h-3.5 w-3.5" />}
              label="شروع مسابقه"
              disabled={busy || matchActive}
              onClick={onStartMatch}
            />

            <div className="my-1 border-t border-[#3f3b38]" />

            <p className="px-2 py-1 text-[10px] font-bold text-[#7e766f]">دسترسی‌ها</p>
            <div className="grid grid-cols-3 gap-1.5 px-0.5">
              <ChannelToggle
                icon={<MessageSquare className="h-3.5 w-3.5" />}
                label="چت"
                blocked={participant.chatMuted}
                disabled={busy}
                onClick={() => onModerate({ chatMuted: !participant.chatMuted })}
              />
              <ChannelToggle
                icon={
                  participant.micMuted ? (
                    <MicOff className="h-3.5 w-3.5" />
                  ) : (
                    <Mic className="h-3.5 w-3.5" />
                  )
                }
                label="صدا"
                blocked={participant.micMuted}
                disabled={busy}
                onClick={() => onModerate({ micMuted: !participant.micMuted })}
              />
              <ChannelToggle
                icon={
                  participant.cameraMuted ? (
                    <VideoOff className="h-3.5 w-3.5" />
                  ) : (
                    <Video className="h-3.5 w-3.5" />
                  )
                }
                label="تصویر"
                blocked={participant.cameraMuted}
                disabled={busy}
                onClick={() => onModerate({ cameraMuted: !participant.cameraMuted })}
              />
            </div>

            <div className="my-1 border-t border-[#3f3b38]" />

            <MenuItem
              icon={<UserMinus className="h-3.5 w-3.5" />}
              label="اخراج از کلاس"
              danger
              disabled={busy}
              onClick={() => {
                setManualKick(EMPTY_MANUAL_KICK)
                setStage('kick')
              }}
            />
          </div>
        ) : (
          <div className="p-1.5">
            <div className="flex items-center gap-1 px-1 py-1">
              <button
                type="button"
                onClick={() => setStage('root')}
                disabled={busy}
                aria-label="بازگشت"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[3px] text-[#b9b5ae] transition-colors hover:bg-[#403d39] hover:text-[#f0f0f0] disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <p className="text-[11px] font-bold text-[#f0f0f0]">مدت اخراج</p>
            </div>
            <p className="px-2 pb-1.5 text-[10px] leading-4 text-[#7e766f]">
              بعد از پایان این مدت، {participant.name} می‌تواند دوباره وارد کلاس شود.
            </p>
            <div className="space-y-1">
              {KICK_DURATIONS.map((duration) => (
                <button
                  key={duration.ms}
                  type="button"
                  role="menuitem"
                  disabled={busy}
                  onClick={() => onKick(duration.ms)}
                  className="flex w-full items-center justify-between gap-2 rounded-[4px] px-2.5 py-2 text-xs font-semibold text-red-100 transition-colors hover:bg-red-950/60 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span className="flex items-center gap-2">
                    <Ban className="h-3.5 w-3.5" />
                    <span>{duration.label}</span>
                  </span>
                  <span className="text-[10px] text-red-200/60">اخراج</span>
                </button>
              ))}
            </div>

            <div className="mt-2 border-t border-[#3f3b38] px-0.5 pt-2">
              <div className="flex items-center justify-between gap-2 px-1.5">
                <p className="text-[10px] font-bold text-[#7e766f]">انتخاب دستی</p>
                <p className="text-[9px] text-[#7e766f]">حداکثر ۳۰ روز</p>
              </div>
              <div className="mt-1 grid grid-cols-3 gap-1.5">
                {KICK_UNITS.map((unit) => (
                  <label key={unit.key} className="block">
                    <span className="mb-0.5 block text-center text-[9px] text-[#7e766f]">
                      {unit.label}
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={manualKick[unit.key]}
                      onChange={(event) =>
                        setManualKick((current) => ({
                          ...current,
                          [unit.key]: normalizeCount(event.target.value),
                        }))
                      }
                      disabled={busy}
                      placeholder="۰"
                      aria-label={`مدت اخراج به ${unit.label}`}
                      className="h-7 w-full rounded-[3px] border border-[#4a4540] bg-[#1f1d1b] px-1 text-center text-[11px] font-semibold text-[#f0f0f0] outline-none transition-colors placeholder:text-[#6b665f] focus:border-[#2F6A66] disabled:cursor-not-allowed disabled:opacity-40"
                    />
                  </label>
                ))}
              </div>
              {manualKickMs > MAX_MANUAL_KICK_MS ? (
                <p className="mt-1 px-1.5 text-[9px] text-red-300">حداکثر ۳۰ روز است.</p>
              ) : null}
              <button
                type="button"
                role="menuitem"
                disabled={busy || !manualKickValid}
                onClick={() => onKick(manualKickMs)}
                className="mt-1.5 flex w-full items-center justify-between gap-2 rounded-[4px] bg-red-950/60 px-2.5 py-2 text-xs font-semibold text-red-100 transition-colors hover:bg-red-900/60 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="flex items-center gap-2">
                  <Ban className="h-3.5 w-3.5" />
                  <span>اخراج با مدت دستی</span>
                </span>
                <span className="text-[10px] text-red-200/60">اخراج</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
