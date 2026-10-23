'use client'

import { useEffect, useState } from 'react'
import {
  DEFAULT_REVIEW_DEPTH,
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
 */
export function useReviewDepth(): { depth: ReviewDepth; setDepth: (next: ReviewDepth) => void } {
  const [depth, setDepthState] = useState<ReviewDepth>(DEFAULT_REVIEW_DEPTH)

  useEffect(() => {
    setDepthState(peekReviewDepth())
    const listener = (next: ReviewDepth) => setDepthState(next)
    reviewDepthListeners.add(listener)
    return () => {
      reviewDepthListeners.delete(listener)
    }
  }, [])

  return { depth, setDepth: setPreferredReviewDepth }
}
