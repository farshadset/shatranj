import { randomUUID } from 'node:crypto'
import { invalidateNewsFeed } from '@/lib/news/aggregator'
import {
  readArticleBody,
  writeArticleBody,
  type StoredArticleBody,
} from '@/lib/news/body-store'
import { scrapeArticle } from '@/lib/news/article-scraper'
import { getNewsStore } from '@/lib/news/store-provider'
import {
  DeepSeekBlockedError,
  DeepSeekBrowserRewriter,
  DeepSeekLoginRequiredError,
} from './browser'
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

async function articleBodyFor(
  article: { key: string; link: string; sourceId: string; publishedAt: string | null },
  step: (message: string) => void,
): Promise<StoredArticleBody> {
  const existing = await readArticleBody(article.key)
  if (existing && existing.blocks.length > 0) return existing

  step('خواندن صفحهٔ خبر...')
  const scraped = await scrapeArticle(article.link, article.sourceId)
  if (scraped.blocks.length === 0) {
    throw new Error('متن کامل خبر از صفحهٔ منبع خوانده نشد.')
  }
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

        const rewritten = await rewriter.rewrite({
          title: article.title,
          titleOriginal: article.titleOriginal,
          summary: article.summary,
          body: bodyText,
        })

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
        await new Promise((resolve) => setTimeout(resolve, 2500))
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
