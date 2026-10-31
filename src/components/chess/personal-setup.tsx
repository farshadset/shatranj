'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'

import { PageRail } from '@/components/home/page-rail'
import { readAnyStoredPersonalGame } from '@/lib/chess/personal-game-storage'
import type { RoomSnapshot } from '@/lib/chess/types'

interface MinutePool {
  id: string
  minutes: number
  increment: number
  category: 'bullet' | 'blitz' | 'rapid'
}

const MINUTE_POOLS: MinutePool[] = [
  { id: '1-0', minutes: 1, increment: 0, category: 'bullet' },
  { id: '1-1', minutes: 1, increment: 1, category: 'bullet' },
  { id: '2-1', minutes: 2, increment: 1, category: 'bullet' },
  { id: '3-0', minutes: 3, increment: 0, category: 'blitz' },
  { id: '3-2', minutes: 3, increment: 2, category: 'blitz' },
  { id: '5-0', minutes: 5, increment: 0, category: 'blitz' },
  { id: '10-0', minutes: 10, increment: 0, category: 'rapid' },
  { id: '10-2', minutes: 10, increment: 2, category: 'rapid' },
  { id: '15-10', minutes: 15, increment: 10, category: 'rapid' },
  { id: '30-0', minutes: 30, increment: 0, category: 'rapid' },
]

const CATEGORY_LABELS: Record<MinutePool['category'], string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
}

const DAILY_POOLS = [
  { id: '1d', days: 1 },
  { id: '3d', days: 3 },
  { id: '7d', days: 7 },
]

const MINUTES_PER_DAY = 24 * 60
const CUSTOM_MINUTES_MIN = 1
const CUSTOM_MINUTES_MAX = 180
const CUSTOM_INCREMENT_MIN = 0
const CUSTOM_INCREMENT_MAX = 60

function poolTimeLabel(pool: MinutePool) {
  return pool.increment > 0
    ? `${pool.minutes}|${pool.increment}`
    : `${pool.minutes} min`
}

/** برچسب کنترلِ زمانِ بازیِ ذخیره‌شده، با همان زبانِ حافظه‌های خود صفحه: روزهای
 *  مکاتبه به روز، بقیه به «دقیقه|افزایش» یا «n min». */
function storedGameControlLabel(snapshot: RoomSnapshot): string {
  const minutes = snapshot.timeControlMs / 60_000
  if (minutes >= 1440 && Number.isInteger(minutes / 1440)) {
    return `${minutes / 1440}d`
  }
  return snapshot.incrementMs > 0
    ? `${minutes}|${snapshot.incrementMs / 1000}`
    : `${minutes} min`
}

