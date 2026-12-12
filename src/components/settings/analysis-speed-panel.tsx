'use client'

import { usePlanEntitlements } from '@/hooks/use-plan-entitlements'
import { useReviewDepth } from '@/hooks/use-review-depth'
import { REVIEW_DEPTHS } from '@/lib/chess/review-depth'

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

  if (loading || !entitlements || !paid) return null

  const options = REVIEW_DEPTHS.filter((step) => step.depth <= maxDepth)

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
    </section>
  )
}
