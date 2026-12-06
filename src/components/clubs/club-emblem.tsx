'use client'

import {
  Crown,
  Flame,
  Rocket,
  Shield,
  Star,
  Sword,
  Swords,
  Zap,
  type LucideIcon,
} from 'lucide-react'

import type { ClubEmblem } from '@/lib/clubs/rules'

export const CLUB_EMBLEMS: { id: ClubEmblem; label: string }[] = [
  { id: 'bolt', label: 'صاعقه' },
  { id: 'crown', label: 'تاج' },
  { id: 'flame', label: 'شعله' },
  { id: 'shield', label: 'سپر' },
  { id: 'star', label: 'ستاره' },
  { id: 'dragon', label: 'اژدها' },
  { id: 'knight', label: 'شوالیه' },
  { id: 'rocket', label: 'موشک' },
]

const ICONS: Record<ClubEmblem, LucideIcon> = {
  bolt: Zap,
  crown: Crown,
  flame: Flame,
  shield: Shield,
  star: Star,
  dragon: Swords,
  knight: Sword,
  rocket: Rocket,
}

export function ClubEmblem({
  emblem,
  size = 'md',
  plain = false,
  className = '',
}: {
  emblem: ClubEmblem
  size?: 'sm' | 'md' | 'lg'
  plain?: boolean
  className?: string
}) {
  const Icon = ICONS[emblem] ?? Zap
  const box =
    size === 'sm' ? 'h-9 w-9 rounded-lg' : size === 'lg' ? 'h-16 w-16 rounded-2xl' : 'h-12 w-12 rounded-xl'
  const icon = size === 'sm' ? 'h-4 w-4' : size === 'lg' ? 'h-8 w-8' : 'h-6 w-6'
  return (
    <span
      aria-hidden="true"
      className={[
        'inline-flex shrink-0 items-center justify-center text-[#e5b757]',
        plain
          ? ''
          : 'border border-[#d9a441]/35 bg-[linear-gradient(145deg,#3a3020,#222019)]',
        box,
        className,
      ].join(' ')}
    >
      <Icon className={icon} strokeWidth={1.8} />
    </span>
  )
}

export function EmblemPicker({
  value,
  onChange,
}: {
  value: ClubEmblem
  onChange: (emblem: ClubEmblem) => void
}) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="نشان باشگاه">
      {CLUB_EMBLEMS.map((emblem) => {
        const selected = emblem.id === value
        return (
          <button
            key={emblem.id}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={emblem.label}
            title={emblem.label}
            onClick={() => onChange(emblem.id)}
            className={[
              'rounded-xl border p-1 transition',
              selected
                ? 'border-[#d9a441] bg-[#d9a441]/10'
                : 'border-transparent hover:border-[#4a4a4a]',
            ].join(' ')}
          >
            <ClubEmblem emblem={emblem.id} size="sm" />
          </button>
        )
      })}
    </div>
  )
}
