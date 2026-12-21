import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

/**
 * The Chrome side of the DeepSeek rewriter.
 *
 * This runs on the administrator's laptop, not on Arvan: the server has no Chrome, and
 * the rewrite is deliberately a manual, visible process. The browser is started with a
 * dedicated profile so the administrator logs in once and the session survives restarts,
 * and with remote debugging on loopback only.
 */

const DEFAULT_PORT = 9222
const DEEPSEEK_URL = 'https://chat.deepseek.com/'
const DEEPSEEK_HOST = 'chat.deepseek.com'
const PROFILE_DIR = path.join(homedir(), '.chillichess-deepseek-chrome')

export function isDeepSeekEnabled(): boolean {
  return process.env.DEEPSEEK_BROWSER === '1'
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchJson<T>(url: string, timeoutMs = 3000): Promise<T> {
  const response = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`Chrome debug endpoint returned ${response.status}`)
  return (await response.json()) as T
}

export interface ChromeTab {
  id: string
  type?: string
  title?: string
  url: string
  webSocketDebuggerUrl?: string
}

export async function listChromeTabs(port = DEFAULT_PORT): Promise<ChromeTab[]> {
  return fetchJson<ChromeTab[]>(`http://127.0.0.1:${port}/json`)
}

export async function isChromeRunning(port = DEFAULT_PORT): Promise<boolean> {
  try {
    await fetchJson<{ webSocketDebuggerUrl?: string }>(
      `http://127.0.0.1:${port}/json/version`,
    )
    return true
  } catch {
    return false
  }
}

type Pending = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

/**
 * A very small CDP client. The rewriter needs `Runtime.evaluate` and `Page.navigate`,
 * not a full protocol implementation, and Node 22 ships a global WebSocket so there is
 * no dependency to add.
 */
export class CDPClient {
  private socket: WebSocket | null = null
  private nextId = 1
  private readonly pending = new Map<number, Pending>()

  constructor(private readonly wsUrl: string) {}

  async connect(timeoutMs = 10_000): Promise<void> {
    if (typeof WebSocket === 'undefined') {
      throw new Error('This Node.js runtime has no WebSocket global')
    }
    const socket = new WebSocket(this.wsUrl)
    this.socket = socket
    socket.onmessage = (event) => this.handleMessage(event.data)

    await new Promise<void>((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        socket.close()
        reject(new Error('CDP connection timed out'))
      }, timeoutMs)

      socket.onopen = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }
      socket.onerror = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(new Error('CDP connection failed'))
      }
      socket.onclose = () => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(new Error('CDP connection closed before it opened'))
        }
        this.failPending('CDP connection closed')
        if (this.socket === socket) this.socket = null
      }
    })
  }

  private handleMessage(raw: unknown): void {
    let message: { id?: number; result?: unknown; error?: { message?: string } }
    try {
      message = JSON.parse(String(raw))
    } catch {
      return
    }
    if (typeof message.id !== 'number') return
    const pending = this.pending.get(message.id)
    if (!pending) return
    this.pending.delete(message.id)
    clearTimeout(pending.timer)
    if (message.error) {
      pending.reject(new Error(message.error.message ?? 'CDP command failed'))
    } else {
      pending.resolve(message.result)
    }
  }

  private failPending(reason: string): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id)
      clearTimeout(pending.timer)
      pending.reject(new Error(reason))
    }
  }

  send<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 30_000,
  ): Promise<T> {
    const socket = this.socket
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP is not connected'))
    }
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP ${method} timed out`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      })
      socket.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate<T = unknown>(expression: string, timeoutMs = 30_000): Promise<T> {
    const result = await this.send<{
      result?: { value?: T }
      exceptionDetails?: { text?: string; exception?: { description?: string } }
    }>(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
      },
      timeoutMs,
    )
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text ??
          'The page script threw',
      )
    }
    return result.result?.value as T
  }

  close(): void {
    this.failPending('CDP client closed')
    try {
      this.socket?.close()
    } catch {
      // already closed
    }
    this.socket = null
  }
}

async function openNewTab(url: string, port = DEFAULT_PORT): Promise<void> {
  const version = await fetchJson<{ webSocketDebuggerUrl?: string }>(
    `http://127.0.0.1:${port}/json/version`,
  )
  if (!version.webSocketDebuggerUrl) throw new Error('Chrome did not expose a browser socket')
  const browser = new CDPClient(version.webSocketDebuggerUrl)
  await browser.connect()
  try {
    await browser.send('Target.createTarget', { url })
  } finally {
    browser.close()
  }
}

