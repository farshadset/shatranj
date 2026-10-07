'use client'

import { useEffect, useState } from 'react'
import { STARTING_LEVELS, type StartingLevel } from '@/lib/chess/elo'
import { getGuestClientId, seedGuestRating } from '@/lib/chess/client'

const LEVEL_STORAGE_KEY = 'realtime-chess-starting-level'

/**
 * Asks a guest once how strong a player they are, which decides the Elo rating
 * they start from.
 *
 * Without this every guest begins at the same number and their first twenty rated
 * games are spent correcting that guess rather than measuring their play. Answered
 * once: the choice is remembered locally and the database also refuses to re-seed
 * a guest who has already played.
 */
export function GuestLevelPrompt({
  open,
  onDismiss,
}: {
  open: boolean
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
    const clientId = getGuestClientId()
    try {
      await seedGuestRating(clientId, level.rating)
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      data-testid="guest-level-prompt"
      role="dialog"
      aria-modal="true"
      aria-label="انتخاب سطح بازی"
    >
      <div className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
        <h2 className="text-base font-bold text-slate-100">سطح بازی شما چقدر است؟</h2>
        <p className="mt-2 text-xs leading-6 text-slate-400">
          این فقط امتیاز اولیهٔ شما را تعیین می‌کند. بعد از هر بازی، امتیازتان با فرمول
          استاندارد Elo به‌روز می‌شود.
        </p>

        <div className="mt-4 grid gap-2">
          {STARTING_LEVELS.map((level) => (
            <button
              key={level.id}
              type="button"
              disabled={saving}
              onClick={() => void confirm(level)}
              data-testid={`guest-level-${level.id}`}
              className={[
                'flex items-center justify-between rounded-lg border px-3 py-2.5 text-sm transition',
                selected === level.id
                  ? 'border-cyan-400 bg-cyan-500/15 text-cyan-100'
                  : 'border-slate-700 bg-slate-800/60 text-slate-200 hover:bg-slate-800',
                saving ? 'cursor-not-allowed opacity-60' : '',
              ].join(' ')}
            >
              <span className="font-semibold">{level.label}</span>
              <span className="font-mono text-xs text-slate-400" dir="ltr">
                {level.rating}
              </span>
            </button>
          ))}
        </div>
      </div>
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