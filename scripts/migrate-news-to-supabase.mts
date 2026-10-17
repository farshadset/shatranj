/**
 * Moving the news archive from the disk store into the database.
 *
 * The disk file is not left behind: it stays where it is, readable, until this has been
 * run and the database has been checked by eye. Nothing here deletes anything, because
 * the only copy of a translated headline that cannot be translated again — the
 * translation endpoint rate-limits, and a run where it was down leaves articles in
 * English — is the one on disk.
 *
 * Safe to run twice. Adding is an upsert that ignores duplicates, so a second run adds
 * nothing and reports so.
 *
 * Run it with:  npm run news:migrate
 */

import { createClient } from '@supabase/supabase-js'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import env from '@next/env'

/**
 * `.env.local` loaded by hand, because this runs outside Next. `tsx` does not read it and
 * neither does Node, and a script that quietly finds no database is worse than one that
 * fails — the copy at `.env.local.hosted` is a single rename away from being used by
 * accident.
 */
env.loadEnvConfig(process.cwd())

interface StoredArticle {
  key: string
  title: string
  titleOriginal: string
  summary: string
  link: string
  sourceId: string
  sourceName: string
  sourceLabel: string
  sourceAccent: string
  publishedAt: string | null
  imageUrl?: string | null
  imageCheckedAt?: string | null
  fetchedAt: string
  approvedAt?: string | null
}

const DATA_FILE = path.resolve(
  process.cwd(),
  process.env.NEWS_DATA_DIR ?? '.news-data',
  'news.json',
)

const BATCH_SIZE = 50

function row(article: StoredArticle) {
  return {
    key: article.key,
    title: article.title,
    title_original: article.titleOriginal,
    summary: article.summary ?? '',
    link: article.link,
    source_id: article.sourceId,
    source_name: article.sourceName,
    source_label: article.sourceLabel,
    source_accent: article.sourceAccent ?? '#22d3ee',
    published_at: article.publishedAt,
    image_url: article.imageUrl ?? null,
    image_checked_at: article.imageCheckedAt ?? null,
    fetched_at: article.fetchedAt,
    // Publication travels with the article. An archive that has been curated by hand —
    // which of these ninety stories were worth showing — loses that judgement entirely
    // if a migration drops it, and the only record of the decision is this field.
    approved_at: article.approvedAt ?? null,
  }
}

async function main() {
  const url = process.env.SUPABASE_URL?.trim()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!url || !key) {
    console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must both be set.')
    process.exit(1)
  }

  let articles: StoredArticle[]
  try {
    const parsed = JSON.parse(await readFile(DATA_FILE, 'utf-8')) as {
      articles?: StoredArticle[]
    }
    articles = parsed.articles ?? []
  } catch (error) {
    console.error(`Could not read ${DATA_FILE}:`, error)
    process.exit(1)
  }

  console.log(`read ${articles.length} articles from ${DATA_FILE}`)
  const approved = articles.filter((a) => a.approvedAt).length
  console.log(`  ${approved} published, ${articles.length - approved} drafts`)

  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  let written = 0
  for (let index = 0; index < articles.length; index += BATCH_SIZE) {
    const batch = articles.slice(index, index + BATCH_SIZE)
    const { error } = await client
      .from('news_articles')
      .upsert(batch.map(row), { onConflict: 'key', ignoreDuplicates: true })
    if (error) {
      console.error('write failed:', error.message)
      process.exit(1)
    }
    written += batch.length
    console.log(`  ${Math.min(index + BATCH_SIZE, articles.length)}/${articles.length}`)
  }

  const { count } = await client
    .from('news_articles')
    .select('key', { count: 'exact', head: true })
  const { count: publishedNow } = await client
    .from('news_articles')
    .select('key', { count: 'exact', head: true })
    .not('approved_at', 'is', null)

  console.log(`\nwrote ${written} rows`)
  console.log(`table now holds ${count} articles, ${publishedNow} published`)
  console.log(`\nThe file at ${DATA_FILE} has been left alone.`)
}

void main()