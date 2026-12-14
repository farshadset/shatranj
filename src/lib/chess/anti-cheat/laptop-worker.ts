import { getSupabaseAdmin } from '@/lib/profile/supabase-persistence'
import type { NetworkQuality, NetworkQualityState } from './network-quality'

/**
 * The laptop worker switch and its heartbeat.
 *
 * The switch is an administrator's decision stored in one row; the heartbeat is
 * what the worker on the manager's machine writes each time it checks its link,
 * so the panel can tell "enabled" from "enabled and actually reachable". A
 * worker whose last heartbeat is old or poor is shown as such rather than
 * trusted to do the day's audit.
 */

export const LAPTOP_STALE_MS = 5 * 60_000

export interface LaptopWorkerState {
  enabled: boolean
  runner: string | null
  lastSeenAt: string | null
  latencyMs: number | null
  jitterMs: number | null
  quality: NetworkQualityState | null
  /** True when a heartbeat is recent enough to believe. */
  online: boolean
  updatedAt: string | null
}

interface StateRow {
  enabled: boolean
  runner: string | null
  last_seen_at: string | null
  latency_ms: number | null
  jitter_ms: number | null
  quality: string | null
  updated_at: string | null
}

function requireClient() {
  const admin = getSupabaseAdmin()
  if (!admin) throw new Error('پایگاه داده در دسترس نیست.')
  return admin
}

function toState(row: StateRow): LaptopWorkerState {
  const lastSeen = row.last_seen_at ? Date.parse(row.last_seen_at) : null
  return {
    enabled: row.enabled === true,
    runner: row.runner,
    lastSeenAt: row.last_seen_at,
    latencyMs: row.latency_ms,
    jitterMs: row.jitter_ms,
    quality: (row.quality as NetworkQualityState | null) ?? null,
    online: lastSeen !== null && Date.now() - lastSeen < LAPTOP_STALE_MS,
    updatedAt: row.updated_at,
  }
}

export async function readLaptopWorkerState(): Promise<LaptopWorkerState> {
  const admin = requireClient()
  const { data, error } = await admin
    .from('laptop_worker_state' as never)
    .select('enabled, runner, last_seen_at, latency_ms, jitter_ms, quality, updated_at')
    .eq('id', true)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const row = (data as StateRow | null) ?? {
    enabled: false,
    runner: null,
    last_seen_at: null,
    latency_ms: null,
    jitter_ms: null,
    quality: null,
    updated_at: null,
  }
  return toState(row)
}

/** Turns the worker mode on or off. Only an administrator reaches this. */
export async function setLaptopWorkerEnabled(
  enabled: boolean,
  actor: string,
): Promise<LaptopWorkerState> {
  const admin = requireClient()
  const { error } = await admin
    .from('laptop_worker_state' as never)
    .update({ enabled, updated_at: new Date().toISOString() } as never)
    .eq('id', true)
  if (error) throw new Error(error.message)
  console.info(`[laptop-worker] ${enabled ? 'enabled' : 'disabled'} by ${actor}`)
  return readLaptopWorkerState()
}

/** The worker's own report: who it is and how its connection looks. */
export async function heartbeatLaptopWorker(input: {
  runner: string
  quality: NetworkQuality
}): Promise<LaptopWorkerState> {
  const admin = requireClient()
  const { error } = await admin
    .from('laptop_worker_state' as never)
    .update({
      runner: input.runner.slice(0, 80),
      last_seen_at: new Date().toISOString(),
      latency_ms: input.quality.medianMs,
      jitter_ms: input.quality.jitterMs,
      quality: input.quality.state,
      updated_at: new Date().toISOString(),
    } as never)
    .eq('id', true)
  if (error) throw new Error(error.message)
  return readLaptopWorkerState()
}
