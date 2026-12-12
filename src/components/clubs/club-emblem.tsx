'use client'

import Image from 'next/image'
import { useId } from 'react'

import type { ClubEmblem } from '@/lib/clubs/rules'

export const CLUB_EMBLEMS: { id: ClubEmblem; label: string }[] = [
  { id: 'bolt', label: 'صاعقه' },
  { id: 'crown', label: 'تاج' },
  { id: 'flame', label: 'شعله' },
  { id: 'shield', label: 'سپر' },
  { id: 'star', label: 'ستاره' },
]

// Emblems stored on clubs from before the artwork changed keep rendering the
// default image instead of disappearing.
const EMBLEM_IMAGES: Record<ClubEmblem, string> = {
  bolt: '/images/clubs/emblems/emblem-1.png',
  crown: '/images/clubs/emblems/emblem-2.png',
  flame: '/images/clubs/emblems/emblem-3.png',
  shield: '/images/clubs/emblems/emblem-4.png',
  star: '/images/clubs/emblems/emblem-5.png',
  dragon: '/images/clubs/emblems/emblem-1.png',
  knight: '/images/clubs/emblems/emblem-1.png',
  rocket: '/images/clubs/emblems/emblem-1.png',
}

export function emblemImageSource(emblem: ClubEmblem): string {
  return EMBLEM_IMAGES[emblem] ?? EMBLEM_IMAGES.bolt
}

// The artwork ships white/light grey. Tinting has to keep its shading, so the
// colour is remapped through a luminance-driven matrix instead of a flat overlay:
// dark greys become the shadow colour, highlights become the light colour, and
// every grey in between keeps its relative brightness. Brightness and contrast
// act on that luminance before it is mapped, like the same sliders in Photoshop.
export type EmblemTint = {
  light: string
  shadow: string
  /** -100..100, shifts luminance. */
  brightness: number
  /** -100..100, expands or compresses luminance around the midpoint. */
  contrast: number
}

export const DEFAULT_EMBLEM_TINT: EmblemTint = {
  light: '#8593ff',
  shadow: '#000000',
  brightness: 48,
  contrast: 11,
}

function clampTintValue(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(100, Math.max(-100, value))
}

function hexToUnit(hex: string): [number, number, number] {
  const int = Number.parseInt(hex.replace('#', ''), 16)
  if (!Number.isFinite(int)) return [0, 0, 0]
  return [((int >> 16) & 255) / 255, ((int >> 8) & 255) / 255, (int & 255) / 255]
}

function tintMatrix(tint: EmblemTint): string {
  const [lr, lg, lb] = hexToUnit(tint.light)
  const [sr, sg, sb] = hexToUnit(tint.shadow)
  const contrast = 1 + clampTintValue(tint.contrast, 0) / 100
  // Adjusted luminance L' = contrast * L + (0.5 - 0.5 * contrast + brightness * 0.5),
  // folded back into one matrix: colour = shadow + (light - shadow) * L'.
  const shift =
    0.5 - 0.5 * contrast + (clampTintValue(tint.brightness, 0) / 100) * 0.5
  const row = (delta: number, shadow: number) => {
    const scaled = delta * contrast
    const offset = Math.min(1, Math.max(0, shadow + delta * shift))
    return `${(scaled * 0.299).toFixed(3)} ${(scaled * 0.587).toFixed(3)} ${(scaled * 0.114).toFixed(3)} 0 ${offset.toFixed(3)}`
  }
  return [row(lr - sr, sr), row(lg - sg, sg), row(lb - sb, sb), '0 0 0 1 0'].join(' ')
}

export function EmblemArtwork({
  emblem,
  tint = DEFAULT_EMBLEM_TINT,
  className = '',
}: {
  emblem: ClubEmblem
  tint?: EmblemTint
  className?: string
}) {
  const rawId = useId()
  const filterId = `emblem-blue-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <>
      <svg aria-hidden="true" width="0" height="0" className="pointer-events-none absolute">
        <defs>
          <filter id={filterId} colorInterpolationFilters="sRGB">
            <feColorMatrix type="matrix" values={tintMatrix(tint)} />
          </filter>
        </defs>
      </svg>
      <Image
        src={emblemImageSource(emblem)}
        alt=""
        width={806}
        height={1080}
        draggable={false}
        style={{ filter: `url(#${filterId})` }}
        className={className}
      />
    </>
  )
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
  const box =
    size === 'sm' ? 'h-9 w-9 rounded-lg' : size === 'lg' ? 'h-16 w-16 rounded-2xl' : 'h-12 w-12 rounded-xl'
  return (
    <span
      aria-hidden="true"
      className={[
        'inline-flex shrink-0 items-center justify-center overflow-hidden text-[#e5b757]',
        plain
          ? ''
          : 'border border-[#d9a441]/35 bg-[linear-gradient(145deg,#3a3020,#222019)]',
        box,
        className,
      ].join(' ')}
    >
      <EmblemArtwork emblem={emblem} className="h-full w-full object-contain" />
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
