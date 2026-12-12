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
 * Voice control, end to end.
 *
 * A test browser cannot hear and a real microphone would be a real microphone being
 * switched on in CI, so the recogniser is replaced by a stub that reports whatever
 * phrase the test says it heard. Everything either side of that line is real: the
 * setting is read, the panel offers it, the room turns a parsed command into a move
 * on the actual board, and the server records it like any other move.
 */


/**
 * Replaces the recogniser with one the test can make hear a chosen phrase.
 *
 * All of it in one init script on purpose: a second `evaluate` after the page has
 * navigated would be wiped by the navigation, and the stub has to exist before the
 * app's first render because that is when the settings panel asks the browser whether
 * it can listen at all.
 */
const stubSpeechRecognition = (page: Page) =>
  page.addInitScript(() => {
    class StubRecognition {
      lang = ''
      continuous = false
      interimResults = false
      maxAlternatives = 1
      onstart: (() => void) | null = null
      onend: (() => void) | null = null
      onresult: ((event: unknown) => void) | null = null
      onerror: ((event: unknown) => void) | null = null

      constructor() {
        // Published so the test can make this exact instance hear something.
        ;(window as unknown as { __recognition?: StubRecognition }).__recognition = this
      }

      start() {
        this.onstart?.()
      }
      stop() {
        this.onend?.()
      }
      abort() {
        // As the browser does it: ending a session fires both, so a stub that
        // swallowed `onend` hid the microphone restarting itself.
        this.onerror?.({ error: 'aborted' })
        this.onend?.()
      }
    }

    const scope = window as unknown as {
      SpeechRecognition?: unknown
      webkitSpeechRecognition?: unknown
      __spoken?: (phrase: string) => void
    }
    scope.SpeechRecognition = StubRecognition
    scope.webkitSpeechRecognition = StubRecognition
    scope.__spoken = (phrase: string) => {
      const recognition = (window as unknown as { __recognition?: StubRecognition })
        .__recognition
      recognition?.onresult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: { length: 1, isFinal: true, 0: { transcript: phrase, confidence: 0.9 } },
        },
      })
    }
  })

/** Hands a phrase to the live stub, exactly as the browser would on a final result. */
const speak = (page: Page, phrase: string) =>
  page.evaluate((text) => {
    ;(window as unknown as { __spoken?: (p: string) => void }).__spoken?.(text)
  }, phrase)

async function startBotGame(page: Page) {
  await page.goto('/bot')
  await page.getByTestId('bot-level-300').click()
  await expect(page).toHaveURL(/\/online\?room=/, { timeout: 60_000 })
  trackRoom(page)
  await expect(page.getByTestId('chess-square-e2')).toBeVisible({ timeout: 60_000 })
}

async function enableVoice(page: Page) {
  await page.getByTestId('game-settings-btn').click()
  const checkbox = page.getByTestId('voice-checkbox')
  await expect(checkbox).toBeEnabled()
  await checkbox.check()
  await expect(checkbox).toBeChecked()
  await page.keyboard.press('Escape')
}

