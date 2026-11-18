/**
 * Next calls this once when the server starts.
 *
 * Only the Node runtime runs the reporter: an edge runtime has no persistent
 * process to watch, and `process.on` is not part of its API. The import is
 * dynamic so the database client never reaches an edge bundle.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { installServerTelemetry } = await import('./lib/telemetry/server')
  installServerTelemetry()
}
