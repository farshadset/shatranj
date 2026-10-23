import { chromium } from 'playwright'

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1450, height: 1000 } })
await page.goto('http://localhost:3001/?tab=game', { waitUntil: 'networkidle' })
await page.waitForTimeout(1800)
const probe = async (tid: string) => {
  return await page.evaluate((t) => {
    const el = document.querySelector(`[data-testid="${t}"]`)
    if (!el) return null
    const cs = getComputedStyle(el)
    const anim = el.getAnimations().map((a) => `${a.animationName ?? ''}/${(a.currentTime ?? 0)}ms`)
    return { rect: el.getBoundingClientRect().height, display: cs.display, anims: anim }
  }, tid)
}
const btn = page.locator('[data-testid="online-custom-toggle"]')
await btn.click()
await page.waitForTimeout(60)
console.log('desktop fold-open sample:', JSON.stringify(await probe('fold-desktop') ?? 'n/a'))
const anims = await page.evaluate(() => Array.from(document.querySelectorAll('.fold-open, .fold-close')).map((el) => ({
  cls: el.className,
  anims: el.getAnimations().map((a) => String(a.animationName)),
  h: el.getBoundingClientRect().height,
})))
console.log('desktop .fold-* during open:', JSON.stringify(anims))
await page.waitForTimeout(1200)
// close
await page.locator('[data-testid="online-custom-toggle"]').click()
await page.waitForTimeout(60)
const closed = await page.evaluate(() => Array.from(document.querySelectorAll('.fold-open, .fold-close')).map((el) => ({
  cls: el.className,
  anims: el.getAnimations().map((a) => String(a.animationName)),
})))
console.log('desktop .fold-* during close:', JSON.stringify(closed))
await browser.close()
