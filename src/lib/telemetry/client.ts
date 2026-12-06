/**
 * The browser's side of the error feed.
 *
 * The console already carries breadcrumbs for whoever has devtools open. This
 * module is for the player who does not: it catches what escapes a render or a
 * promise, notices the API answering 5xx, and watches for the two interaction
 * patterns that say a control is not doing anything — repeated clicks and clicks
 * that change nothing.
 *
 * The rules are chosen to be safe on a free-tier database that has already been
 * knocked over by traffic:
 *
 * - errors go immediately, because an error boundary may reload the page before
 *   any timer runs; everything else is batched and sent on a slow interval or
 *   when the tab is hidden,
 * - a session is capped, an identical event is deduplicated, and a failed send is
 *   dropped rather than retried: telemetry must never become the load it exists
 *   to warn about,
 * - nothing here may throw into the app. Every entry point is wrapped, and the
 *   beacon is the original `fetch` captured before the observer below replaces it.
 */

import { getClientId } from '@/lib/client-identity'
import { redactDetailValue, redactRoute, redactText } from './redact'

export type ClientEventKind = 'error' | 'frustration' | 'network'

export interface ClientEventInput {
  kind: ClientEventKind
  name: string
  message?: string
  stack?: string
  roomId?: string
  detail?: Record<string, unknown>
}

const ENDPOINT = '/api/telemetry'
const MAX_QUEUE = 40
const MAX_SESSION_EVENTS = 120
const MAX_BATCH = 20
const FLUSH_MS = 5_000
const DEDUPE_MS = 10_000
const DEAD_CLICK_MS = 1_500
const RAGE_WINDOW_MS = 1_000
const RAGE_CLICKS = 3

interface QueuedEvent {
  kind: ClientEventKind
  name: string
  message?: string
  stack?: string
  route?: string
  roomId?: string
  detail?: Record<string, unknown>
}

declare global {
  interface Window {
    __chilliTelemetryInstalled?: boolean
  }
}

let nativeFetch: typeof fetch | null = null
let queue: QueuedEvent[] = []
let timer: number | null = null
let sent = 0
const seen = new Map<string, number>()

let requestsInFlight = 0
let rageKey = ''
let rageCount = 0
let rageAt = 0
let lastMutationCount = 0

function clip(value: unknown, max: number): string {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value)
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function errorParts(value: unknown): { message: string; stack?: string } {
  if (value instanceof Error) {
    return { message: clip(value.message || value.name || 'Error', 500), stack: clip(value.stack, 4_000) }
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const message = clip(record.message ?? record.reason ?? record.error ?? value, 500)
    const stack = typeof record.stack === 'string' ? clip(record.stack, 4_000) : undefined
    return { message: message || 'Object error', stack }
  }
  return { message: clip(value ?? 'Unknown error', 500) || 'Unknown error' }
}

function sanitiseDetail(detail: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!detail) return undefined
  const out: Record<string, unknown> = {}
  let keys = 0
  for (const [key, value] of Object.entries(detail)) {
    if (keys >= 12) break
    if (typeof value === 'string') {
      const redacted = redactDetailValue(key, value)
      if (redacted) out[key] = clip(redacted, 200)
    } else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
    else if (typeof value === 'boolean' || value === null) out[key] = value
    else continue
    keys += 1
  }
  return keys > 0 ? out : undefined
}

function eventKey(event: QueuedEvent): string {
  return `${event.kind}|${event.name}|${event.route ?? ''}|${(event.message ?? '').slice(0, 120)}`
}

function schedule(): void {
  if (timer !== null || typeof window === 'undefined') return
  timer = window.setTimeout(() => {
    timer = null
    flush(false)
  }, FLUSH_MS)
}

function bodyFor(batch: QueuedEvent[]): string {
  return JSON.stringify({ clientId: getClientId(), events: batch })
}

