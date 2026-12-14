import { expect, test } from '@playwright/test'

import {
  allowedFailures,
  networkQuality,
  POOR_JITTER_MS,
  POOR_MEDIAN_MS,
} from '@/lib/chess/anti-cheat/network-quality'

test.describe('laptop worker network check', () => {
  test('no answer at all is offline, not merely poor', () => {
    expect(networkQuality([null, null, null]).state).toBe('offline')
    expect(networkQuality([]).state).toBe('offline')
  })

  test('a fast stable link is good, judged by the median', () => {
    const quality = networkQuality([100, 120, 90])
    expect(quality.state).toBe('good')
    expect(quality.medianMs).toBe(100)
    expect(quality.jitterMs).toBe(30)
  })

  test('a slow median is poor, and a single wild spike counts as instability', () => {
    expect(
      networkQuality([POOR_MEDIAN_MS + 100, POOR_MEDIAN_MS + 200, POOR_MEDIAN_MS + 150]).state,
    ).toBe('poor')
    // Conservative on purpose: a five-second spike on a three-sample check is a
    // reason not to start a long analysis, even if the median looks fine.
    expect(networkQuality([100, 120, 5000]).state).toBe('poor')
  })

  test('an unstable link is poor even when its median is fast', () => {
    const quality = networkQuality([50, 50 + POOR_JITTER_MS + 10, 60])
    expect(quality.state).toBe('poor')
  })

  test('too many failed samples is poor', () => {
    const samples = 4
    const allowed = allowedFailures(samples)
    const answered = [100, 110]
    const failed = Array.from({ length: samples - answered.length }, () => null)
    expect(networkQuality([...answered, ...failed]).state).toBe('poor')
    expect(allowed).toBe(1)
  })
})
