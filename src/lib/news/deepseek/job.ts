import { randomUUID } from 'node:crypto'
import { invalidateNewsFeed } from '@/lib/news/aggregator'
import {
  readArticleBody,
  writeArticleBody,
  type StoredArticleBody,
} from '@/lib/news/body-store'
import { extractArticle, scrapeArticle } from '@/lib/news/article-scraper'
import { getNewsStore } from '@/lib/news/store-provider'
import {
  DeepSeekBlockedError,
  DeepSeekBrowserRewriter,
  DeepSeekLoginRequiredError,
} from './browser'
import { CDPClient } from './cdp'
import { blocksToText, textToBlocks } from './text'

/**
 * The rewrite job is deliberately process-local.
 *
 * It drives a Chrome window on the administrator's laptop; putting it in a queue or a
 * database would make it look resumable when it is not, because the browser session lives
 * in that window. A restart loses the job and the admin starts it again. The rewrites that
 * already completed are in the database, so nothing is lost but the remaining work.
 */

export type RewriteJobState = 'running' | 'done' | 'error'

export interface RewriteJobArticleResult {
  key: string
  title: string
  ok: boolean
  error?: string
}

export interface RewriteJob {
  id: string
  status: RewriteJobState
  total: number
  done: number
  failed: number
  currentKey: string | null
  currentTitle: string | null
  step: string
  results: RewriteJobArticleResult[]
  error: string | null
  startedAt: string
  finishedAt: string | null
}

export class RewriteJobBusyError extends Error {
  readonly code = 'REWRITE_JOB_BUSY'
  constructor(readonly job: RewriteJob) {
    super('A rewrite job is already running')
  }
}

const globalForJobs = globalThis as unknown as {
  __chillichessRewriteJobs?: Map<string, RewriteJob>
}
const jobs = (globalForJobs.__chillichessRewriteJobs ??= new Map<string, RewriteJob>())

const MAX_KEYS = 100
const JOB_RETENTION_MS = 60 * 60 * 1000

function pruneJobs(): void {
  const cutoff = Date.now() - JOB_RETENTION_MS
  for (const [id, job] of jobs) {
    if (job.finishedAt && Date.parse(job.finishedAt) < cutoff) jobs.delete(id)
  }
}

export function getActiveRewriteJob(): RewriteJob | null {
  pruneJobs()
  for (const job of jobs.values()) {
    if (job.status === 'running') return job
  }
  return null
}

export function getRewriteJob(id: string): RewriteJob | null {
  pruneJobs()
  return jobs.get(id) ?? null
}

function finish(job: RewriteJob, status: RewriteJobState, error: string | null): void {
  job.status = status
  job.error = error
  job.currentKey = null
  job.currentTitle = null
  job.step =
    status === 'done'
      ? 'تمام شد'
      : status === 'error'
        ? 'متوقف شد'
        : job.step
  job.finishedAt = new Date().toISOString()
}

const CHROME_DEBUG_PORT = 9222

/**
 * Reads one article through the debug Chrome when the publisher blocks a plain fetch
 * (chess.com and the Guardian answer a server-side request with 403). The tab is created
 * in the background - it never steals focus - exists only for this page and is closed
 * again; the DeepSeek tab is untouched.
 */
async function fetchArticleHtmlInBrowser(pageUrl: string): Promise<string> {
  const version = (await (
    await fetch(`http://127.0.0.1:${CHROME_DEBUG_PORT}/json/version`)
  ).json()) as { webSocketDebuggerUrl?: string }
  if (!version.webSocketDebuggerUrl) throw new Error('Chrome exposes no browser socket')
  const browser = new CDPClient(version.webSocketDebuggerUrl)
  await browser.connect()
  let targetId = ''
  try {
    const created = await browser.send<{ targetId: string }>('Target.createTarget', {
      url: pageUrl,
      background: true,
    })
    targetId = created.targetId
  } finally {
    browser.close()
  }

  let webSocketDebuggerUrl = ''
  for (let attempt = 0; attempt < 20 && !webSocketDebuggerUrl; attempt += 1) {
    const tabs = (await (
      await fetch(`http://127.0.0.1:${CHROME_DEBUG_PORT}/json`)
    ).json()) as Array<{ id: string; webSocketDebuggerUrl?: string }>
    webSocketDebuggerUrl = tabs.find((tab) => tab.id === targetId)?.webSocketDebuggerUrl ?? ''
    if (!webSocketDebuggerUrl) await new Promise((resolve) => setTimeout(resolve, 500))
  }
  if (!webSocketDebuggerUrl) throw new Error('The background tab has no debugger socket')

  const client = new CDPClient(webSocketDebuggerUrl)
  try {
    await client.connect()
    await client.send('Page.enable')
    // `readyState` reaching 'complete' is not the signal to trust: ad-loaded pages can
    // stay 'interactive' for minutes while the article itself is already in the DOM.
    let html = ''
    for (let waited = 0; waited < 20_000; waited += 1_000) {
      html = await client.evaluate<string>('document.documentElement?.outerHTML ?? ""')
      const textLength = await client.evaluate<number>('document.body?.innerText.length ?? 0')
      if (textLength > 400) break
      await new Promise((resolve) => setTimeout(resolve, 1_000))
    }
    if (!html) throw new Error('The page returned no HTML')
    return html
  } finally {
    client.close()
    await fetch(`http://127.0.0.1:${CHROME_DEBUG_PORT}/json/close/${targetId}`).catch(
      () => undefined,
    )
  }
}

