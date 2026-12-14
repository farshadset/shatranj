'use client'

import { useEffect, useState } from 'react'
import {
  clampKeyDepth,
  keyDepthListeners,
  peekKeyDepth,
  setKeyDepth,
  type KeyDepth,
} from '@/lib/chess/review-depth'

/**
 * The key depth this browser chose, as the settings panel wrote it.
 *
 * Read after mount for the same reason as the review depth: the storage is a
 * browser's and the server has none. Until it reads back, the plan's ceiling is
 * shown, which is what the key would search at anyway.
 */
export function useKeyDepth(maxDepth: number): {
  depth: KeyDepth
  setDepth: (next: KeyDepth) => void
} {
  const [depth, setDepthState] = useState<KeyDepth>(() => clampKeyDepth(maxDepth, maxDepth))

  useEffect(() => {
    setDepthState(peekKeyDepth(maxDepth))
    const listener = (next: KeyDepth) => setDepthState(clampKeyDepth(next, maxDepth))
    keyDepthListeners.add(listener)
    return () => {
      keyDepthListeners.delete(listener)
    }
  }, [maxDepth])

  return {
    depth,
    setDepth: (next: KeyDepth) => {
      setKeyDepth(next, maxDepth)
      setDepthState(clampKeyDepth(next, maxDepth))
    },
  }
}