export function PersonalSetup() {
  const router = useRouter()
  const [isCustomOpen, setIsCustomOpen] = useState(false)
  const [customMinutes, setCustomMinutes] = useState(5)
  const [customIncrement, setCustomIncrement] = useState(3)
  /**
   * بازیِ نیمه‌کاره‌ای که همین مرورگر در اسلاتِ خود دارد.
   *
   * `localStorage` فقط سمت کلاینت است، پس بعد از آب‌شدن خوانده می‌شود تا اولین
   * رندر سازگار بماند. خالی‌بودن یعنی هیچ کارتِ ادامه‌ای عرضه نمی‌شود — نه این‌که
   * بازی‌ای گم شود.
   */
  const [resumable, setResumable] = useState<RoomSnapshot | null>(null)
  useEffect(() => {
    const stored = readAnyStoredPersonalGame()
    setResumable(stored && stored.status === 'active' ? stored : null)
  }, [])

  const start = (minutes: number, increment: number) => {
    router.push(`/personal?minutes=${minutes}&increment=${increment}`)
  }

  const fastPools = MINUTE_POOLS.filter((pool) => pool.category !== 'rapid')
  const rapidPools = MINUTE_POOLS.filter((pool) => pool.category === 'rapid')

  const renderCustomFields = (testIdPrefix: string, bordered: boolean) => (
    <div
      className={`space-y-4 rounded-2xl bg-[#1E1E1E] p-4 ${
        bordered ? 'border border-[#2b3536]' : ''
      }`}
    >
      <div className="flex items-center justify-center gap-6">
        <label className="flex-1 text-center">
          <span className="mb-2 flex items-center justify-between text-xs text-[#d6d3ce]">
            <span className="rounded bg-[#283233] px-2 py-0.5 font-bold text-[#bfe0dc]" dir="ltr">
              {customIncrement}s
            </span>
            <span>افزایش بعد از هر حرکت</span>
          </span>
          <input
            type="range"
            min={CUSTOM_INCREMENT_MIN}
            max={CUSTOM_INCREMENT_MAX}
            step={1}
            value={customIncrement}
            onChange={(event) => setCustomIncrement(Number(event.target.value))}
            data-testid={`${testIdPrefix}personal-custom-increment-slider`}
            className="w-full accent-[#3A7D78]"
            dir="ltr"
          />
        </label>
        <span className="pt-6 text-lg font-bold text-[#b9b5ae]">+</span>
        <label className="flex-1 text-center">
          <span className="mb-2 flex items-center justify-between text-xs text-[#d6d3ce]">
            <span className="rounded bg-[#283233] px-2 py-0.5 font-bold text-[#bfe0dc]" dir="ltr">
              {customMinutes}m
            </span>
            <span>دقیقه برای هر بازیکن</span>
          </span>
          <input
            type="range"
            min={CUSTOM_MINUTES_MIN}
            max={CUSTOM_MINUTES_MAX}
            step={1}
            value={customMinutes}
            onChange={(event) => setCustomMinutes(Number(event.target.value))}
            data-testid={`${testIdPrefix}personal-custom-minutes-slider`}
            className="w-full accent-[#3A7D78]"
            dir="ltr"
          />
        </label>
      </div>
      <button
        type="button"
        onClick={() => start(customMinutes, customIncrement)}
        data-testid={`${testIdPrefix}personal-custom-start-btn`}
        className="w-full rounded-xl border border-[#749bbf] bg-[rgba(116,155,191,0.22)] px-4 py-3 text-base font-semibold text-white transition hover:bg-[rgba(116,155,191,0.32)]"
      >
        شروع بازی
      </button>
    </div>
  )

  return (
    <main className="flex min-h-screen flex-col bg-gradient-to-b from-[#242424] to-[#1B1B1B] text-[#f0f0f0] lg:flex-row">
      <PageRail activeDestinationId="game" />
      <div className="mx-auto flex w-full flex-1 flex-col gap-5 pb-8 sm:px-6 lg:px-8 lg:pb-10">
        <div className="mx-auto w-full max-w-3xl pt-8">
          <h1 className="text-2xl font-bold text-[#E8E2D4]">بازی شخصی</h1>
          <p className="mt-1 text-sm text-[#b9b5ae]">
            زمان بازی را انتخاب کنید
          </p>
        </div>

        {resumable ? (
          <div className="mx-auto w-full max-w-3xl">
            <button
              type="button"
              onClick={() => router.push('/personal')}
              data-testid="personal-resume-card"
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#4d5969] bg-[#36404c] px-4 py-4 text-right text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-base font-semibold">ادامه بازی</span>
                <span className="text-sm text-[#b9b5ae]">
                  {resumable.moves.length > 0
                    ? `${resumable.moves.length} حرکت بازی شده`
                    : 'هنوز حرکتی بازی نشده'}
                </span>
              </span>
              <span className="text-2xl font-bold" dir="ltr">
                {storedGameControlLabel(resumable)}
              </span>
            </button>
          </div>
        ) : null}

        <section className="mx-auto w-full max-w-3xl p-5">
          <div className="hidden space-y-3 lg:block" data-testid="personal-time-pools-desktop">
            <div className="grid grid-cols-3 gap-3">
              {fastPools.map((pool) => (
                <button
                  key={pool.id}
                  type="button"
                  onClick={() => start(pool.minutes, pool.increment)}
                  data-testid={`personal-time-option-${pool.id}`}
                  className="flex flex-col items-center justify-center gap-1 rounded-2xl border border-[#4d5969] bg-[#36404c] px-4 py-6 text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
                >
                  <span className="text-4xl font-bold leading-tight" dir="ltr">
                    {poolTimeLabel(pool)}
                  </span>
                  <span
                    className="text-base font-medium uppercase tracking-wide text-[#b9b5ae]"
                    dir="ltr"
                  >
                    {CATEGORY_LABELS[pool.category]}
                  </span>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {rapidPools.map((pool) => (
                <button
                  key={pool.id}
                  type="button"
                  onClick={() => start(pool.minutes, pool.increment)}
                  data-testid={`personal-time-option-${pool.id}`}
                  className="flex flex-col items-center justify-center gap-1 rounded-2xl border border-[#4d5969] bg-[#36404c] px-4 py-6 text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
                >
                  <span className="text-4xl font-bold leading-tight" dir="ltr">
                    {poolTimeLabel(pool)}
                  </span>
                  <span
                    className="text-base font-medium uppercase tracking-wide text-[#b9b5ae]"
                    dir="ltr"
                  >
                    {CATEGORY_LABELS[pool.category]}
                  </span>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-3">
              {DAILY_POOLS.map((pool) => (
                <button
                  key={pool.id}
                  type="button"
                  onClick={() => start(pool.days * MINUTES_PER_DAY, 0)}
                  data-testid={`personal-daily-option-${pool.id}`}
                  className="flex flex-col items-center justify-center gap-1 rounded-2xl border border-[#4d5969] bg-[#36404c] px-4 py-6 text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
                >
                  <span className="text-4xl font-bold leading-tight" dir="ltr">
                    {pool.days} {pool.days === 1 ? 'day' : 'days'}
                  </span>
                  <span
                    className="text-base font-medium uppercase tracking-wide text-[#b9b5ae]"
                    dir="ltr"
                  >
                    Daily
                  </span>
                </button>
              ))}
            </div>
            {!isCustomOpen ? (
              <button
                type="button"
                onClick={() => setIsCustomOpen(true)}
                aria-expanded={false}
                data-testid="personal-custom-toggle"
                className="flex w-full flex-col items-center justify-center gap-1 rounded-2xl border border-[#4d5969] bg-[#36404c] px-4 py-6 text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
              >
                <span className="text-2xl font-bold leading-tight">Custom</span>
                <span className="text-sm font-medium uppercase tracking-wide text-[#b9b5ae]">
                  Custom minutes &amp; increment
                </span>
              </button>
            ) : (
              <>
                {renderCustomFields('', true)}
                <button
                  type="button"
                  onClick={() => setIsCustomOpen(false)}
                  data-testid="personal-custom-close"
                  className="flex w-full flex-col items-center justify-center gap-1 rounded-2xl border border-[#4d5969] bg-[#36404c] px-4 py-3 text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
                >
                  <span className="text-lg font-bold leading-tight">بستن</span>
                </button>
              </>
            )}
          </div>

          <div
            className="space-y-3 rounded-xl border border-[#2b3536] bg-[#2A2A2A] p-3 lg:hidden"
            data-testid="personal-time-pools-mobile"
          >
            {(['bullet', 'blitz', 'rapid'] as const).map((category) => (
              <div key={category}>
                <p className="mb-2 flex items-center gap-2 text-lg font-bold text-[#E8E2D4]" dir="ltr">
                  <img
                    src={`/icons/time-controls/${category}.webp`}
                    alt={CATEGORY_LABELS[category]}
                    width={32}
                    height={32}
                    className="h-8 w-8"
                  />
                  <span>{CATEGORY_LABELS[category]}</span>
                </p>
                <div className={category === 'rapid' ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-3 gap-2'}>
                  {MINUTE_POOLS.filter((pool) => pool.category === category).map((pool) => (
                    <button
                      key={pool.id}
                      type="button"
                      onClick={() => start(pool.minutes, pool.increment)}
                      data-testid={`personal-mobile-time-option-${pool.id}`}
                      className="flex items-center justify-center rounded-lg border border-[#4d5969] bg-[#36404c] px-2.5 py-2 text-xs font-semibold text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
                    >
                      <span className="text-sm font-bold">
                        <span dir="ltr">{poolTimeLabel(pool)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div>
              <p className="mb-2 flex items-center gap-2 text-lg font-bold text-[#E8E2D4]" dir="ltr">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-7 w-7 shrink-0 text-amber-400"
                >
                  <path
                    fill="currentColor"
                    d="m.93 11.63c3.3-1.33 3.77-2.83 1.77-5.77l-.93-1.33 1.63.5c3.4 1 4.6.1 4.63-3.43l.03-1.6 1 1.27c2.17 2.8 3.7 2.8 5.87 0l1-1.27.03 1.6c.03 3.53 1.23 4.43 4.63 3.43l1.63-.5-.93 1.33c-2 2.93-1.53 4.43 1.77 5.77l.93.37-.93.37c-3.3 1.33-3.77 2.83-1.77 5.77l.93 1.33-1.63-.5c-3.4-1-4.6-.1-4.63 3.43l-.03 1.6-1-1.27c-2.17-2.8-3.7-2.8-5.87 0l-1 1.27-.03-1.6c-.03-3.53-1.23-4.43-4.63-3.43l-1.63.5.93-1.33c2-2.93 1.53-4.43-1.77-5.77l-.93-.37zm5.07.37c0 3.19 2.86 6 6 6 3.18 0 6-2.82 6-6 0-3.14-2.81-6-6-6-3.15 0-6 2.85-6 6zm2 0c0-2.32 1.68-4 4-4 2.35 0 4 1.68 4 4 0 2.35-1.65 4-4 4-2.32 0-4-1.65-4-4zm0 0"
                  />
                </svg>
                <span>Daily</span>
              </p>
              <div className="grid grid-cols-3 gap-2">
                {DAILY_POOLS.map((pool) => (
                  <button
                    key={pool.id}
                    type="button"
                    onClick={() => start(pool.days * MINUTES_PER_DAY, 0)}
                    data-testid={`personal-mobile-daily-option-${pool.id}`}
                    className="flex items-center justify-center rounded-lg border border-[#4d5969] bg-[#36404c] px-2.5 py-2 text-xs font-semibold text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
                  >
                    <span className="text-sm font-bold">
                      <span dir="ltr">
                        {pool.days} {pool.days === 1 ? 'day' : 'days'}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
            {isCustomOpen ? (
              <>
                {renderCustomFields('mobile-', false)}
                <button
                  type="button"
                  onClick={() => setIsCustomOpen(false)}
                  data-testid="personal-mobile-custom-close"
                  className="flex w-full items-center justify-center rounded-lg border border-[#4d5969] bg-[#36404c] px-2.5 py-2 text-xs font-semibold text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
                >
                  بستن
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setIsCustomOpen(true)}
                aria-expanded={false}
                data-testid="personal-mobile-custom-toggle"
                className="flex w-full items-center justify-center rounded-lg border border-[#4d5969] bg-[#36404c] px-2.5 py-2 text-xs font-semibold text-[#f0f4f9] transition hover:border-[#5d6d7e] hover:bg-[#404c59]"
              >
                بیشتر
              </button>
            )}
          </div>
        </section>
      </div>
    </main>
  )
}
