/**
 * Is this connection good enough for the laptop worker to take work?
 *
 * Pure arithmetic over a handful of round-trip times, kept apart from the
 * measurement itself so the thresholds are testable and the worker script and
 * the panel can describe the same rule.
 *
 * "Good enough" is deliberately modest: the worker's job is a few database reads
 * and one write per game, so a slow-but-stable link is fine and a fast-but-dropping
 * one is not. Latency is judged by the median (one slow sample is noise), and
 * instability by the spread between the best and worst sample.
 */

export type NetworkQualityState = 'good' | 'poor' | 'offline'

export interface NetworkQuality {
  state: NetworkQualityState
  medianMs: number | null
  jitterMs: number | null
  failures: number
  samples: number
}

/** Above this median round trip, the link is too slow to claim work. */
export const POOR_MEDIAN_MS = 1_200
/** Above this spread, the link is unstable even if its median is fine. */
export const POOR_JITTER_MS = 800
/** A quarter of samples failing (rounded up) counts as unstable. */
export function allowedFailures(samples: number): number {
  return Math.max(1, Math.ceil(samples / 4))
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? Math.round((sorted[middle - 1] + sorted[middle]) / 2)
    : sorted[middle]
}

/** The verdict for one batch of samples; null is a failed request. */
export function networkQuality(samples: Array<number | null>): NetworkQuality {
  const total = samples.length
  const answered = samples.filter((value): value is number => value !== null && Number.isFinite(value))
  const failures = total - answered.length
  if (answered.length === 0) {
    return { state: 'offline', medianMs: null, jitterMs: null, failures, samples: total }
  }
  const medianMs = median(answered)
  const jitterMs = Math.round(Math.max(...answered) - Math.min(...answered))
  const unstable =
    failures > allowedFailures(total) || medianMs > POOR_MEDIAN_MS || jitterMs > POOR_JITTER_MS
  return {
    state: unstable ? 'poor' : 'good',
    medianMs,
    jitterMs,
    failures,
    samples: total,
  }
}