function flush(sync: boolean): void {
  if (typeof window === 'undefined') return
  if (timer !== null) {
    window.clearTimeout(timer)
    timer = null
  }
  const batch = queue.splice(0, MAX_BATCH)
  if (batch.length === 0) return
  sent += batch.length

  const body = bodyFor(batch)
  if (sync && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      if (navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }))) {
        return
      }
    } catch {
      // Fall through to keepalive fetch; a beacon that refuses must not lose the
      // error it was carrying.
    }
  }
  const send = nativeFetch ?? (typeof fetch === 'function' ? fetch.bind(window) : null)
  if (!send) return
  void send(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => {
    // Telemetry that cannot be delivered is dropped. Retrying would make a bad
    // connection generate the traffic that hides the original problem.
  })
  if (queue.length > 0) schedule()
}

export function reportClientEvent(event: ClientEventInput): void {
  try {
    if (typeof window === 'undefined') return
    if (sent + queue.length >= MAX_SESSION_EVENTS) return

    const normalised: QueuedEvent = {
      kind: event.kind,
      name: clip(event.name, 80),
      message: event.message ? clip(redactText(event.message), 500) : undefined,
      stack: event.stack ? clip(redactText(event.stack), 4_000) : undefined,
      route: redactRoute(window.location.pathname) ?? undefined,
      roomId: event.roomId ? clip(event.roomId, 64) : undefined,
      detail: sanitiseDetail(event.detail),
    }

    const now = Date.now()
    const key = eventKey(normalised)
    const last = seen.get(key) ?? 0
    if (now - last < DEDUPE_MS) return
    seen.set(key, now)
    if (seen.size > 200) {
      for (const [entry, at] of seen) {
        if (now - at > DEDUPE_MS * 3) seen.delete(entry)
      }
    }

    if (queue.length >= MAX_QUEUE) {
      // Drop the oldest non-error first; an error is the part worth keeping.
      const dropAt = queue.findIndex((item) => item.kind !== 'error')
      queue.splice(dropAt >= 0 ? dropAt : 0, 1)
    }
    queue.push(normalised)

    if (normalised.kind === 'error') flush(true)
    else schedule()
  } catch {
    // Observation must never be the reason a page fails.
  }
}

export function reportClientError(
  value: unknown,
  context?: { name?: string; roomId?: string; detail?: Record<string, unknown> }
): void {
  const { message, stack } = errorParts(value)
  reportClientEvent({
    kind: 'error',
    name: context?.name ?? 'client-error',
    message,
    stack,
    roomId: context?.roomId,
    detail: context?.detail,
  })
}

function interactiveTarget(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null
  const element = target.closest(
    'button, a, [role="button"], input[type="submit"], input[type="button"], select, summary'
  )
  if (!element) return null
  if (element.closest('[data-telemetry-ignore]')) return null
  if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') return null
  if (element instanceof HTMLAnchorElement) {
    if (element.target === '_blank' || element.hasAttribute('download')) return null
    const href = element.getAttribute('href') ?? ''
    if (href.startsWith('mailto:') || href.startsWith('tel:')) return null
  }
  return element
}

function describeTarget(element: Element): string {
  const id = element.id ? `#${element.id}` : ''
  const testId = element.getAttribute('data-testid')
  const label = (element.getAttribute('aria-label') ?? element.getAttribute('title') ?? '')
    .trim()
    .slice(0, 40)
  // Visible text can be a username, a chat line or an email. The id, test id and
  // accessible label identify the control without copying what the player read.
  const safeLabel = label ? redactText(label) ?? '' : ''
  return `${element.tagName.toLowerCase()}${id}${testId ? `[${testId}]` : ''}${safeLabel ? `:${safeLabel}` : ''}`
}