test.describe('voice control', () => {
  test('the microphone only exists once the setting is on', async ({ page }) => {
    await stubSpeechRecognition(page)
    await startBotGame(page)

    await expect(page.getByTestId('voice-toggle-btn')).toHaveCount(0)

    await page.getByTestId('game-settings-btn').click()
    const checkbox = page.getByTestId('voice-checkbox')
    await expect(checkbox).not.toBeChecked()
    // The panel says what the feature is for, because a checkbox with no example on
    // it is a checkbox nobody can guess the phrasing for.
    await expect(page.getByTestId('voice-toggle-note')).toContainText('سرباز به خونه c4')
    await checkbox.check()
    await page.keyboard.press('Escape')

    await expect(page.getByTestId('voice-toggle-btn')).toBeVisible()
  })

  test('the microphone can be switched off again, and stays off', async ({ page }) => {
    await stubSpeechRecognition(page)
    await startBotGame(page)
    await enableVoice(page)

    const toggle = page.getByTestId('voice-toggle-btn')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('voice-status')).toContainText('در حال شنیدن')

    // The second press has to end the session, not restart it: ending a session
    // fires `onend` just as a browser's own timeout does, and the handler that
    // resumes after a timeout used to resume after this as well — so the
    // microphone came straight back on and the control could not be turned off.
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('voice-status')).toHaveCount(0)

    // Still off a moment later, which is where the restart used to land.
    await page.waitForTimeout(500)
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  })

  test('a spoken move is played on the board', async ({ page }) => {
    await stubSpeechRecognition(page)
    await startBotGame(page)
    await enableVoice(page)

    await page.getByTestId('voice-toggle-btn').click()
    await expect(page.getByTestId('voice-status')).toContainText('در حال شنیدن')

    await speak(page, 'پیاده به e4')

    // Played as a real move: it goes through the same write as a click, so it shows
    // in the move list and the board rather than being drawn optimistically.
    await expect(page.getByTestId('move-list')).toContainText('e4', { timeout: 30_000 })
    await expect(page.getByTestId('voice-status')).toContainText('پیاده به e4')
  })

  test('the language the microphone listens in follows the setting', async ({ page }) => {
    await stubSpeechRecognition(page)
    await startBotGame(page)
    await page.getByTestId('game-settings-btn').click()
    await page.getByTestId('voice-checkbox').check()

    // Only offered once voice is on: a language for a microphone nobody is listening
    // through is a question about a feature that is not in use.
    const language = page.getByTestId('voice-language-checkbox')
    await expect(language).toBeVisible()
    await expect(language).not.toBeChecked()
    await expect(page.getByTestId('voice-toggle-note')).toContainText('سرباز به خونه c4')
    await language.check()
    // The example shown to somebody deciding how to speak changes with it.
    await expect(page.getByTestId('voice-toggle-note')).toContainText('king to b4')
    await page.keyboard.press('Escape')

    await page.getByTestId('voice-toggle-btn').click()
    const lang = await page.evaluate(
      () => (window as unknown as { __recognition?: { lang: string } }).__recognition?.lang,
    )
    expect(lang).toBe('en-US')

    // And an English command works with the language switched.
    await speak(page, 'knight to f3')
    await expect(page.getByTestId('move-list')).toContainText('Nf3', { timeout: 30_000 })
  })

  test('a piece heard with no square is answered, not ignored', async ({ page }) => {
    await stubSpeechRecognition(page)
    await startBotGame(page)
    await enableVoice(page)
    await page.getByTestId('voice-toggle-btn').click()

    await speak(page, 'پیاده به یه جا')
    await expect(page.getByTestId('voice-status')).toContainText('خانه را نه', {
      timeout: 30_000,
    })

    // And saying it again properly clears the complaint.
    await speak(page, 'پیاده به e4')
    await expect(page.getByTestId('move-list')).toContainText('e4', { timeout: 30_000 })
    await expect(page.getByTestId('voice-status')).toContainText('پیاده به e4')
  })

  test('a phrase that is not a move is ignored without an error', async ({ page }) => {
    await stubSpeechRecognition(page)
    await startBotGame(page)
    await enableVoice(page)
    await page.getByTestId('voice-toggle-btn').click()

    await speak(page, 'ببخشید، یک لحظه')
    await speak(page, 'نوبت منه')

    // Nothing was played, and nothing was said about it either: this is the common
    // case while a microphone is open, not an error worth showing.
    await page.waitForTimeout(1500)
    await expect(page.getByTestId('move-list')).toContainText('هنوز حرکتی انجام نشده')
  })

  test('a move the position does not allow is refused and says so', async ({ page }) => {
    await stubSpeechRecognition(page)
    await startBotGame(page)
    await enableVoice(page)
    await page.getByTestId('voice-toggle-btn').click()

    // The king on e1 cannot reach b4 in a single move, and no other piece of the
    // player's is called a king.
    await speak(page, 'شاه به b4')

    await expect(page.getByTestId('room-error')).toContainText('حرکت گفته‌شده', {
      timeout: 30_000,
    })
    await expect(page.getByTestId('move-list')).toContainText('هنوز حرکتی انجام نشده')
  })

  test('an ambiguous command letters the pieces and the letter is played', async ({ page }) => {
    await stubSpeechRecognition(page)
    await startBotGame(page)

    // Two knights that can reach the same square, built as pre-moves so the
    // opponent's held reply keeps the position still while they are arranged.
    await page.getByTestId('game-settings-btn').click()
    await page.getByTestId('premove-checkbox').check()
    await page.getByTestId('voice-checkbox').check()
    await page.keyboard.press('Escape')

    await page.route('**/api/chess/rooms/*/bot-move', async () => {
      await new Promise(() => {})
    })
    const clickMove = async (from: string, to: string) => {
      await page.getByTestId(`chess-square-${from}`).click()
      await page.getByTestId(`chess-square-${to}`).click()
    }
    await clickMove('g1', 'f3')
    await clickMove('b1', 'a3')
    await clickMove('a3', 'c4')

    await page.getByTestId('voice-toggle-btn').click()
    await speak(page, 'اسب e5')

    // The command fits two knights, so neither is played: both are lettered and
    // the status asks which one, instead of the old silent first-candidate guess.
    await expect(page.getByTestId('voice-candidate-badge')).toHaveCount(2, {
      timeout: 30_000,
    })
    await expect(page.getByTestId('voice-status')).toContainText('چند مهره')

    await speak(page, 'a')
    await expect(page.getByTestId('premove-queue-bar')).toContainText('۳ حرکت', {
      timeout: 30_000,
    })
    await expect(page.getByTestId('voice-candidate-badge')).toHaveCount(0)
  })

  test('the name is enough; the origin is found on the board', async ({ page }) => {
    await stubSpeechRecognition(page)
    await startBotGame(page)
    await enableVoice(page)

    // With the opponent's turn held open, the move joins the pre-move queue instead —
    // which is what a spoken pre-move should do. Pre-moves have to be switched on for
    // that, so both settings are what a player wanting to talk through the opponent's
    // reply would have turned on.
    await page.getByTestId('game-settings-btn').click()
    await page.getByTestId('premove-checkbox').check()
    await page.keyboard.press('Escape')

    await page.route('**/api/chess/rooms/*/bot-move', async () => {
      await new Promise(() => {})
    })
    await page.getByTestId('chess-square-e2').click()
    await page.getByTestId('chess-square-e4').click()
    await expect(page.getByTestId('move-list')).toContainText('e4')

    await page.getByTestId('voice-toggle-btn').click()
    await speak(page, 'اسب بره فی 3')

    await expect(page.getByTestId('premove-queue-bar')).toContainText('۱ حرکت', {
      timeout: 30_000,
    })
  })
})