import { fingerprintOf } from './fingerprint'
import { redactText } from './redact'

/**
 * Process-level failures the browser never sees.
 *
 * `uncaughtExceptionMonitor` rather than `uncaughtException` on purpose: a monitor
 * listener is notified without changing what Node does next. An ordinary listener
 * would keep a crashing process alive, which turns a loud restart into a quiet
 * half-dead server — the exact failure this site has spent the most time on.
 *
 * The write goes through the Data API directly rather than the Supabase client.
 * `instrumentation.ts` is compiled for the edge runtime too (the guard only
 * chooses at run time), and the client's module graph reaches `node:crypto`,
 * which webpack cannot resolve for the edge bundle. A plain `fetch` has no such
 * scheme, so the instrumentation file builds wherever Next compiles it.
 *
 * The write is fire-and-forget. If the database is the thing that is down, the
 * event is logged and dropped; a reporter that blocks or retries while the
 * database is unavailable makes the outage worse, and the process itself is
 * already in trouble.
 */

const INSTALLED = Symbol.for('chilli.serverTelemetry')

function clip(value: unknown, max: number): string {
  const text = value instanceof Error ? value.message : String(value ?? '')
  return text.length > max ? `${text.slice(0, max)}…` : text
}

export function recordServerError(value: unknown, origin: string): void {
  try {
    const url = process.env.SUPABASE_URL?.trim()
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
    const message = clip(redactText(clip(value, 500)), 500) || origin
    const stack = value instanceof Error ? clip(redactText(clip(value.stack ?? '', 4_000)), 4_000) : null
    const name =
      origin === 'unhandledRejection' ? 'server-unhandled-rejection' : 'server-uncaught-exception'

    if (!url || !key) {
      console.error(`[telemetry] ${name}: ${message}`)
      return
    }

    void fetch(`${url}/rest/v1/client_events`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        source: 'server',
        kind: 'error',
        name,
        fingerprint: fingerprintOf('error', name, null, message),
        message,
        stack,
        route: null,
        room_id: null,
        client_id: null,
        user_agent: null,
        detail: { pid: process.pid, origin },
      }),
    })
      .then(async (response) => {
        if (!response.ok) {
          console.warn('[telemetry] server event rejected:', response.status, await response.text())
        }
      })
      .catch((error) => {
        console.warn('[telemetry] server event insert failed:', error)
      })
  } catch (error) {
    console.warn('[telemetry] could not report server error:', error)
  }
}

export function installServerTelemetry(): void {
  const holder = globalThis as unknown as { [INSTALLED]?: boolean }
  if (holder[INSTALLED]) return
  holder[INSTALLED] = true

  // Fires for both uncaught exceptions and unhandled rejections, and never
  // intercepts the process's own handling of either.
  process.on('uncaughtExceptionMonitor', (error, origin) => {
    recordServerError(error, origin)
  })
}
