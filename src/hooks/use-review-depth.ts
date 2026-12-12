'use client'

import { useEffect, useState } from 'react'
import {
  DEFAULT_REVIEW_DEPTH,
  clampReviewDepth,
  peekReviewDepth,
  reviewDepthListeners,
  setPreferredReviewDepth,
  type ReviewDepth,
} from '@/lib/chess/review-depth'

/**
 * The review depth this browser chose, as the settings panel wrote it.
 *
 * The setting is read after mount rather than during render, because the storage is
 * a browser's and the server has none; until it reads back the default is the honest
 * thing to show, which is also what the review would run at.
 *
 * `maxDepth` is the plan's ceiling. A stored depth above it is returned clamped rather
 * than rewritten, so a reader who upgrades gets their old choice back; choosing a new
 * depth while capped stores the capped value.
 */
export function useReviewDepth(maxDepth: ReviewDepth = 22): {
  depth: ReviewDepth
  setDepth: (next: ReviewDepth) => void
} {
  const [rawDepth, setRawDepth] = useState<ReviewDepth>(DEFAULT_REVIEW_DEPTH)

  useEffect(() => {
    setRawDepth(peekReviewDepth())
    const listener = (next: ReviewDepth) => setRawDepth(next)
    reviewDepthListeners.add(listener)
    return () => {
      reviewDepthListeners.delete(listener)
    }
  }, [])

  return {
    depth: clampReviewDepth(rawDepth, maxDepth),
    setDepth: (next: ReviewDepth) =>
      setPreferredReviewDepth(clampReviewDepth(next, maxDepth)),
  }
}
