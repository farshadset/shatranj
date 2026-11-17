import { test, expect } from '@playwright/test'

/** The signed-in name key the profile page keeps the reader's username under. */
const KEY = 'chess-profile-name'
const A = `seedpa${Date.now() % 100000}`
const B = `seedpb${Date.now() % 100000}`

async function api(path: string, body?: unknown) {
  return fetch(`${process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3001'}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
}

test('profile friend button follows the relation', async ({ page }) => {
  await api('/api/profile?action=register', {
    username: A,
    password: 'test-pass-1',
    confirmPassword: 'test-pass-1',
  })
  await api('/api/profile?action=register', {
    username: B,
    password: 'test-pass-1',
    confirmPassword: 'test-pass-1',
  })
  await page.goto(`/profile/${A}`)
  await page.evaluate(
    ([key, name]) => localStorage.setItem(key as string, name as string),
    [KEY, B],
  )

  await page.goto(`/profile/${A}`)
  await expect(page.getByTestId('profile-add-friend')).toBeVisible()

  await api('/api/profile?action=friend-request', { fromUsername: A, toUsername: B })
  await page.reload()
  await expect(page.getByTestId('profile-accept-friend')).toBeVisible()
  await expect(page.getByTestId('profile-reject-friend')).toBeVisible()
  await expect(page.getByTestId('profile-add-friend')).toHaveCount(0)

  await page.getByTestId('profile-accept-friend').click()
  await expect(page.getByTestId('profile-remove-friend')).toBeVisible()
  await expect(page.getByTestId('profile-accept-friend')).toHaveCount(0)

  await page.getByTestId('profile-remove-friend').click()
  await expect(page.getByTestId('profile-add-friend')).toBeVisible()

  await api('/api/profile?action=friend-request', { fromUsername: A, toUsername: B })
  await page.reload()
  await expect(page.getByTestId('profile-reject-friend')).toBeVisible()
  await page.getByTestId('profile-reject-friend').click()
  await expect(page.getByTestId('profile-add-friend')).toBeVisible()
  await expect(page.getByTestId('profile-remove-friend')).toHaveCount(0)
})

test('viewer with a non-ascii name still sees the answer buttons', async ({ page }) => {
  // register only demands three characters, so names with dashes and Persian
  // letters are real accounts; the profile page must not read them as signed
  // out, or their incoming requests render as a plain add button.
  const C = `کاربر-${Date.now() % 100000}`
  await api('/api/profile?action=register', {
    username: C,
    password: 'test-pass-1',
    confirmPassword: 'test-pass-1',
  })
  await api('/api/profile?action=friend-request', { fromUsername: A, toUsername: C })

  await page.goto('/profile/x')
  await page.evaluate(
    ([key, name]) => localStorage.setItem(key as string, name as string),
    [KEY, C],
  )
  await page.goto(`/profile/${A}`)
  await expect(page.getByTestId('profile-accept-friend')).toBeVisible()
  await expect(page.getByTestId('profile-reject-friend')).toBeVisible()
  await expect(page.getByTestId('profile-add-friend')).toHaveCount(0)

  await page.getByTestId('profile-accept-friend').click()
  await expect(page.getByTestId('profile-remove-friend')).toBeVisible()
})
