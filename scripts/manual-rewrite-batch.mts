/**
 * Collects the next unrewritten news articles for a manual rewrite.
 *
 * DeepSeek is unreliable right now, so the actual rewrite is done by the agent
 * (opencode) itself: this script only reads the newest unrewritten rows from the
 * configured news database, scrapes each article in full - plain fetch first, the
 * debug Chrome when the publisher refuses a server-side request - and writes one
 * JSON file per article under .news-data/manual-rewrites/source/. The agent then
 * rewrites each file and saves the result under .news-data/manual-rewrites/rewritten/.
 *
 *   npx tsx scripts/manual-rewrite-batch.mts [count]
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { extractArticle, scrapeArticle } from '../src/lib/news/article-scraper'
import { CDPClient } from '../src/lib/news/deepseek/cdp'

function loadEnvFile(file: string): void {
  if (!existsSync(file)) return
  for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const separator = line.indexOf('=')
    if (separator <= 0) continue
    const key = line.slice(0, separator).trim()
    if (!key || process.env[key] !== undefined) continue
    let value = line.slice(separator + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    process.env[key] = value
  }
}

loadEnvFile(path.resolve('.env.local.hosted'))
loadEnvFile(path.resolve('.env.production'))

const CHROME_DEBUG_PORT = 9222
const ROOT = path.resolve('.news-data/manual-rewrites')
const SOURCE_DIR = path.join(ROOT, 'source')
const SKIPPED_FILE = path.join(ROOT, 'skipped.json')

/** Pages with nothing to rewrite (video posts, shop pages), kept as {key: reason}. */
function readSkipped(): Record<string, string> {
  if (!existsSync(SKIPPED_FILE)) return {}
  try {
    const parsed = JSON.parse(readFileSync(SKIPPED_FILE, 'utf8')) as {
      keys?: Record<string, string>
    }
    return parsed.keys ?? {}
  } catch {
    return {}
  }
}

function writeSkipped(skipped: Record<string, string>): void {
  mkdirSync(ROOT, { recursive: true })
  writeFileSync(
    SKIPPED_FILE,
    JSON.stringify(
      { note: 'ویدیوپست/صفحه‌های بدون متن خبری - فعلا کنار گذاشته شده‌اند', keys: skipped },
      null,
      2,
    ),
  )
}

function keyHash(key: string): string {
  return createHash('sha1').update(key).digest('hex')
}

function database(): { url: string; headers: Record<string, string> } {
  const url = process.env.SUPABASE_URL?.trim() ?? ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? ''
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are missing.')
  return { url, headers: { apikey: key, Authorization: `Bearer ${key}` } }
}

async function fetchArticleHtmlInBrowser(pageUrl: string): Promise<string> {
  const version = (await (
    await fetch(`http://127.0.0.1:${CHROME_DEBUG_PORT}/json/version`)
  ).json()) as { webSocketDebuggerUrl?: string }
  if (!version.webSocketDebuggerUrl) throw new Error('Chrome exposes no browser socket')
  const browser = new CDPClient(version.webSocketDebuggerUrl)
  await browser.connect()
  const created = await browser.send<{ targetId: string }>('Target.createTarget', {
    url: pageUrl,
    background: true,
  })
  browser.close()

  let webSocketDebuggerUrl = ''
  for (let attempt = 0; attempt < 20 && !webSocketDebuggerUrl; attempt += 1) {
    const tabs = (await (
      await fetch(`http://127.0.0.1:${CHROME_DEBUG_PORT}/json`)
    ).json()) as Array<{ id: string; webSocketDebuggerUrl?: string }>
    webSocketDebuggerUrl =
      tabs.find((tab) => tab.id === created.targetId)?.webSocketDebuggerUrl ?? ''
    if (!webSocketDebuggerUrl) await new Promise((resolve) => setTimeout(resolve, 500))
  }
  if (!webSocketDebuggerUrl) throw new Error('The background tab has no debugger socket')

  const client = new CDPClient(webSocketDebuggerUrl)
  try {
    await client.connect()
    await client.send('Page.enable')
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
    await fetch(`http://127.0.0.1:${CHROME_DEBUG_PORT}/json/close/${created.targetId}`).catch(
      () => undefined,
    )
  }
}

