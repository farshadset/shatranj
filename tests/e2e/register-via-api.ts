import { expect, type Page } from '@playwright/test'

/**
 * Creates an account through the register API and makes the page believe it is
 * signed in, the way the removed signup form used to.
 *
 * The signup form now sends an SMS code, which the suite cannot read, so tests
 * that just need "a signed-in user" use the API (still open in development) and
 * seed the localStorage name the shell reads on load.
 */
export async function registerUserViaApi(
  page: Page,
  username: string,
  password = 'test-pass-1',
): Promise<void> {
  const response = await page.request.post('/api/profile/register', {
    data: { username, password, confirmPassword: password },
  })
  expect(
    response.ok(),
    `register ${username}: ${response.status()} ${await response.text()}`,
  ).toBeTruthy()

  await page.goto('/?tab=profile', { waitUntil: 'domcontentloaded' })
  await page.evaluate((name) => {
    localStorage.setItem('chess-profile-name', name)
  }, username)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByTestId('profile-username-value')).toContainText(username)
}
