'use client'

import Image from 'next/image'
import { useId } from 'react'
import { Check } from 'lucide-react'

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

/**
 * The club's flag, shrunk to a row: the same banner the club page draws (pole
 * included) with the manager-chosen emblem sitting on the cloth, at the spot
 * the full-size page places it (53.33% of the cloth, which is 90% of the
 * artwork). The emblem is a larger share here than on the club page because at
 * this size the true proportion would be a few unreadable pixels.
 */
export function ClubFlag({
  emblem,
  className = '',
}: {
  emblem: ClubEmblem
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={`relative inline-block h-14 shrink-0 ${className}`}
      style={{ aspectRatio: '806 / 1080' }}
    >
      <Image
        src="/club-banner.png?v=4"
        alt=""
        width={806}
        height={1080}
        draggable={false}
        className="pointer-events-none h-full w-full select-none object-contain"
      />
      <EmblemArtwork
        emblem={emblem}
        className="pointer-events-none absolute left-1/2 top-[48%] h-[38%] w-[38%] -translate-x-1/2 -translate-y-1/2 object-contain drop-shadow-[0_1px_3px_rgba(0,0,0,0.55)]"
      />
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
              'group relative rounded-xl border p-1 outline-none transition duration-150 focus-visible:ring-2 focus-visible:ring-[#e5b757]/70',
              selected
                ? 'border-transparent'
                : 'border-transparent hover:-translate-y-0.5 hover:border-[#d9a441]/40 hover:bg-[#d9a441]/5',
            ].join(' ')}
          >
            <ClubEmblem
              emblem={emblem.id}
              size="sm"
              className={selected ? '' : 'opacity-75 transition group-hover:opacity-100'}
            />
            {selected ? (
              <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#d9a441] text-[#1a1408] shadow-[0_1px_3px_rgba(0,0,0,0.45)]">
                <Check className="h-2.5 w-2.5" strokeWidth={3.5} />
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
