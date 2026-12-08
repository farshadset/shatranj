import {
  CDPClient,
  ensureDeepSeekTab,
  isDeepSeekEnabled,
  type ChromeTab,
} from './cdp'
import {
  clampSummary,
  clampTitle,
  parseBodyResponse,
  parseNewsResponse,
  type RewriteInput,
  type RewriteResult,
} from './parse'
import { buildBodyChunkPrompt, buildNewsPrompt } from './prompt'
import { chunkBody, isPersianText, normalizePersianText } from './text'

export type { RewriteInput, RewriteResult }

const DEEPSEEK_URL = 'https://chat.deepseek.com/'
const DEEPSEEK_HOST = 'chat.deepseek.com'
const MAX_REWRITES_PER_CHAT = 10

export class DeepSeekBlockedError extends Error {
  readonly code = 'DEEPSEEK_BLOCKED'
}

export class DeepSeekLoginRequiredError extends Error {
  readonly code = 'DEEPSEEK_LOGIN_REQUIRED'
}

interface StartMarker {
  baseline: string
  baselineCount: number
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Pauses carry a random spread on purpose: a fixed 2000 ms cadence is itself a bot
 * signature, while a human's timing is never the same twice.
 */
function jitteredDelay(base: number, spread: number): Promise<void> {
  return delay(base + Math.floor(Math.random() * spread))
}

const BLOCKED_PATTERN =
  /(rate limit|too many requests|try again later|unusual traffic|verify you.?re human|captcha|شما ربات|درخواست‌های بیش از حد|درخواست بیش از حد|بسیار زیاد|بعداً دوباره|بعدا دوباره)/i

/**
 * The rewriter keeps one CDP connection and one chat open for several articles.
 *
 * That is not an optimisation: opening a new chat for every item is exactly the pattern
 * DeepSeek's anti-abuse layer notices, and it is also slower. Ten articles per chat is
 * the working limit; the chat is reset after that, or when a response looks truncated.
 */
export class DeepSeekBrowserRewriter {
  private client: CDPClient | null = null
  private tab: ChromeTab | null = null
  private rewritesInChat = 0
  private readonly port: number
  private readonly onStep?: (step: string) => void

  constructor(options: { port?: number; onStep?: (step: string) => void } = {}) {
    this.port = options.port ?? 9222
    this.onStep = options.onStep
  }

  private step(message: string): void {
    this.onStep?.(message)
  }

  async connect(): Promise<void> {
    if (!isDeepSeekEnabled()) {
      throw new Error('DEEPSEEK_BROWSER is not enabled')
    }
    this.tab = await ensureDeepSeekTab(this.port)
    if (!this.tab.webSocketDebuggerUrl) {
      throw new Error('The DeepSeek tab has no debugger socket')
    }
    this.client = new CDPClient(this.tab.webSocketDebuggerUrl)
    await this.client.connect()
    await this.client.send('Page.enable')
    await this.client.send('Runtime.enable')
    await this.client
      .send('Emulation.setFocusEmulationEnabled', { enabled: true })
      .catch(() => undefined)
    await this.keepAwake()
  }

  disconnect(): void {
    this.client?.close()
    this.client = null
    this.tab = null
  }

  private async reconnect(): Promise<void> {
    this.disconnect()
    await this.connect()
  }

  private requireClient(): CDPClient {
    if (!this.client) throw new Error('DeepSeek is not connected')
    return this.client
  }

  private async isLoggedIn(): Promise<boolean> {
    const state = await this.requireClient().evaluate<{
      href: string
      hasComposer: boolean
      body: string
    }>(`({
      href: location.href,
      hasComposer: Boolean(document.querySelector('textarea')),
      body: (document.body?.innerText ?? '').slice(0, 600)
    })`)
    const onLoginPage = /(sign in|log in|ورود|ثبت نام|sign up)/i.test(state.body)
    return (
      state.hasComposer &&
      state.href.includes(DEEPSEEK_HOST) &&
      !state.href.includes('sign_in') &&
      !onLoginPage
    )
  }

  private async waitForLogin(timeoutMs = 180_000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    this.step('در انتظار ورود به حساب DeepSeek...')
    while (Date.now() < deadline) {
      try {
        if (await this.isLoggedIn()) return
      } catch {
        await this.reconnect().catch(() => undefined)
      }
      await delay(3000)
    }
    throw new DeepSeekLoginRequiredError(
      'در مرورگر دیباگ وارد حساب DeepSeek شوید و دوباره تلاش کنید.',
    )
  }

  private async ensureReady(): Promise<void> {
    if (!this.client) await this.connect()
    try {
      if (await this.isLoggedIn()) return
    } catch {
      await this.reconnect()
    }
    await this.waitForLogin()
  }

  private async hasComposer(): Promise<boolean> {
    return this.requireClient().evaluate<boolean>(
      `Boolean(document.querySelector('textarea'))`,
    )
  }

