import { expect, test } from '@playwright/test'

import { requireDataApi } from './data-api-guard'

test.describe('dedicated auth routes', () => {
  test('/login is its own address and opens the login form', async ({ page }) => {
    await page.goto('/login')

    await expect(page).toHaveURL(/\/login$/)
    await expect(page).toHaveTitle(/ورود/)
    await expect(page.getByTestId('profile-login-btn')).toBeVisible()
    await expect(page.getByTestId('google-signin-btn')).toBeVisible()
    await expect(page.getByTestId('profile-register-btn')).toHaveCount(0)
  })

  test('/signup is its own address and opens the register form', async ({ page }) => {
    await page.goto('/signup')

    await expect(page).toHaveURL(/\/signup$/)
    await expect(page).toHaveTitle(/ثبت‌نام/)
    await expect(page.getByTestId('profile-confirm-password-input')).toBeVisible()
    await expect(page.getByTestId('profile-register-btn')).toBeVisible()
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
    await expect(page.getByTestId('profile-register-btn')).toBeVisible()

    await page.goto('/')
    await page.getByTestId('sidebar-login-btn').click()
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByTestId('profile-login-btn')).toBeVisible()
  })

  test('an old ?tab=profile&auth=register link still opens sign-up', async ({ page }) => {
    await page.goto('/?tab=profile&auth=register')

    await expect(page.getByTestId('profile-register-btn')).toBeVisible()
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

    await page.goto('/?tab=profile')
    await page.getByTestId('profile-mode-register').click()
    await page.getByTestId('profile-name-input').fill(username)
    await page.getByTestId('profile-password-input').fill('test-pass-1')
    await page.getByTestId('profile-confirm-password-input').fill('test-pass-1')
    await page.getByTestId('profile-register-btn').click()
    await expect(page.getByTestId('profile-username-value')).toContainText(username)

    await page.goto('/login')
    await expect(page).toHaveURL(/\/\?tab=profile$/)

    await page.goto('/signup')
    await expect(page).toHaveURL(/\/\?tab=profile$/)
  })

  test('registering on /signup lands on the profile', async ({ page }) => {
    const username = `authsignup${Date.now() % 100000}`

    await page.goto('/signup')
    await page.getByTestId('profile-name-input').fill(username)
    await page.getByTestId('profile-password-input').fill('test-pass-1')
    await page.getByTestId('profile-confirm-password-input').fill('test-pass-1')
    await page.getByTestId('profile-register-btn').click()

    await expect(page.getByTestId('profile-username-value')).toContainText(username)
    await expect(page).toHaveURL(/\/\?tab=profile$/)
  })
})
