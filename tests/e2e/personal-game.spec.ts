import { expect, test } from '@playwright/test'

test('a personal game survives a reload from local storage', async ({ page }) => {
  await page.goto('/personal?minutes=10&increment=0')

  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()
  await expect(page.getByTestId('move-list')).toContainText('e4')

  await page.reload()

  // The board, the move list and the clock all come back from the stored snapshot,
  // not from the room's initial position.
  await expect(page.getByTestId('chess-square-e4').locator('[data-piece]')).toHaveAttribute(
    'data-piece',
    'wp',
  )
  await expect(page.getByTestId('move-list')).toContainText('e4')
})

test('another time control starts a new game instead of restoring the old one', async ({
  page,
}) => {
  await page.goto('/personal?minutes=10&increment=0')
  await page.getByTestId('chess-square-e2').click()
  await page.getByTestId('chess-square-e4').click()
  await expect(page.getByTestId('move-list')).toContainText('e4')

  await page.goto('/personal?minutes=5&increment=0')

  await expect(page.getByTestId('chess-square-e4').locator('[data-piece]')).toHaveCount(0)
  await expect(page.getByTestId('move-list')).not.toContainText('e4')
})
