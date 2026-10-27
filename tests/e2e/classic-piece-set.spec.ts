import { test, expect } from '@playwright/test'

const SKIN_KEY = 'realtime-chess-piece-skin'

test('every piece of the classic set still resolves from disk', async ({ page }) => {
  await page.goto('/about', { waitUntil: 'domcontentloaded' })
  const broken = await page.evaluate(async () => {
    const codes = ['wP','wN','wB','wR','wQ','wK','bP','bN','bB','bR','bQ','bK']
    const bad: string[] = []
    for (const c of codes) {
      const img = new Image()
      img.src = `/chess/pieces/classic/${c}.png`
      try { await img.decode() } catch { bad.push(c) }
    }
    return bad
  })
  expect(broken, `unresolved: ${broken}`).toEqual([])
})

test('a stored classic choice is discarded, and the board draws the site default', async ({ page }) => {
  await page.goto('/personal', { waitUntil: 'domcontentloaded' })
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SKIN_KEY, 'classic'])
  await page.reload({ waitUntil: 'domcontentloaded' })
  const imgs = page.locator('img[src*="/chess/pieces/"]')
  await expect(imgs.first()).toHaveAttribute('src', /cburnett\/[wb][PNBRQK]\.svg/)
})

test('it stays off the credits page, because CC0 asks for nothing', async ({ page }) => {
  await page.goto('/about', { waitUntil: 'domcontentloaded' })
  await expect(page.getByText('رِوس‌جی‌اف‌ایکس')).toHaveCount(0)
})
