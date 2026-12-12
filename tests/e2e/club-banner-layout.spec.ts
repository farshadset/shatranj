import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { requireDataApi } from './data-api-guard'

test.beforeAll(requireDataApi)

/**
 * The club flag ends where the members card begins.
 *
 * The banner is a tall image pulled up by a negative margin, so its pole's bottom
 * edge is not part of any layout the browser computes: it is the image's height
 * against the header's, and it silently drifted over the card below once. The
 * margin is a number that has to be re-derived whenever the banner width, its
 * scale, the header height or the heading between them changes, so this measures
 * the result instead of trusting the number.
 *
 * A club is created through the real form and removed afterwards, so the check
 * runs on the same DOM a reader gets.
 */

const supabaseEnv = (key: string): string => {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    for (const line of readFileSync(resolve(process.cwd(), '.env.local'), 'utf8').split('\n')) {
      const [name, ...rest] = line.trim().split('=')
      if (name?.trim() === key) return rest.join('=').trim().replace(/^["']|["']$/g, '')
    }
  } catch {
    // no .env.local
  }
  return ''
}

let createdClubId: string | null = null

test.afterEach(async () => {
  if (!createdClubId) return
  const url = supabaseEnv('SUPABASE_URL')
  const key = supabaseEnv('SUPABASE_SERVICE_ROLE_KEY')
  if (url && key) {
    await fetch(`${url}/rest/v1/clubs?id=eq.${createdClubId}`, {
      method: 'DELETE',
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    })
  }
  createdClubId = null
})

test('the flag pole is tangent to the members card on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/clubs')

  // The guest identity is shared by the whole local stack, so it may already
  // belong to a club from an earlier run; then the list's card is the club page
  // to measure. If neither a create button nor a club exists, there is nothing
  // to measure and the layout is not what this checks.
  const create = page.getByRole('button', { name: 'ساخت باشگاه' })
  const canCreate = await create
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
    .then(() => true)
    .catch(() => false)

  if (canCreate) {
    await create.first().click()
    await page.getByRole('textbox', { name: 'نام باشگاه' }).fill('باشگاه تست چیدمان')
    await page.getByRole('textbox', { name: 'تگ' }).fill(`L${String(Date.now()).slice(-4)}`)
    await page.getByRole('button', { name: 'ساخت باشگاه' }).last().click()
    await page.waitForURL(/\/clubs\/[0-9a-f-]{36}$/)
    createdClubId = new URL(page.url()).pathname.split('/').pop() ?? null
  } else {
    const card = page.locator('a[href^="/clubs/"]').filter({ has: page.locator('h3') }).first()
    const hasClub = await card
      .waitFor({ state: 'visible', timeout: 10_000 })
      .then(() => true)
      .catch(() => false)
    test.skip(!hasClub, 'no club to measure')
    await card.click()
    await page.waitForURL(/\/clubs\/[0-9a-f-]{36}$/)
  }

  const banner = page.locator('img[data-club-layer="banner"]')
  await banner.waitFor()
  await expect
    .poll(() => banner.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
    .toBe(true)
  // The card's position follows font metrics; the heading above it is text.
  await page.evaluate(() => document.fonts.ready)

  const card = page.locator('[data-club-layer="members-card"]')
  await card.waitFor()
  const [bannerBox, cardBox] = await Promise.all([banner.boundingBox(), card.boundingBox()])
  expect(bannerBox).not.toBeNull()
  expect(cardBox).not.toBeNull()

  const gap = cardBox!.y - (bannerBox!.y + bannerBox!.height)
  // The pole may not sit on the card (the bug this guards), and may not float
  // away from it either: a few pixels of air read as a gap, four did.
  expect(gap).toBeGreaterThanOrEqual(-1)
  expect(gap).toBeLessThanOrEqual(2.5)
})
