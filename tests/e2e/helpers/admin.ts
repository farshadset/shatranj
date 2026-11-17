import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'

/**
 * Signing in as the administrator, for the tests that need the desk or a publish.
 *
 * The reader's news page is open to everyone now, but the desk that decides what it
 * shows is guarded — and the card test needs something published to show. The sign-in
 * form is the one way in, so this is it: the awkward part of testing a guard is that the
 * thing being guarded is needed by the tests that guard something else, and without a
 * way in here those tests would each grow their own private copy of this.
 */

/**
 * Reads a value out of `.env.local`.
 *
 * Playwright does not load it — only Next does, and only for the server it starts — so a
 * value the tests need has to be read from the file directly. Process environment first,
 * because CI sets these itself and has no `.env.local` at all.
 */
export const envValue = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess

  try {
    for (const line of readFileSync(resolve(process.cwd(), '.env.local'), 'utf8').split('\n')) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) return rest.join('=').trim().replace(/^["']|["']$/g, '')
    }
  } catch {
    // No .env.local here.
  }
  return ''
}

/** The administrator's password, or an empty string when there is none. */
export const adminPassword = (): string => envValue('ADMIN_PASSWORD')

/**
 * Signs a page in as the administrator and leaves it on /news.
 *
 * Goes through the real form rather than writing the cookie, on purpose: a helper that
 * set the cookie by hand would keep passing if the sign-in route broke, and the sign-in
 * route is the part most worth having a test on.
 *
 * The `next` query is the sign-in page's own redirect target, and its fallback is the
 * desk itself — so without it the form lands the browser on /admin and this helper,
 * which hands the caller a page that is already on the reader's news page, would wait
 * on /news forever.
 */
export const signInAsAdmin = async (page: Page): Promise<void> => {
  await page.goto(`/admin?next=${encodeURIComponent('/news')}`)
  await page.getByTestId('admin-password-input').fill(adminPassword())
  await page.getByTestId('admin-login-submit').click()
  // A full load follows the sign-in, so the cookie is in place by the time this resolves.
  await page.waitForURL(/\/news$/)
}

/**
 * The cookie an already-signed-in browser holds, for tests that use the `request` fixture
 * and therefore have no browser to sign in with.
 *
 * Signs in only if the browser has not done it already, so a test that signed in to read
 * the page is not thrown back to /admin mid-run to collect a cookie it already has.
 */
export const adminCookieHeader = async (page: Page): Promise<string> => {
  const held = await page.context().cookies()
  if (!held.some((entry) => entry.name === 'chilli-admin')) {
    await signInAsAdmin(page)
  }

  const cookie = (await page.context().cookies()).find((entry) => entry.name === 'chilli-admin')
  return `chilli-admin=${cookie?.value ?? ''}`
}