function installInteractions(): void {
  const observer =
    typeof MutationObserver === 'function'
      ? new MutationObserver((records) => {
          lastMutationCount += records.length
        })
      : null
  observer?.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  })

  document.addEventListener(
    'click',
    (event) => {
      try {
        const element = interactiveTarget(event.target)
        if (!element) return
        const target = describeTarget(element)
        const now = Date.now()

        if (target === rageKey && now - rageAt < RAGE_WINDOW_MS) {
          rageCount += 1
        } else {
          rageKey = target
          rageCount = 1
        }
        rageAt = now
        if (rageCount >= RAGE_CLICKS) {
          rageCount = -5
          reportClientEvent({
            kind: 'frustration',
            name: 'rage-click',
            detail: { target, clicks: RAGE_CLICKS },
          })
        }

        const path = window.location.pathname
        const requests = requestsInFlight
        const mutations = lastMutationCount
        const elementMutations = { count: 0 }
        // A <summary> toggles the `open` attribute on its parent <details>, which
        // is one mutation the clicked element's own subtree never sees. Observing
        // the details keeps a native accordion from looking like a dead click.
        const observeRoot =
          element.tagName === 'SUMMARY' && element.parentElement instanceof HTMLDetailsElement
            ? element.parentElement
            : element
        const localObserver =
          typeof MutationObserver === 'function'
            ? new MutationObserver((records) => {
                elementMutations.count += records.length
              })
            : null
        localObserver?.observe(observeRoot, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        })

        window.setTimeout(() => {
          try {
            localObserver?.disconnect()
            if (window.location.pathname !== path) return
            // The control removed itself (a dismissed banner, a collapsed panel):
            // that is the click working, not a dead one.
            if (!element.isConnected) return
            // An anchor to another document is a navigation already in flight. On
            // a slow connection the next page can take longer than this window,
            // and calling that a dead click blames the button for the network.
            if (element instanceof HTMLAnchorElement) {
              try {
                if (new URL(element.href, window.location.href).pathname !== window.location.pathname) {
                  return
                }
              } catch {
                // An unparsable href is not evidence either way; keep the signal.
              }
            }
            const pageChanged = lastMutationCount - mutations > 5
            if (pageChanged || elementMutations.count > 0) return
            if (requestsInFlight !== requests) return
            reportClientEvent({
              kind: 'frustration',
              name: 'dead-click',
              detail: { target },
            })
          } catch {
            // Same rule as above: a detector that throws is worse than no detector.
          }
        }, DEAD_CLICK_MS)
      } catch {
        // Ignore malformed events from the page itself.
      }
    },
    true
  )
}

function installFetchObserver(): void {
  if (typeof window.fetch !== 'function') return
  nativeFetch = window.fetch.bind(window)
  window.fetch = function observedFetch(input: RequestInfo | URL, init?: RequestInit) {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    let path = ''
    try {
      const parsed = new URL(url, window.location.href)
      if (parsed.origin === window.location.origin) path = parsed.pathname
    } catch {
      // A request that cannot be parsed is still allowed through untouched.
    }
    requestsInFlight += 1
    const settle = () => {
      requestsInFlight = Math.max(0, requestsInFlight - 1)
    }
    return nativeFetch!(input, init).then(
      (response) => {
        settle()
        if (path.startsWith('/api/') && path !== ENDPOINT && response.status >= 500) {
          reportClientEvent({
            kind: 'network',
            name: 'api-failed',
            message: `${response.status} ${path}`,
            detail: { endpoint: path, status: response.status },
          })
        }
        return response
      },
      (error) => {
        settle()
        const name = error && typeof error === 'object' ? (error as { name?: string }).name : ''
        // While the browser itself says it is offline, a failed background read
        // is the expected state, not a server problem worth storing for a month.
        const offline =
          typeof navigator !== 'undefined' && navigator.onLine === false
        if (path && path !== ENDPOINT && name !== 'AbortError' && !offline) {
          reportClientEvent({
            kind: 'network',
            name: 'network-error',
            message: clip(error instanceof Error ? error.message : error, 300),
            detail: { endpoint: path },
          })
        }
        throw error
      }
    )
  }
}

function installErrorHandlers(): void {
  window.addEventListener('error', (event) => {
    const value = event.error ?? event.message
    // "Script error." is what a cross-origin script without CORS leaves behind;
    // the file and position are the only clue that survives, so they travel too.
    reportClientError(value, {
      name: 'window-error',
      detail: {
        filename: event.filename || undefined,
        line: event.lineno || undefined,
        column: event.colno || undefined,
      },
    })
  })
  window.addEventListener('unhandledrejection', (event) => {
    reportClientError(event.reason, { name: 'unhandled-rejection' })
  })
  window.addEventListener('pagehide', () => flush(true))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush(true)
  })
}

export function initTelemetry(): void {
  try {
    if (typeof window === 'undefined' || window.__chilliTelemetryInstalled) return
    window.__chilliTelemetryInstalled = true
    installErrorHandlers()
    installInteractions()
    installFetchObserver()
  } catch {
    // Telemetry is not allowed to stop the page from starting.
  }
}
