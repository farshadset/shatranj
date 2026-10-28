'use client'

import { useEffect, useState } from 'react'
import { STARTING_LEVELS, type StartingLevel } from '@/lib/chess/elo'
import { getGuestClientId, seedStartingRating } from '@/lib/chess/client'

const LEVEL_STORAGE_KEY = 'realtime-chess-starting-level'

/**
 * Asks a player once how strong they are, which decides the Elo rating they
 * start from.
 *
 * The question belongs to a first-time player rather than to a guest as such:
 * an account registered minutes ago is climbing the same blind hill a guest is,
 * so both get the same answer request. Without it every new player begins at
 * the same number and their first twenty rated games are spent correcting that
 * guess rather than measuring their play. Answered once: the choice is
 * remembered locally and the database also refuses to re-seed a player who has
 * already played.
 */
export function GuestLevelPrompt({
  open,
  ratingKey,
  onDismiss,
}: {
  open: boolean
  /** Present when the answerer is signed in, so the seed lands on their profile. */
  ratingKey?: string | null
  onDismiss?: () => void
}) {
  const [selected, setSelected] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setSelected(localStorage.getItem(LEVEL_STORAGE_KEY) ?? null)
  }, [open])

  if (!open) return null

  const confirm = async (level: StartingLevel) => {
    setSelected(level.id)
    setSaving(true)
    try {
      await seedStartingRating({
        ratingKey: ratingKey ?? undefined,
        clientId: ratingKey ? undefined : getGuestClientId(),
        rating: level.rating,
      })
      localStorage.setItem(LEVEL_STORAGE_KEY, level.id)
      onDismiss?.()
    } catch {
      // A failed seed must not trap the player in the prompt: they still get to
      // play, just from the default starting rating.
      localStorage.setItem(LEVEL_STORAGE_KEY, level.id)
      onDismiss?.()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      data-testid="guest-level-prompt"
      role="dialog"
      aria-modal="true"
      aria-label="انتخاب سطح بازی"
    >
      <section className="relative max-h-[calc(100dvh-3rem)] w-full max-w-sm overflow-y-auto rounded-2xl bg-[#262421] text-center shadow-[0_24px_80px_rgba(0,0,0,0.7)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 h-52 w-52 -translate-x-1/2 rounded-[3rem] bg-[#3A7D78]/25 blur-3xl"
        />

        <div className="relative px-6 pb-6 pt-8">
          <div
            aria-hidden="true"
            className="mx-auto flex h-20 w-20 items-center justify-center rounded-[20px] bg-gradient-to-b from-[#6fbdb4] via-[#3A7D78] to-[#24514e] shadow-[0_10px_30px_rgba(58,125,120,0.35)]"
          >
            <img src="/icons/nav/profile.png" alt="" className="h-[72px] w-auto" />
          </div>

          <h2 className="mt-4 text-3xl font-black leading-tight text-[#f7f2e8]">
            سطح شما چقدر است؟
          </h2>
          <p className="mt-3 text-sm leading-6 text-[#b9b5ae]">
            امتیاز اولیه‌ خود را انتخاب کنید؛ بعد از هر بازی امتیاز جدید به‌روز می‌شود.
          </p>

          <div className="mt-6 grid grid-cols-2 gap-2">
            {STARTING_LEVELS.map((level, index) => (
              <button
                key={level.id}
                type="button"
                disabled={saving}
                onClick={() => void confirm(level)}
                data-testid={`guest-level-${level.id}`}
                className={[
                  'flex w-full flex-col items-center justify-center gap-0.5 rounded-[4px] bg-[#2F6A66] px-3 py-2.5 text-sm font-semibold text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18),inset_0_-2px_3px_-2px_rgba(0,0,0,0.45),0_1px_1px_rgba(20,44,42,0.75),0_8px_18px_-10px_rgba(0,0,0,0.6)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#3A7D78] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-1px_2px_-1px_rgba(0,0,0,0.4),0_1px_2px_rgba(20,44,42,0.5)]',
                  index === STARTING_LEVELS.length - 1 ? 'col-span-2' : '',
                  selected === level.id ? 'ring-2 ring-[#a8cdc9]' : '',
                  saving ? 'cursor-not-allowed opacity-60' : '',
                ].join(' ')}
              >
                <span>{level.label}</span>
                <span className="font-mono text-[10px] font-normal text-[#a8cdc9]" dir="ltr">
                  {level.rating}
                </span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onDismiss?.()}
            data-testid="guest-level-close"
            className="mt-3 flex w-full items-center justify-center rounded-[4px] bg-[#403d39] px-3 py-2.5 text-sm font-semibold text-[#e6e2da] shadow-[inset_0_1px_0_rgba(232,226,212,0.12),inset_0_-2px_3px_-2px_rgba(0,0,0,0.5),0_1px_1px_rgba(0,0,0,0.6),0_8px_18px_-10px_rgba(0,0,0,0.55)] transition-[transform,box-shadow,background-color] duration-150 hover:bg-[#4a4744] active:translate-y-[2px] active:shadow-[inset_0_1px_0_rgba(232,226,212,0.06),inset_0_-1px_2px_-1px_rgba(0,0,0,0.45),0_1px_2px_rgba(0,0,0,0.5)]"
          >
            بستن
          </button>
        </div>
      </section>
    </div>
  )
}

/** True once this browser has answered, so the prompt only appears the first time. */
export function hasAnsweredLevelQuestion(): boolean {
  if (typeof window === 'undefined') return true
  return Boolean(localStorage.getItem(LEVEL_STORAGE_KEY)?.trim())
}

export function markLevelQuestionAnswered(levelId: string): void {
  if (typeof window === 'undefined') return
  localStorage.setItem(LEVEL_STORAGE_KEY, levelId)
}