/** Finds the DeepSeek tab, opening one if Chrome is already running without it. */
export async function ensureDeepSeekTab(port = DEFAULT_PORT): Promise<ChromeTab> {
  const existing = (await listChromeTabs(port)).find(
    (tab) => tab.type === 'page' && tab.url.includes(DEEPSEEK_HOST),
  )
  if (existing?.webSocketDebuggerUrl) return existing

  await openNewTab(DEEPSEEK_URL, port)
  for (let attempt = 0; attempt < 24; attempt += 1) {
    await delay(500)
    const tab = (await listChromeTabs(port)).find(
      (candidate) => candidate.type === 'page' && candidate.url.includes(DEEPSEEK_HOST),
    )
    if (tab?.webSocketDebuggerUrl) return tab
  }
  throw new Error('The DeepSeek tab did not open')
}

function findChromeExecutable(): string {
  const configured = process.env.DEEPSEEK_CHROME_PATH?.trim()
  if (configured) return configured

  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? 'google-chrome'
}

export interface LaunchResult {
  alreadyRunning: boolean
  launched: boolean
  port: number
  path: string
}

/**
 * Starts Chrome with the dedicated profile, or reuses a debug Chrome that is already up.
 *
 * `detached` + `unref` matter: the Next.js dev server must not own the browser process,
 * otherwise closing the terminal kills the browser and the DeepSeek session with it.
 */
export async function launchDeepSeekChrome(port = DEFAULT_PORT): Promise<LaunchResult> {
  if (await isChromeRunning(port)) {
    await ensureDeepSeekTab(port)
    return { alreadyRunning: true, launched: false, port, path: '' }
  }

  const executable = findChromeExecutable()
  const child = spawn(
    /*turbopackIgnore: true*/ executable,
    [
      `--remote-debugging-port=${port}`,
      '--remote-allow-origins=*',
      `--user-data-dir=${PROFILE_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      DEEPSEEK_URL,
    ],
    { detached: true, stdio: 'ignore' },
  )
  const spawnState: { error: Error | null } = { error: null }
  child.once('error', (error) => {
    spawnState.error = error
  })
  child.unref()

  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (spawnState.error) {
      throw new Error(
        `Could not start Chrome at ${executable}: ${spawnState.error.message}. Set DEEPSEEK_CHROME_PATH.`,
      )
    }
    if (await isChromeRunning(port)) {
      await ensureDeepSeekTab(port)
      return { alreadyRunning: false, launched: true, port, path: executable }
    }
    await delay(500)
  }

  throw new Error(
    `Chrome did not open the debug port ${port}. Set DEEPSEEK_CHROME_PATH if Chrome is installed somewhere else.`,
  )
}

export interface DeepSeekStatus {
  enabled: boolean
  running: boolean
  loggedIn: boolean
  error: string | null
}

export async function getDeepSeekStatus(port = DEFAULT_PORT): Promise<DeepSeekStatus> {
  if (!isDeepSeekEnabled()) {
    return { enabled: false, running: false, loggedIn: false, error: null }
  }
  if (!(await isChromeRunning(port))) {
    return { enabled: true, running: false, loggedIn: false, error: null }
  }

  try {
    const tab = (await listChromeTabs(port)).find(
      (candidate) => candidate.type === 'page' && candidate.url.includes(DEEPSEEK_HOST),
    )
    if (!tab?.webSocketDebuggerUrl) {
      return {
        enabled: true,
        running: true,
        loggedIn: false,
        error: 'تب DeepSeek باز نیست. دکمهٔ راه‌اندازی را بزنید.',
      }
    }

    const client = new CDPClient(tab.webSocketDebuggerUrl)
    await client.connect()
    try {
      const state = await client.evaluate<{
        href: string
        hasComposer: boolean
        body: string
      }>(`({
        href: location.href,
        hasComposer: Boolean(document.querySelector('textarea')),
        body: (document.body?.innerText ?? '').slice(0, 600)
      })`)
      const onLoginPage = /(sign in|log in|ورود|ثبت نام|sign up)/i.test(state.body)
      const loggedIn =
        state.hasComposer &&
        state.href.includes(DEEPSEEK_HOST) &&
        !state.href.includes('sign_in') &&
        !onLoginPage
      return {
        enabled: true,
        running: true,
        loggedIn,
        error: loggedIn ? null : 'در مرورگر دیباگ وارد حساب DeepSeek شوید.',
      }
    } finally {
      client.close()
    }
  } catch (error) {
    return {
      enabled: true,
      running: true,
      loggedIn: false,
      error: error instanceof Error ? error.message : 'DeepSeek status failed',
    }
  }
}

export { DEFAULT_PORT as DEEPSEEK_DEBUG_PORT }
