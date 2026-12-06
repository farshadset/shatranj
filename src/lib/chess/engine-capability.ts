/**
 * What this tab has learned about the browser engine.
 *
 * A failed engine load is not a verdict about the device forever: a tunnel that
 * was still coming up, a flaky mobile connection or a worker the OS killed under
 * memory pressure all look the same from here. The marker therefore expires, so a
 * reader who reloads or tries again after ten minutes gets another chance.
 *
 * Kept in sessionStorage rather than localStorage because it describes this tab's
 * engine process, not the device. A second tab may well have a working worker.
 */
const STORAGE_KEY = 'chillichess.engine-unavailable.v1'
const UNAVAILABLE_TTL_MS = 10 * 60_000

function storage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** Records a failure so the next analysis can choose the server without trying again. */
export function markBrowserEngineUnavailable(): void {
  try {
    storage()?.setItem(STORAGE_KEY, String(Date.now()))
  } catch {
    // Storage can be disabled; the capability decision then falls back to trying.
  }
}

/** Forgets a failure after a working load, or when a new deployment proves otherwise. */
export function clearBrowserEngineUnavailable(): void {
  try {
    storage()?.removeItem(STORAGE_KEY)
  } catch {
    // Same as above: nothing to clear.
  }
}

/**
 * Whether this tab recently failed to start the engine.
 *
 * The TTL is deliberately short. A stale marker would turn a temporary network
 * failure into a permanently server-backed browser, and that is the cost this
 * helper exists to avoid.
 */
export function browserEngineUnavailable(): boolean {
  const store = storage()
  if (!store) return false
  const raw = store.getItem(STORAGE_KEY)
  if (!raw) return false
  const at = Number.parseInt(raw, 10)
  if (!Number.isFinite(at) || Date.now() - at >= UNAVAILABLE_TTL_MS) {
    clearBrowserEngineUnavailable()
    return false
  }
  return true
}
