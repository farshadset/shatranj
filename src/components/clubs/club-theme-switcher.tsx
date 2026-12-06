'use client'

import { Crown, type LucideIcon } from 'lucide-react'

export type ClubThemeId = 'classic' | 'royale' | 'coc' | 'travian'

export const CLUB_THEMES: ClubThemeId[] = ['royale']

export const CLUB_THEME_STORAGE_KEY = 'chillichess:club-theme:v2'

export const CLUB_THEME_OPTIONS: {
  id: ClubThemeId
  label: string
  icon: LucideIcon
}[] = [{ id: 'royale', label: 'کلش رویال', icon: Crown }]

export function ClubThemeSwitcher({
  value,
  onChange,
}: {
  value: ClubThemeId
  onChange: (theme: ClubThemeId) => void
}) {
  return (
    <div className="club-theme-switch sticky top-2 z-30 mx-auto mb-4 flex w-fit max-w-full flex-wrap items-center justify-center gap-1 rounded-2xl border p-1.5">
      <span className="club-muted hidden px-2 text-[10px] font-black sm:block">
        تم صفحه
      </span>
      {CLUB_THEME_OPTIONS.map((option) => {
        const Icon = option.icon
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={option.id === value}
            onClick={() => onChange(option.id)}
            className="club-theme-option inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-black transition"
          >
            <Icon className="h-3.5 w-3.5" />
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
