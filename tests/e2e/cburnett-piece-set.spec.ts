import { test, expect } from '@playwright/test'

const SKIN_KEY = 'realtime-chess-piece-skin'
const CODES = ['wP','wN','wB','wR','wQ','wK','bP','bN','bB','bR','bQ','bK']

test('every piece resolves and actually draws', async ({ page }) => {
  await page.goto('/about', { waitUntil: 'domcontentloaded' })
  const result = await page.evaluate(async (codes) => {
    const out: Record<string, string> = {}
    for (const c of codes) {
      const img = new Image()
      img.src = `/chess/pieces/cburnett/${c}.svg`
      try {
        await img.decode()
        out[c] = `${img.naturalWidth}x${img.naturalHeight}`
      } catch { out[c] = 'FAILED' }
    }
    return out
  }, CODES)
  for (const c of CODES) expect(result[c], c).not.toBe('FAILED')
  console.log(result)
})

test('BSD asks for a credit, so it is on the /about list', async ({ page }) => {
  await page.goto('/about', { waitUntil: 'domcontentloaded' })
  await expect(page.getByText('Colin M. L. Burnett')).toBeVisible()
  await expect(page.getByText('کلاسیک', { exact: true })).toBeVisible()
})

test('it is the set the site draws before anybody chooses', async ({ page }) => {
  await page.goto('/personal', { waitUntil: 'domcontentloaded' })
  const imgs = page.locator('img[src*="/chess/pieces/cburnett/"]')
  await expect(imgs.first()).toBeVisible()
  expect(await imgs.count()).toBeGreaterThan(10)
})

test('the board draws it when it is the chosen set', async ({ page }) => {
  await page.goto('/personal', { waitUntil: 'domcontentloaded' })
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SKIN_KEY, 'cburnett'])
  await page.reload({ waitUntil: 'domcontentloaded' })
  const imgs = page.locator('img[src*="/chess/pieces/cburnett/"]')
  await expect(imgs.first()).toBeVisible()
  expect(await imgs.count()).toBeGreaterThan(10)
})

test('the puzzle promotion icons, which point here, are no longer broken', async ({ page }) => {
  await page.goto('/about', { waitUntil: 'domcontentloaded' })
  const broken = await page.evaluate(async () => {
    const bad: string[] = []
    for (const src of ['wQ','wR','wB','wN','bQ','bR','bB','bN']) {
      const img = new Image()
      img.src = `/chess/pieces/cburnett/${src}.svg`
      try { await img.decode() } catch { bad.push(src) }
    }
    return bad
  })
  expect(broken).toEqual([])
})
