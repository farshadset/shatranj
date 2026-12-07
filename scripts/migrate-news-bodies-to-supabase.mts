/**
 * Sending the article bodies already on this disk to the hosted database.
 *
 * The bodies used to live only in `.news-data/bodies`, which was enough while the
 * scrape and the site ran on the same machine. Now the laptop scrapes and Arvan
 * serves, so a body that stays on the laptop is an approved article the reader cannot
 * open. New bodies are written to the database as they are scraped; this script is for
 * the ones that were scraped before that.
 *
 * A body file is named by the hash of the article's key, not by the key itself, so the
 * keys come from the database and each one is hashed the same way the store hashes it.
 * Nothing is deleted: the disk copy stays exactly where it was.
 *
 * Safe to run twice: rows are upserted by key.
 *
 * Run it with:  npm run news:bodies:migrate
 */

import { createClient } from '@supabase/supabase-js'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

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

const BATCH_SIZE = 50
const BODY_DIR = path.resolve(
  process.cwd(),
  process.env.NEWS_DATA_DIR ?? '.news-data',
  'bodies',
)

function bodyFile(key: string): string {
  return path.join(BODY_DIR, `${createHash('sha1').update(key).digest('hex')}.json`)
}

async function main(): Promise<void> {
  loadEnvFile(path.resolve('.env.local.hosted'))
  loadEnvFile(path.resolve('.env.production'))

  const url = process.env.SUPABASE_URL?.trim()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!url || !key) {
    console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must both be set.')
    process.exit(1)
  }
  if (/127\.0\.0\.1|localhost/.test(url) && process.env.NEWS_LOCAL_ALLOW_LOCAL !== '1') {
    console.error('Refusing to write to the local database; set NEWS_LOCAL_ALLOW_LOCAL=1 for a test.')
    process.exit(1)
  }

  if (!existsSync(BODY_DIR)) {
    console.log(`no bodies at ${BODY_DIR}; nothing to send.`)
    return
  }

  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const keys: string[] = []
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await client
      .from('news_articles')
      .select('key')
      .order('key')
      .range(offset, offset + 999)
    if (error) {
      console.error('could not list the articles:', error.message)
      process.exit(1)
    }
    keys.push(...(data ?? []).map((row) => row.key))
    if (!data || data.length < 1000) break
  }

  const rows: Array<Record<string, unknown>> = []
  let missing = 0
  for (const articleKey of keys) {
    const file = bodyFile(articleKey)
    if (!existsSync(file)) {
      missing += 1
      continue
    }
    try {
      const body = JSON.parse(readFileSync(file, 'utf8')) as {
        blocks?: unknown
        heroImage?: string | null
      }
      if (!Array.isArray(body.blocks)) continue
      rows.push({
        key: articleKey,
        body,
        hero_image: body.heroImage ?? null,
        updated_at: new Date().toISOString(),
      })
    } catch {
      console.warn(`  unreadable body file for ${articleKey}`)
    }
  }

  console.log(`found ${rows.length} bodies for ${keys.length} stored articles (${missing} without one)`)

  let written = 0
  for (let index = 0; index < rows.length; index += BATCH_SIZE) {
    const batch = rows.slice(index, index + BATCH_SIZE)
    const { error } = await (client
      .from('news_article_originals' as never)
      .upsert(batch as never, { onConflict: 'key' }) as unknown as PromiseLike<{
      error: { message: string } | null
    }>)
    if (error) {
      console.error('write failed:', error.message)
      process.exit(1)
    }
    written += batch.length
    console.log(`  ${written}/${rows.length}`)
  }

  console.log(`\nsent ${written} bodies. The files in ${BODY_DIR} were left alone.`)
}

void main()