async function articleBodyFor(
  article: {
    key: string
    link: string
    sourceId: string
    summary: string
    titleOriginal: string
    publishedAt: string | null
  },
  step: (message: string) => void,
): Promise<StoredArticleBody> {
  const existing = await readArticleBody(article.key)
  // A stub stored by an old run (a consent page, a teaser) must not shadow a real
  // scrape forever: anything under a few paragraphs is treated as absent.
  if (existing && existing.blocks.length > 0 && blocksToText(existing.blocks).trim().length >= 400) {
    console.info(`[rewrite] ${article.key}: cached body (${existing.blocks.length} blocks)`)
    return existing
  }

  step('خواندن صفحهٔ خبر...')
  try {
    const scraped = await scrapeArticle(article.link, article.sourceId)
    if (scraped.blocks.length === 0) {
      throw new Error('متن کامل خبر از صفحهٔ منبع خوانده نشد.')
    }
    console.info(`[rewrite] ${article.key}: scraped ${scraped.blocks.length} blocks`)
    const body = {
      scrapedAt: new Date().toISOString(),
      title: scraped.title,
      heroImage: scraped.heroImage,
      blocks: scraped.blocks,
      byline: scraped.byline,
      publishedAt: scraped.publishedAt ?? article.publishedAt,
    }
    await writeArticleBody(article.key, body)
    return body
  } catch (error) {
    console.info(
      `[rewrite] ${article.key}: plain scrape failed - ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
    // The publisher may still be readable by a real browser, which the debug Chrome on
    // this laptop is. Only what it also refuses is left to the teaser fallback below.
    step('خواندن صفحهٔ خبر از مرورگر...')
    const viaBrowser = await fetchArticleHtmlInBrowser(article.link)
      .then((html) => extractArticle(html, article.link, article.sourceId))
      .catch((browserError: unknown) => {
        console.info(
          `[rewrite] ${article.key}: browser scrape failed - ${
            browserError instanceof Error ? browserError.message : String(browserError)
          }`,
        )
        return null
      })
    if (viaBrowser && viaBrowser.blocks.length > 0) {
      console.info(`[rewrite] ${article.key}: browser scraped ${viaBrowser.blocks.length} blocks`)
      const body = {
        scrapedAt: new Date().toISOString(),
        title: viaBrowser.title,
        heroImage: viaBrowser.heroImage,
        blocks: viaBrowser.blocks,
        byline: viaBrowser.byline,
        publishedAt: viaBrowser.publishedAt ?? article.publishedAt,
      }
      await writeArticleBody(article.key, body)
      return body
    }

    // Chess.com and the Guardian answer a server-side scrape with 403, and that must not
    // leave the article unrewritable: the feed's own teaser is original-language text,
    // and a short Persian article is worth more to the reader than an English page they
    // cannot open. The full body is still kept if it ever arrives. Without a teaser
    // there is nothing original to send, so the failure stands.
    if (article.summary.trim().length >= 40) {
      console.info(`[rewrite] ${article.key}: falling back to the feed teaser`)
      step('صفحهٔ منبع در دسترس نبود؛ بازنویسی از خلاصهٔ خبر...')
      return {
        scrapedAt: new Date().toISOString(),
        title: article.titleOriginal,
        heroImage: null,
        blocks: [{ type: 'paragraph', text: article.summary }],
        byline: null,
        publishedAt: article.publishedAt,
      }
    }
    throw error
  }
}

async function runJob(job: RewriteJob, keys: string[]): Promise<void> {
  const store = getNewsStore()
  const rewriter = new DeepSeekBrowserRewriter({
    onStep: (step) => {
      job.step = step
    },
  })

  try {
    job.step = 'اتصال به مرورگر دیباگ...'
    await rewriter.connect()

    for (const key of keys) {
      const article = await store.getArticle(key)
      if (!article) {
        job.failed += 1
        job.done += 1
        job.results.push({ key, title: key, ok: false, error: 'خبر در مخزن پیدا نشد.' })
        continue
      }

      job.currentKey = key
      job.currentTitle = article.title
      try {
        job.step = 'آماده‌سازی متن...'
        const body = await articleBodyFor(article, (step) => {
          job.step = step
        })
        const sourceBlocks =
          body.blocksFa && body.blocksFa.length > 0 ? body.blocksFa : body.blocks
        const bodyText = blocksToText(sourceBlocks)
        if (bodyText.trim().length < 40) {
          throw new Error('متن کامل خبر کوتاه‌تر از آن است که بازنویسی شود.')
        }

        let rewritten
        try {
          rewritten = await rewriter.rewrite({
            title: article.title,
            // The scraped page title is the real original headline; the feed's copy is
            // only a fallback when the page could not be read.
            titleOriginal: body.title || article.titleOriginal,
            summary: article.summary,
            body: bodyText,
          })
        } catch (error) {
          // A page with no prose - a video post, a shop page - can only be rewritten to
          // a fraction of its boilerplate, so the completeness floor rejects it on every
          // run and the article never gets a rewrite. The feed teaser is the actual news
          // text in that case: one more attempt from it, and only then the failure stands.
          const message = error instanceof Error ? error.message : String(error)
          const teaser = article.summary.trim()
          if (
            message !== 'The rewritten body is too short' ||
            teaser.length < 40 ||
            bodyText.trim() === teaser
          ) {
            throw error
          }
          console.info(`[rewrite] ${key}: the page had no usable prose; trying the feed teaser`)
          rewritten = await rewriter.rewrite({
            title: article.title,
            titleOriginal: article.titleOriginal,
            summary: article.summary,
            body: teaser,
          })
        }
        console.info(
          `[rewrite] ${key}: ${bodyText.length} -> ${rewritten.body.length} chars ` +
            `(${rewritten.chunks} chunks, ${Math.round((rewritten.body.length / bodyText.length) * 100)}%)`,
        )

        await store.saveRewrite({
          key,
          title: rewritten.title,
          summary: rewritten.summary,
          blocks: textToBlocks(rewritten.body, body.blocks),
          heroImage: body.heroImage ?? article.imageUrl,
          byline: body.byline,
          publishedAt: body.publishedAt ?? article.publishedAt,
          source: 'deepseek-browser',
        })
        invalidateNewsFeed()

        job.done += 1
        job.results.push({ key, title: rewritten.title, ok: true })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        job.failed += 1
        job.done += 1
        job.results.push({ key, title: article.title, ok: false, error: message })

        // A challenge or a logged-out browser will not fix itself on the next article.
        // Everything else (a scrape that failed, one bad response) is that article's
        // problem and the rest of the batch should still run.
        if (
          error instanceof DeepSeekBlockedError ||
          error instanceof DeepSeekLoginRequiredError
        ) {
          finish(job, 'error', message)
          return
        }
      }

      job.currentKey = null
      job.currentTitle = null
      if (job.done < job.total) {
        job.step = 'فاصلهٔ کوتاه پیش از خبر بعدی...'
        // Uneven, human-length pauses: a constant interval is a bot signature, and the
        // anti-bot challenge is what a too-regular cadence earns.
        await new Promise((resolve) =>
          setTimeout(resolve, 4_000 + Math.floor(Math.random() * 8_000)),
        )
      }
    }

    finish(job, 'done', null)
  } catch (error) {
    finish(job, 'error', error instanceof Error ? error.message : String(error))
  } finally {
    rewriter.disconnect()
  }
}

export function startRewriteJob(rawKeys: string[]): RewriteJob {
  pruneJobs()
  const active = getActiveRewriteJob()
  if (active) throw new RewriteJobBusyError(active)

  const keys = [...new Set(rawKeys.map((key) => key.trim()).filter(Boolean))].slice(
    0,
    MAX_KEYS,
  )
  if (keys.length === 0) throw new Error('هیچ خبری برای بازنویسی انتخاب نشده است.')

  const job: RewriteJob = {
    id: randomUUID(),
    status: 'running',
    total: keys.length,
    done: 0,
    failed: 0,
    currentKey: null,
    currentTitle: null,
    step: 'در صف...',
    results: [],
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  }
  jobs.set(job.id, job)
  void runJob(job, keys)
  return job
}

export async function undoNewsRewrite(key: string): Promise<boolean> {
  const restored = await getNewsStore().undoRewrite(key)
  if (restored) invalidateNewsFeed()
  return restored
}
