import { expect, test } from '@playwright/test'

import { requireDataApi } from './data-api-guard'

test.describe('login page', () => {
  test('offers Google sign-in beside the password form', async ({ page }) => {
    await page.goto('/?tab=profile')

    await expect(page.getByTestId('google-signin-btn')).toBeVisible()
    await expect(page.getByTestId('google-signin-btn')).toHaveText(/ورود با گوگل/)
    await expect(page.getByTestId('profile-login-btn')).toBeVisible()
    await expect(page.getByTestId('profile-register-btn')).toHaveCount(0)
  })
})

test.describe('google oauth routes', () => {
  test('session lookup without a cookie answers 401', async ({ request }) => {
    const response = await request.get('/api/auth/session')

    expect(response.status()).toBe(401)
    expect(await response.json()).toMatchObject({ error: { code: 'NO_SESSION' } })
  })

  test('start either leaves for Google or explains that it is not configured', async ({
    request,
  }) => {
    const response = await request.get('/api/auth/google/start?next=/?tab=profile', {
      maxRedirects: 0,
    })

    expect(response.status()).toBe(302)
    const location = response.headers()['location'] ?? ''
    if (location.startsWith('https://accounts.google.com/')) {
      const url = new URL(location)
      expect(url.searchParams.get('client_id')).toBeTruthy()
      expect(url.searchParams.get('code_challenge_method')).toBe('S256')
      expect(url.searchParams.get('state')).toBeTruthy()
    } else {
      expect(location).toContain('auth_error=google_not_configured')
    }
  })

  test('a callback with no attempt cookie is refused as an expired request', async ({
    request,
  }) => {
    const response = await request.get('/api/auth/google/callback?state=unknown&code=x', {
      maxRedirects: 0,
    })

    expect(response.status()).toBe(302)
    const location = response.headers()['location'] ?? ''
    // An unconfigured deployment answers before it looks for the attempt cookie.
    expect(location).toMatch(/auth_error=google_(state|not_configured)/)
  })

  test('a user cancelling on Google comes back as a cancel, not a failure', async ({
    request,
  }) => {
    const response = await request.get(
      '/api/auth/google/callback?error=access_denied',
      { maxRedirects: 0 },
    )

    expect(response.status()).toBe(302)
    expect(response.headers()['location'] ?? '').toContain('auth_error=google_denied')
  })
})

test.describe('credential endpoints', () => {
  test.beforeAll(requireDataApi)

  test('a cross-site login post is refused before credentials are read', async ({
    request,
  }) => {
    const response = await request.post('/api/profile?action=login', {
      headers: { 'sec-fetch-site': 'cross-site' },
      data: { username: 'someone', password: 'secret123' },
      maxRedirects: 0,
    })

    expect(response.status()).toBe(403)
    expect(await response.json()).toMatchObject({ error: { code: 'CROSS_ORIGIN' } })
  })

  test('a same-origin login is not turned away by the origin guard', async ({ request }) => {
    const response = await request.post('/api/profile?action=login', {
      headers: { origin: 'http://127.0.0.1:3001' },
      data: { username: `nobody_${Date.now()}`, password: 'secret123' },
      maxRedirects: 0,
    })

    // With reCAPTCHA configured the tokenless request stops at the CAPTCHA gate,
    // which is the intended order: origin first, then Google. Without it the
    // request reaches the store and comes back as unknown credentials.
    if (response.status() === 400) {
      expect(await response.json()).toMatchObject({ error: { code: 'CAPTCHA_REQUIRED' } })
      return
    }
    expect([401, 404]).toContain(response.status())
  })
})
