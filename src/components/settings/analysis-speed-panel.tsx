'use client'

import { usePlanEntitlements } from '@/hooks/use-plan-entitlements'
import { useReviewDepth } from '@/hooks/use-review-depth'
import { useKeyDepth } from '@/hooks/use-key-depth'
import { KEY_DEPTH_STEPS, REVIEW_DEPTHS, type KeyDepth } from '@/lib/chess/review-depth'

/**
 * Names for the key's steps, short because they sit in a pill beside the review's.
 * 18 is not one of the review steps: it is where the interactive searches stop
 * matching 16, and only the top plan reaches it.
 */
const KEY_DEPTH_LABELS: Record<KeyDepth, string> = {
  8: 'کلید سریع',
  12: 'کلید متعادل',
  16: 'کلید دقیق',
  18: 'کلید حداکثر',
}

/**
 * How fast, and how exact, the reader wants their reviews.
 *
 * The server still chooses the depth of each review from the plan, the game's
 * length and the day's remaining engine seconds; this choice is only the ceiling
 * it starts from, so it can lower the search but never raise it above the plan.
 * It applies to the review this browser builds - the server fallback has its own,
 * lower ceiling - which is why only paid plans see it: the free plan has a single
 * step and nothing to choose.
 */
export function AnalysisSpeedPanel() {
  const { entitlements, loading } = usePlanEntitlements()
  const paid = entitlements !== null && entitlements.plan !== 'free'
  const maxDepth = entitlements?.maxLocalReviewDepth ?? 8
  const { depth, setDepth } = useReviewDepth(maxDepth)
  const maxKeyDepth = Math.min(18, entitlements?.maxKeyDepth ?? 8)
  const { depth: keyDepth, setDepth: setKeyDepth } = useKeyDepth(maxKeyDepth)

  if (loading || !entitlements || !paid) return null

  const options = REVIEW_DEPTHS.filter((step) => step.depth <= maxDepth)
  const keyOptions = KEY_DEPTH_STEPS.filter((step) => step <= maxKeyDepth)

  return (
    <section
      className="mt-4 rounded-2xl border border-[#3A3A3A] bg-[#1B1B1B] p-4"
      data-testid="settings-analysis-speed-section"
    >
      <h2 className="text-base font-semibold text-white">سرعت و دقت تحلیل</h2>
      <p className="mt-1 text-xs leading-6 text-slate-400">
        عمق تحلیل خودکار از پلن و طول بازی انتخاب می‌شود؛ این گزینه سقف آن را
        کم می‌کند. انتخاب بالاتر دقیق‌تر است ولی بیشتر طول می‌کشد.
      </p>
      <div
        role="radiogroup"
        aria-label="سرعت و دقت موتور تحلیل"
        className="mt-3 flex flex-wrap gap-2"
      >
        {options.map((step) => {
          const selected = depth === step.depth
          return (
            <button
              key={step.depth}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`analysis-speed-${step.depth}`}
              onClick={() => setDepth(step.depth)}
              className={[
                'rounded-full border px-4 py-2 text-xs font-semibold transition',
                selected
                  ? 'border-[#ffbf18] bg-[#29251a] text-[#ffbf18]'
                  : 'border-[#3f4147] bg-[#24262b] text-[#c6c6cb] hover:border-[#5c5f66] hover:text-white',
              ].join(' ')}
            >
              {step.label}
            </button>
          )
        })}
      </div>

      {keyOptions.length > 1 ? (
        <>
          <h3 className="mt-5 text-sm font-semibold text-white">عمق کلید (نمایش بهترین حرکات)</h3>
          <p className="mt-1 text-xs leading-6 text-slate-400">
            کلید یک جستجوی تک‌پوزیشن است؛ پلهٔ پایین‌تر سریع‌تر جواب می‌دهد و پلهٔ بالاتر
            نظر واقعی‌تر موتور را نشان می‌دهد. سقف همان سقف پلن است.
          </p>
          <div
            role="radiogroup"
            aria-label="عمق موتور کلید"
            className="mt-3 flex flex-wrap gap-2"
          >
            {keyOptions.map((step) => {
              const selected = keyDepth === step
              return (
                <button
                  key={step}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`key-depth-${step}`}
                  onClick={() => setKeyDepth(step)}
                  className={[
                    'rounded-full border px-4 py-2 text-xs font-semibold transition',
                    selected
                      ? 'border-[#ffbf18] bg-[#29251a] text-[#ffbf18]'
                      : 'border-[#3f4147] bg-[#24262b] text-[#c6c6cb] hover:border-[#5c5f66] hover:text-white',
                  ].join(' ')}
                >
                  {KEY_DEPTH_LABELS[step]}
                </button>
              )
            })}
          </div>
        </>
      ) : null}
    </section>
  )
}
