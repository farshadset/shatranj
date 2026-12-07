import { expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  createPlayerToken,
  PLAYER_SESSION_COOKIE,
} from '@/lib/auth/session'

/**
 * A signed-in account linked to Google, for the tests that need engine access.
 *
 * Engine features are closed to guests and to accounts that never verified
 * through Google. Driving the real sign-in would need Google's consent screen,
 * so the account is made directly: a profile row, an `oauth_accounts` row that
 * is what `resolveViewer` reads, and the same signed session cookie the login
 * route would have minted. The Google link is the only thing faked; the cookie
 * is signed by the app's own session code.
 */

export const envValue = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    const contents = readFileSync(resolve(process.cwd(), '.env.local'), 'utf8')
    for (const line of contents.split('\n')) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) return rest.join('=').trim().replace(/^["']|["']$/g, '')
    }
  } catch {
    // No .env.local here.
  }
  return ''
}

const CREATED: string[] = []

/**
 * One account per worker, reused by every test in the file.
 *
 * Creating one per test would write rows for every test for no extra coverage;
 * the cookie is what each test's context needs, and the token can be shared.
 */
let cached: { username: string; token: string } | null = null

/**
 * Copies the values the app's own session code reads into `process.env`.
 *
 * `createPlayerToken` reads the secret from the environment, and Playwright does
 * not load `.env.local`; doing it once here keeps every caller from repeating it.
 */
function ensureEnvLoaded(): void {
  for (const key of ['AUTH_SESSION_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
    if (process.env[key]) continue
    const value = envValue(key)
    if (value) process.env[key] = value
  }
}

/** Removes the accounts this helper made; call from `afterAll`. */
export async function cleanupGoogleAccounts(): Promise<void> {
  ensureEnvLoaded()
  const url = envValue('SUPABASE_URL')
  const key = envValue('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) return
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  for (const username of CREATED.splice(0)) {
    await fetch(
      `${url}/rest/v1/profiles?normalized_username=eq.${encodeURIComponent(username)}`,
      { method: 'DELETE', headers },
    )
  }
  // The token pointed at an account that no longer exists; a later file in the
  // same worker must make a fresh one instead of reusing it.
  cached = null
}

/**
 * Creates the account and leaves the browser signed in as it.
 *
 * Returns the username, so a test can name it in an assertion or clean it up.
 */
export async function signInAsGoogleLinkedAccount(
  page: Page,
  prefix = 'gacc',
): Promise<string> {
  ensureEnvLoaded()
  if (cached) {
    await page.context().addCookies([
      {
        name: PLAYER_SESSION_COOKIE,
        value: cached.token,
        url: 'http://127.0.0.1:3001',
      },
    ])
    return cached.username
  }
  const url = envValue('SUPABASE_URL')
  const key = envValue('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) throw new Error('Supabase env is not configured')

  const username =
    `${prefix}${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 5)}`
      .toLowerCase()
      .slice(0, 24)
  CREATED.push(username)

  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  }
  const profileResponse = await fetch(`${url}/rest/v1/profiles`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ username, normalized_username: username }),
  })
  expect(profileResponse.ok, `profile insert: ${profileResponse.status}`).toBe(true)
  const profiles = (await profileResponse.json()) as Array<{ id: string }>
  expect(profiles.length).toBe(1)

  const linkResponse = await fetch(`${url}/rest/v1/oauth_accounts`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      provider: 'google',
      subject: `test-${username}`,
      email: `${username}@example.test`,
      email_verified: true,
      display_name: username,
      profile_id: profiles[0].id,
      normalized_username: username,
    }),
  })
  expect(linkResponse.ok, `oauth link insert: ${linkResponse.status}`).toBe(true)

  const token = await createPlayerToken(username)
  expect(token, 'AUTH_SESSION_SECRET must be configured').not.toBeNull()
  cached = { username, token: token as string }
  await page.context().addCookies([
    {
      name: PLAYER_SESSION_COOKIE,
      value: token as string,
      url: 'http://127.0.0.1:3001',
    },
  ])
  return username
}
