import { expect, test } from '@playwright/test'

import {
  clampKeyDepth,
  KEY_DEPTH_STEPS,
  normalizeKeyDepth,
} from '@/lib/chess/review-depth'

test.describe('key depth choice', () => {
  test('the steps are the four the engine was measured at', () => {
    expect([...KEY_DEPTH_STEPS]).toEqual([8, 12, 16, 18])
  })

  test('a choice is clamped to the plan ceiling, never raised above it', () => {
    expect(clampKeyDepth(18, 8)).toBe(8)
    expect(clampKeyDepth(18, 12)).toBe(12)
    expect(clampKeyDepth(16, 12)).toBe(12)
    expect(clampKeyDepth(8, 18)).toBe(8)
    expect(clampKeyDepth(18, 18)).toBe(18)
  })

  test('an unknown stored value falls back to the cheapest step', () => {
    expect(normalizeKeyDepth('12')).toBe(12)
    expect(normalizeKeyDepth(18)).toBe(18)
    expect(normalizeKeyDepth('15')).toBe(8)
    expect(normalizeKeyDepth(undefined)).toBe(8)
  })
})
