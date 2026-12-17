import { expect, test } from '@playwright/test'

/**
 * The phone zoom the viewport tag cannot stop.
 *
 * iOS Safari keeps pinch-to-zoom available for accessibility whatever the tag
 * says, so the page cancels the gesture itself. This holds both halves of that:
 * the tag Next renders — once, with the scale locked — and the listeners that
 * cancel a pinch after the page has hydrated.
 */
test.describe('phone zoom lock', () => {
  test('the page serves one locked viewport tag', async ({ page }) => {
    await page.goto('/')

    const tags = page.locator('meta[name="viewport"]')
    await expect(tags).toHaveCount(1)
    const content = await tags.getAttribute('content')
    expect(content).toContain('maximum-scale=1')
    expect(content).toContain('user-scalable=no')
  })

  test('a pinch is cancelled once the page is interactive', async ({ page }) => {
    await page.goto('/')

    await expect
      .poll(() =>
        page.evaluate(() => getComputedStyle(document.documentElement).touchAction)
      )
      .toBe('pan-x pan-y')

    // `dispatchEvent` answers false when a listener cancelled the event, which
    // is the same answer the browser gets from the page's own handler. The
    // poll waits out hydration; before it, both events are still allowed.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const gestureAllowed = document.dispatchEvent(
            new Event('gesturestart', { cancelable: true })
          )
          const pinchAllowed = document.dispatchEvent(
            new TouchEvent('touchmove', {
              cancelable: true,
              touches: [
                new Touch({ identifier: 1, target: document.body, clientX: 10, clientY: 10 }),
                new Touch({ identifier: 2, target: document.body, clientX: 20, clientY: 20 }),
              ],
            })
          )
          return gestureAllowed && pinchAllowed
        })
      )
      .toBe(false)
  })
})