  private async waitForComposer(timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const state = await this.requireClient().evaluate<{
        href: string
        hasComposer: boolean
      }>(`({ href: location.href, hasComposer: Boolean(document.querySelector('textarea')) })`)
      if (state.href.includes('sign_in')) {
        throw new DeepSeekLoginRequiredError(
          'در مرورگر دیباگ وارد حساب DeepSeek شوید.',
        )
      }
      if (state.hasComposer) return
      await delay(500)
    }
    throw new Error('The DeepSeek composer did not appear')
  }

  private async navigate(url = DEEPSEEK_URL): Promise<void> {
    await this.requireClient().send('Page.navigate', { url })
    await delay(2500)
    await this.waitForComposer()
    this.rewritesInChat = 0
  }

  private async startNewChat(force = false): Promise<void> {
    if (force || this.rewritesInChat >= MAX_REWRITES_PER_CHAT) {
      this.step(
        force
          ? 'شروع چت تازه برای تلاش دوباره...'
          : `شروع چت جدید پس از ${MAX_REWRITES_PER_CHAT} خبر...`,
      )
      await this.navigate()
      return
    }
    const composer = await this.hasComposer().catch(() => false)
    if (!composer) await this.navigate()
  }

  private async keepAwake(): Promise<void> {
    if (!this.client) return
    await this.client
      .send('Emulation.setFocusEmulationEnabled', { enabled: true })
      .catch(() => undefined)
    await this.client
      .evaluate(
        `(() => { window.focus?.(); document.querySelector('textarea')?.focus(); return true })()`,
      )
      .catch(() => undefined)
  }

  private async countResponses(): Promise<number> {
    return this.requireClient().evaluate<number>(
      `document.querySelectorAll('.ds-markdown').length`,
    )
  }

  private async lastResponseText(): Promise<string> {
    return this.requireClient().evaluate<string>(
      `(() => {
        const nodes = [...document.querySelectorAll('.ds-markdown')];
        return nodes.length ? (nodes[nodes.length - 1].innerText || '') : '';
      })()`,
    )
  }

  private async hasStopButton(): Promise<boolean> {
    return this.requireClient().evaluate<boolean>(
      `(() => {
        const buttons = [...document.querySelectorAll('[role="button"], button')];
        return buttons.some((button) =>
          /stop|توقف/i.test(
            (button.getAttribute('aria-label') || '') + ' ' + (button.textContent || ''),
          ),
        ) || Boolean(document.querySelector('.ds-loading'));
      })()`,
    )
  }