interface ArticleRow {
  key: string
  link: string
  title: string
  title_original: string
  summary: string
  published_at: string | null
  image_url: string | null
  source_id: string
}

async function main(): Promise<void> {
  const count = Math.max(1, Number(process.argv[2] ?? 3) || 3)
  const { url, headers } = database()
  mkdirSync(SOURCE_DIR, { recursive: true })
  const skipped = readSkipped()
  const already = new Set(
    (existsSync(SOURCE_DIR) ? readdirSync(SOURCE_DIR) : [])
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -'.json'.length)),
  )
  // The rows stay unrewritten in the database - the rewrite is a local file - so the
  // query must skip past everything already collected, not return the same few forever.
  const wanted = count + already.size + Object.keys(skipped).length
  const response = await fetch(
    `${url}/rest/v1/news_articles?select=key,link,title,title_original,summary,published_at,image_url,source_id` +
      `&rewritten_at=is.null&order=published_at.desc.nullslast&limit=${wanted}`,
    { headers },
  )
  if (!response.ok) throw new Error(`news query answered ${response.status}`)
  const rows = ((await response.json()) as ArticleRow[])
    .filter((row) => !already.has(keyHash(row.key)) && !(row.key in skipped))
    .slice(0, count)

  for (const row of rows) {
    const file = path.join(SOURCE_DIR, `${keyHash(row.key)}.json`)
    if (existsSync(file)) {
      console.log(`have ${row.key}`)
      continue
    }

    let scraped: { title: string; blocks: unknown[]; heroImage: string | null; byline: string | null; publishedAt: string | null } | null = null
    try {
      scraped = await scrapeArticle(row.link, row.source_id)
      console.log(`scraped ${row.key}`)
    } catch (error) {
      console.log(`plain scrape failed (${(error as Error).message}); trying the browser`)
      try {
        const html = await fetchArticleHtmlInBrowser(row.link)
        scraped = extractArticle(html, row.link, row.source_id)
        console.log(`browser scraped ${row.key}`)
      } catch (browserError) {
        console.log(`browser scrape failed too: ${(browserError as Error).message}`)
      }
    }

    // A video post or a shop page has no prose to rewrite: its scraped text is a pile of
    // product blurbs with prices. Collecting it would only produce a stub, so it is
    // recorded in skipped.json and left alone.
    const paragraphText = (scraped?.blocks ?? [])
      .map((block) => (block as { type?: string; text?: string }))
      .filter((block) => block.type === 'paragraph')
      .map((block) => block.text ?? '')
      .join('\n')
    const priceMarks = paragraphText.match(/[€$]\s?\d/g)?.length ?? 0
    // A shop page is short blurbs around prices; a real article that merely mentions
    // prize money has long paragraphs, so the length of the longest one separates them.
    const longestParagraph = Math.max(
      0,
      ...paragraphText.split(/\n+/).map((paragraph) => paragraph.length),
    )
    if (scraped && priceMarks >= 2 && longestParagraph < 300) {
      console.log(`skipped ${row.key} (shop/video page, ${priceMarks} price marks)`)
      skipped[row.key] = 'shop/video page'
      writeSkipped(skipped)
      continue
    }

    writeFileSync(
      file,
      JSON.stringify(
        {
          key: row.key,
          link: row.link,
          feedTitle: row.title,
          titleOriginal: row.title_original,
          summary: row.summary,
          publishedAt: row.published_at,
          imageUrl: row.image_url,
          scraped,
        },
        null,
        2,
      ),
    )
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
