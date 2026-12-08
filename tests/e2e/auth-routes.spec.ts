import { expect, test } from '@playwright/test'

import { requireDataApi } from './data-api-guard'
import { registerUserViaApi } from './register-via-api'

test.describe('dedicated auth routes', () => {
  test('/login is its own address and opens the login form', async ({ page }) => {
    await page.goto('/login')

    await expect(page).toHaveURL(/\/login$/)
    await expect(page).toHaveTitle(/ورود/)
    await expect(page.getByTestId('profile-login-btn')).toBeVisible()
    await expect(page.getByTestId('google-signin-btn')).toBeVisible()
    await expect(page.getByTestId('profile-register-btn')).toHaveCount(0)
  })

  test('/signup is its own address and opens the SMS signup form', async ({ page }) => {
    await page.goto('/signup')

    await expect(page).toHaveURL(/\/signup$/)
    await expect(page).toHaveTitle(/ثبت‌نام/)
    await expect(page.getByTestId('phone-auth-phone-input')).toBeVisible()
    await expect(page.getByTestId('profile-login-btn')).toHaveCount(0)
  })

  test('switching the form swaps the path, not a query parameter', async ({ page }) => {
    await page.goto('/login')

    await page.getByTestId('profile-mode-register').click()
    await expect(page).toHaveURL(/\/signup$/)

    await page.getByTestId('profile-mode-login').click()
    await expect(page).toHaveURL(/\/login$/)
  })

  test('the home rail sends both buttons to their dedicated routes', async ({ page }) => {
    await page.goto('/')
    await page.getByTestId('sidebar-signup-btn').click()
    await expect(page).toHaveURL(/\/signup$/)
    await expect(page.getByTestId('phone-auth-phone-input')).toBeVisible()

    await page.goto('/')
    await page.getByTestId('sidebar-login-btn').click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByTestId('profile-login-btn')).toBeVisible()
  })

  test('an old ?tab=profile&auth=register link still opens sign-up', async ({ page }) => {
    await page.goto('/?tab=profile&auth=register')

    await expect(page.getByTestId('phone-auth-phone-input')).toBeVisible()
  })

  test('leaving the auth route for a section returns to the home shell', async ({ page }) => {
    await page.goto('/login')

    await page.getByTestId('sidebar-item-puzzle').click()
    await expect(page).toHaveURL(/\/\?tab=puzzle$/)
  })
})

test.describe('signed-in visitors', () => {
  test.beforeAll(requireDataApi)

  test('/login and /signup send a signed-in reader to the profile', async ({ page }) => {
    const username = `authroute${Date.now() % 100000}`
    await registerUserViaApi(page, username)

    await page.goto('/login')
    await expect(page).toHaveURL(/\/\?tab=profile$/)

    await page.goto('/signup')
    await expect(page).toHaveURL(/\/\?tab=profile$/)
  })

  test('signing up with an SMS code lands on the profile', async ({ page }) => {
    const suffix = String(Date.now() % 10_000_000).padStart(7, '0')
    const phone = `0912${suffix}`
    const username = `authsms${suffix}`

    await page.goto('/signup')
    await page.getByTestId('phone-auth-phone-input').fill(phone)
    await page.getByTestId('phone-auth-send-btn').click()
    await expect(page.getByTestId('phone-auth-code-input')).toBeVisible()

    // The server runs with PHONE_OTP_DEBUG=1 in tests and echoes the code
    // instead of sending an SMS; the form shows it under the code field.
    const debugLine = await page
      .locator('p', { hasText: 'dev code:' })
      .first()
      .textContent()
    const code = (debugLine ?? '').replace(/[^0-9]/g, '').slice(0, 6)
    expect(code).toHaveLength(6)

    await page.getByTestId('phone-auth-code-input').fill(code)
    await page.getByTestId('phone-auth-verify-btn').click()
    await page.getByTestId('phone-auth-username-input').fill(username)
    await page.getByTestId('phone-auth-create-btn').click()

    await expect(page.getByTestId('profile-username-value')).toContainText(username)
    await expect(page).toHaveURL(/\/\?tab=profile$/)
  })
})
