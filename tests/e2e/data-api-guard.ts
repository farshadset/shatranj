import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

/**
 * Skipping the tests that need a database when there is not one to talk to.
 *
 * These suites write to a shared Supabase project. When its Data API stops answering
 * — which it did, for five hours, with `PGRST002` and a 503 on every endpoint — every
 * one of them fails, and the failure is a wall of identical timeouts that says nothing
 * about the code under test. It reads like the change broke the site, and the person
 * reading it has no way to tell that the site is fine and the database is down.
 *
 * So the state of the database is established before any of it runs, and a database
 * that is not there is a skip rather than a failure. What is lost is nothing: these
 * tests could not have passed either way, and the ones that need no database are
 * unaffected and still run.
 *
 * Playwright does not load `.env.local`, hence reading it here rather than trusting
 * `process.env`.
 */
const env = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    for (const line of readFileSync(resolve(process.cwd(), '.env.local'), 'utf8').split('\n')) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) return rest.join('=').trim().replace(/^["']|["']$/g, '')
    }
  } catch {
    // no .env.local
  }
  return ''
}

/** What the Data API answered, for the skip message. */
const probe = async (): Promise<{ ok: boolean; detail: string }> => {
  const url = env('SUPABASE_URL')
  const key = env('SUPABASE_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) return { ok: false, detail: 'SUPABASE_URL or the service key is not set' }

  try {
    const response = await fetch(`${url}/rest/v1/`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15_000),
    })
    if (response.ok) return { ok: true, detail: '' }
    const body = (await response.text()).slice(0, 200)
    return { ok: false, detail: `${response.status} ${body}` }
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Call from a suite's `beforeAll`. Skips the whole file when the Data API is not up.
 *
 * Deliberately a `beforeAll` and not a fixture: a fixture would run per test and ask
 * the database once per test, which is the load this is here to avoid.
 */
export const requireDataApi = async () => {
  const { ok, detail } = await probe()
  if (ok) return
  test.skip(
    true,
    `Data API is unavailable, so every test that writes a room would fail for a ` +
      `reason that is not the code: ${detail}. The database-free tests still run.`
  )
}

/**
 * The same check as an assertion, for a test that must fail rather than skip.
 *
 * For the suite that proves the site works end to end: if it passes while the database
 * is down, something is faking it, and a skip would hide that.
 */
export const expectDataApi = async () => {
  const { ok, detail } = await probe()
  expect(ok, `the Data API should be answering: ${detail}`).toBe(true)
}