  private async waitForStopGone(timeoutMs = 60_000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (!(await this.hasStopButton())) return
      await delay(1000)
    }
  }

  private async pageText(): Promise<string> {
    return this.requireClient().evaluate<string>(
      `(document.body?.innerText ?? '').slice(0, 6000)`,
    )
  }

  private async sendMessage(prompt: string): Promise<StartMarker> {
    await this.waitForStopGone()
    const baselineCount = await this.countResponses()
    const baseline = await this.lastResponseText()

    await this.requireClient().evaluate(
      `(() => {
        const textarea = document.querySelector('textarea');
        if (!textarea) return false;
        textarea.focus();
        return true;
      })()`,
    )
    // One insertText for the whole prompt is instant and machine-perfect; typing it in
    // pieces with uneven pauses looks like a person pasting and correcting.
    for (const piece of prompt.match(/[\s\S]{1,400}/g) ?? [prompt]) {
      await this.requireClient().send('Input.insertText', { text: piece })
      await jitteredDelay(60, 240)
    }

    let hasText = await this.requireClient().evaluate<boolean>(
      `(() => {
        const textarea = document.querySelector('textarea');
        return Boolean(textarea && textarea.value.trim().length > 0);
      })()`,
    )
    if (!hasText) {
      await this.requireClient().evaluate(
        `(() => {
          const textarea = document.querySelector('textarea');
          if (!textarea) return false;
          const setter = Object.getOwnPropertyDescriptor(
            HTMLTextAreaElement.prototype,
            'value',
          )?.set;
          setter?.call(textarea, ${JSON.stringify(prompt)});
          textarea.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`,
      )
      hasText = await this.requireClient().evaluate<boolean>(
        `(() => {
          const textarea = document.querySelector('textarea');
          return Boolean(textarea && textarea.value.trim().length > 0);
        })()`,
      )
    }
    if (!hasText) throw new Error('Could not type the rewrite prompt into DeepSeek')

    const clicked = await this.requireClient().evaluate<boolean>(
      `(() => {
        const textarea = document.querySelector('textarea');
        if (!textarea) return false;
        const root = textarea.closest('form') || textarea.parentElement?.parentElement || document.body;
        const buttons = [...root.querySelectorAll('[role="button"], button')];
        const send = buttons.find((button) =>
          /send|ارسال/i.test(
            (button.getAttribute('aria-label') || '') + ' ' + (button.textContent || ''),
          ) && !button.disabled,
        );
        if (send) { send.click(); return true; }
        return false;
      })()`,
    )
    if (!clicked) {
      await this.requireClient().send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
      })
      await this.requireClient().send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
      })
    }

    await delay(1500)
    const stillTyped = await this.requireClient().evaluate<boolean>(
      `(() => {
        const textarea = document.querySelector('textarea');
        return Boolean(textarea && textarea.value.trim().length > 0);
      })()`,
    )
    if (stillTyped) {
      await this.requireClient().send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
      })
      await this.requireClient().send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
      })
      await delay(1500)
    }

    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      const count = await this.countResponses()
      if (count > baselineCount || (await this.hasStopButton())) {
        return { baseline, baselineCount }
      }
      await delay(500)
    }
    throw new Error('DeepSeek did not start answering')
  }

  private async waitForResponse(
    promptLength: number,
    start: StartMarker,
  ): Promise<string> {
    const timeout = Math.min(
      600_000,
      Math.max(180_000, promptLength * 40),
    )
    const deadline = Date.now() + timeout
    let last = start.baseline
    let stable = 0
    let sawNew = false
    let ticks = 0

    while (Date.now() < deadline) {
      await jitteredDelay(1700, 800)
      ticks += 1
      if (ticks % 5 === 0) await this.keepAwake()

      const page = await this.pageText()
      if (BLOCKED_PATTERN.test(page)) {
        throw new DeepSeekBlockedError(
          'DeepSeek موقتاً درخواست‌ها را محدود کرده است. کمی بعد دوباره تلاش کنید.',
        )
      }

      const count = await this.countResponses()
      const current = await this.lastResponseText()
      if (!current) continue
      if (count > start.baselineCount || current !== start.baseline) sawNew = true
      if (sawNew && current === last) {
        stable += 1
      } else {
        stable = 0
        last = current
      }
      if (sawNew && stable >= 3) return current
    }
    throw new Error('DeepSeek took too long to answer')
  }

  /**
   * Rewrites one article. Long bodies are split; the first chunk carries the title and
   * summary, the rest only the body. Every attempt starts from a fresh chat, because a
   * failed response can leave the chat in a state where the next prompt is ignored.
   */
  async rewrite(input: RewriteInput): Promise<RewriteResult> {
    const chunks = chunkBody(input.body)
    if (chunks.length === 0) throw new Error('The article body is empty')

    let lastError: Error | null = null
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        await this.ensureReady()
        await this.startNewChat(attempt > 1)

        let title = ''
        let summary = ''
        const bodies: string[] = []

        for (let index = 0; index < chunks.length; index += 1) {
          this.step(
            chunks.length > 1
              ? `بازنویسی بخش ${index + 1} از ${chunks.length}`
              : 'در حال بازنویسی متن',
          )
          const prompt =
            index === 0
              ? buildNewsPrompt({ ...input, body: chunks[index] })
              : buildBodyChunkPrompt(chunks[index], index, chunks.length, {
                  title: title || input.title,
                  previousTail: bodies[bodies.length - 1]?.slice(-400),
                })
          const marker = await this.sendMessage(prompt)
          const response = await this.waitForResponse(prompt.length, marker)

          if (index === 0) {
            const parsed = parseNewsResponse(response, input)
            title = parsed.title
            summary = parsed.summary
            bodies.push(parsed.body)
          } else {
            bodies.push(parseBodyResponse(response))
          }
          if (chunks.length > 1) await jitteredDelay(1800, 2400)
        }

        const body = normalizePersianText(bodies.join('\n\n'))
        const finalTitle = clampTitle(title, input.title)
        const finalSummary = clampSummary(summary, body)

        // A floor high enough to catch a model that silently summarized: boilerplate
        // removal rarely cuts more than a quarter, so anything under 70% is treated as a
        // truncated answer and retried rather than stored.
        if (!body || body.length < Math.max(120, input.body.length * 0.7)) {
          throw new Error('The rewritten body is too short')
        }
        if (!isPersianText(`${finalTitle} ${finalSummary} ${body}`)) {
          throw new Error('The rewritten article is not in Persian')
        }

        this.rewritesInChat += 1
        return {
          title: finalTitle,
          summary: finalSummary,
          body,
          chunks: chunks.length,
        }
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error))
        if (error instanceof DeepSeekBlockedError) throw error
        if (error instanceof DeepSeekLoginRequiredError) throw error
        if (attempt < 3) {
          this.step('تلاش دوباره پس از خطا...')
          await delay(3000 * attempt)
          await this.reconnect().catch(() => undefined)
        }
      }
    }
    throw lastError ?? new Error('DeepSeek rewrite failed')
  }
}
