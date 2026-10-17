import { test, expect } from '@playwright/test'

const SKIN_KEY = 'realtime-chess-piece-skin'

test('every piece of the classic set resolves', async ({ page }) => {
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

test('it is a known set, so a stored choice is not discarded', async ({ page }) => {
  await page.goto('/about', { waitUntil: 'domcontentloaded' })
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SKIN_KEY, 'classic'])
  await page.reload({ waitUntil: 'domcontentloaded' })
  expect(await page.evaluate(([k]) => localStorage.getItem(k), [SKIN_KEY])).toBe('classic')
})

test('the board draws it', async ({ page }) => {
  // Set it after a first load: localStorage is per-origin and about:blank has none.
  await page.goto('/personal', { waitUntil: 'domcontentloaded' })
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SKIN_KEY, 'classic'])
  await page.reload({ waitUntil: 'domcontentloaded' })
  const imgs = page.locator('img[src*="/chess/pieces/"]')
  await expect(imgs.first()).toHaveAttribute('src', /classic\/[wb][PNBRQK]\.png/)
})

test('it stays off the credits page, because CC0 asks for nothing', async ({ page }) => {
  await page.goto('/about', { waitUntil: 'domcontentloaded' })
  // Exact rather than substring: the picker also carries a set whose name starts the
  // same way, and this assertion is about ours specifically.
  await expect(page.getByText('کلاسیک', { exact: true })).toHaveCount(0)
  await expect(page.getByText('رِوس‌جی‌اف‌ایکس')).toHaveCount(0)
})
