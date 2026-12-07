import { test, expect, type Page } from '@playwright/test'
import {
  cleanupGoogleAccounts,
  signInAsGoogleLinkedAccount,
} from './helpers/google-account'
import { cleanupRooms, trackRoom } from './room-cleanup'
import { requireDataApi } from './data-api-guard'


// Bot games run server-side live analysis, which now needs an account verified
// through Google; the helper signs the browser in as one without Google's screen.
test.beforeEach(async ({ page }) => {
  await signInAsGoogleLinkedAccount(page, 'eng')
})

test.afterAll(cleanupGoogleAccounts)

test.beforeAll(requireDataApi)
test.afterEach(cleanupRooms)
test.afterAll(cleanupRooms)


/**
 * Reading the opponent's moves out loud.
 *
 * Speech synthesis is stubbed the way the microphone is: a real page that starts
 * talking in a test run is unpleasant and pointless, and what is worth checking is
 * that the right sentence is asked for, once, at the right moment.
 */


const stubSpeechSynthesis = (page: Page) =>
  page.addInitScript(() => {
    const spoken: string[] = []
    const scope = window as unknown as { __spoken?: string[] }
    scope.__spoken = spoken
    class Utterance {
      text = ''
      lang = ''
      rate = 1
      pitch = 1
      volume = 1
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(text: string) {
        this.text = text
      }
    }
    // `window.speechSynthesis` is a read-only accessor on a real browser, so a plain
    // assignment is silently discarded and the page goes on to use the real one — which
    // has no voices in a headless test and therefore says nothing. Defined rather than
    // assigned so the stub is actually the thing the page finds.
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: Utterance,
      configurable: true,
      writable: true,
    })
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak(utterance: { text: string; lang: string }) {
          spoken.push(utterance.text)
          ;(window as unknown as { __lastLang?: string }).__lastLang = utterance.lang
          ;(window as unknown as { __lastSaid?: string }).__lastSaid = utterance.text
        },
        cancel() {},
      },
    })
  })

const spoken = (page: Page) =>
  page.evaluate(() => (window as unknown as { __spoken?: string[] }).__spoken ?? [])

async function startBotGame(page: Page) {
  await page.goto('/bot')
  await page.getByTestId('bot-level-300').click()
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 })
  trackRoom(page)
  await expect(page.getByTestId('chess-square-e2')).toBeVisible({ timeout: 60_000 })
}

async function enableAnnounce(page: Page) {
  await page.getByTestId('game-settings-btn').click()
  const checkbox = page.getByTestId('announce-checkbox')
  await expect(checkbox).toBeEnabled()
  await checkbox.check()
  await expect(checkbox).toBeChecked()
  await page.keyboard.press('Escape')
}

test.describe('reading the opponent moves', () => {
  test('the setting is offered without voice control being on', async ({ page }) => {
    await stubSpeechSynthesis(page)
    await startBotGame(page)
    await page.getByTestId('game-settings-btn').click()

    // This is the point of it: it needs no microphone, because it is the browser
    // speaking rather than listening. Somebody who is driving has no use for the one
    // setting and every use for this one.
    const checkbox = page.getByTestId('announce-checkbox')
    await expect(checkbox).toBeVisible()
    await expect(checkbox).not.toBeChecked()
    await expect(page.getByTestId('announce-toggle-label')).toContainText('بلند خوانده می‌شود')
    await expect(page.getByTestId('voice-checkbox')).not.toBeChecked()
  })

  test('the opponent is announced and the player is not', async ({ page }) => {
    await stubSpeechSynthesis(page)
    await startBotGame(page)
    await enableAnnounce(page)

    await page.getByTestId('chess-square-e2').click()
    await page.getByTestId('chess-square-e4').click()
    await expect(page.getByTestId('move-list')).toContainText('e4')
    // The bot answers, and that is what gets read.
    await expect.poll(async () => (await spoken(page)).length, { timeout: 30_000 }).toBeGreaterThan(0)
    const said = await spoken(page)
    console.log('SAID:', JSON.stringify(said))
    expect(said[0]).toContain('به')
    // Never the player's own move. Being told what you just did back at you is the
    // single thing that would make this setting intolerable.
    expect(said.join(' ')).not.toContain('e4')

    const lang = await page.evaluate(() => (window as unknown as { __lastLang?: string }).__lastLang)
    expect(lang).toBe('fa-IR')
  })

  test('a repeated poll says nothing twice', async ({ page }) => {
    await stubSpeechSynthesis(page)
    await startBotGame(page)
    await enableAnnounce(page)

    await page.getByTestId('chess-square-e2').click()
    await page.getByTestId('chess-square-e4').click()
    await expect.poll(async () => (await spoken(page)).length, { timeout: 30_000 }).toBeGreaterThan(0)
    const afterFirst = (await spoken(page)).length

    // The room polls about once a second. Without the count of moves already read,
    // every one of those polls would say the sentence again.
    await page.waitForTimeout(4000)
    expect((await spoken(page)).length).toBe(afterFirst)
  })

  test('the moves can be read in English without the input language changing', async ({
    page,
  }) => {
    await stubSpeechSynthesis(page)
    await startBotGame(page)
    await enableAnnounce(page)
    await page.getByTestId('game-settings-btn').click()

    // The microphone's language is its own setting, and it is off here — this test
    // never touches it, and reading the moves does not need it to be on.
    await expect(page.getByTestId('voice-checkbox')).not.toBeChecked()
    await page.getByTestId('announce-language-checkbox').check()
    await page.keyboard.press('Escape')

    await page.getByTestId('chess-square-e2').click()
    await page.getByTestId('chess-square-e4').click()
    await expect
      .poll(async () => (await spoken(page)).length, { timeout: 30_000 })
      .toBeGreaterThan(0)

    const said = await page.evaluate(
      () => (window as unknown as { __lastSaid?: string }).__lastSaid ?? '',
    )
    const lang = await page.evaluate(
      () => (window as unknown as { __lastLang?: string }).__lastLang,
    )
    // English words and an English tag, because the sentence is not read with a
    // Persian accent just because the site is in Persian.
    expect(said).toContain(' to ')
    expect(said).not.toContain('به')
    expect(lang?.startsWith('en')).toBe(true)
  })

  test('resigning is announced, though it ends on the player own move', async ({ page }) => {
    await stubSpeechSynthesis(page)
    await startBotGame(page)
    await enableAnnounce(page)

    await page.getByTestId('chess-square-e2').click()
    await page.getByTestId('chess-square-e4').click()
    await expect.poll(async () => (await spoken(page)).length, { timeout: 30_000 }).toBeGreaterThan(0)

    await page.getByTestId('chat-resign-btn').click()
    // The resign key asks for confirmation before it walks away.
    await page.getByTestId('resign-confirm').click()
    await expect(page).toHaveURL(/online\?room=/)
    // A resignation ends the game without a move of the opponent's, so nothing the
    // move announcements can do would ever say it. This is the case they cannot cover.
    await expect
      .poll(async () => (await spoken(page)).at(-1) ?? '', { timeout: 30_000 })
      .toContain('انصراف')
  })

  test('nothing is read until the setting is on', async ({ page }) => {
    await stubSpeechSynthesis(page)
    await startBotGame(page)

    await page.getByTestId('chess-square-e2').click()
    await page.getByTestId('chess-square-e4').click()
    await expect(page.getByTestId('move-list')).toContainText('e4')
    await page.waitForTimeout(4000)
    expect(await spoken(page)).toEqual([])
  })
})
