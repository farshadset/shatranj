import { loadEnvConfig } from '@next/env'
import { createClient } from '@supabase/supabase-js'
import type { ArticleBlock } from '@/lib/news/article-scraper'
import { getNewsStore } from '@/lib/news/store-provider'

/**
 * The database half of the rewrite: saving it, reading it back, and undoing it.
 *
 * The local stack is the only place this is allowed to run. The rewrite is a manual
 * feature, but a probe that can touch the hosted project is the same outage risk as a
 * test suite pointed at it, and the guard below is deliberately loud.
 *
 * Run with: npm run news:rewrite:store-probe
 */

loadEnvConfig(process.cwd())

let failures = 0
function check(name: string, condition: boolean, detail = '') {
  if (!condition) failures += 1
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`)
}

async function main(): Promise<void> {
  const url = process.env.SUPABASE_URL ?? ''
  if (!/127\.0\.0\.1|localhost/.test(url)) {
    throw new Error(
      `refusing to run against ${url || '(no SUPABASE_URL)'}: this probe needs the local stack`,
    )
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  if (!serviceRoleKey) throw new Error('this probe needs SUPABASE_SERVICE_ROLE_KEY')
  const client = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const key = `zz-rewrite-probe-${Date.now()}`
  const blocks: ArticleBlock[] = [
    { type: 'paragraph', text: 'پاراگراف بازنویسی‌شدهٔ اول.' },
    { type: 'heading', text: 'بخش تازه' },
  ]

  async function cleanup(): Promise<void> {
    await client.from('news_articles').delete().eq('key', key)
  }

  await cleanup()
  const { error: insertError } = await client.from('news_articles').insert({
    key,
    title: 'عنوان اصلی خبر',
    title_original: 'The original headline',
    summary: 'خلاصهٔ اصلی خبر.',
    link: `https://example.com/${key}`,
    source_id: 'chesscom',
    source_name: 'Chess.com',
    source_label: 'Chess.com',
    published_at: null,
    image_url: null,
    image_checked_at: null,
    approved_at: null,
  })
  if (insertError) throw new Error(insertError.message)

  const store = getNewsStore()

  try {
    const article = await store.getArticle(key)
    check('getArticle finds the inserted row', article?.title === 'عنوان اصلی خبر')

    await store.saveRewrite({
      key,
      title: 'عنوان بازنویسی‌شده',
      summary: 'خلاصهٔ بازنویسی‌شده.',
      blocks,
      heroImage: null,
      byline: null,
      publishedAt: null,
      source: 'deepseek-browser',
    })

    const rewrite = await store.readRewrite(key)
    check('readRewrite returns the body', rewrite?.blocks.length === 2)
    check('readRewrite returns the title', rewrite?.title === 'عنوان بازنویسی‌شده')

    const rewrittenArticle = await store.getArticle(key)
    check(
      'saveRewrite updates the card title',
      rewrittenArticle?.title === 'عنوان بازنویسی‌شده',
    )
    check(
      'saveRewrite marks the card rewritten',
      typeof rewrittenArticle?.rewrittenAt === 'string',
    )

    const restored = await store.undoRewrite(key)
    check('undoRewrite restores the original', restored)
    const afterUndo = await store.getArticle(key)
    check(
      'undoRewrite puts the original title back',
      afterUndo?.title === 'عنوان اصلی خبر',
    )
    check('undoRewrite clears the rewritten marker', afterUndo?.rewrittenAt == null)
    check('undoRewrite removes the body', (await store.readRewrite(key)) === null)

    await store.saveRewrite({
      key,
      title: 'بازنویسی اول',
      summary: 'خلاصهٔ اول.',
      blocks,
      heroImage: null,
      byline: null,
      publishedAt: null,
      source: 'deepseek-browser',
    })
    await store.saveRewrite({
      key,
      title: 'بازنویسی دوم',
      summary: 'خلاصهٔ دوم.',
      blocks,
      heroImage: null,
      byline: null,
      publishedAt: null,
      source: 'deepseek-browser',
    })
    check(
      'a second rewrite wins',
      (await store.readRewrite(key))?.title === 'بازنویسی دوم',
    )
    check('the first undo goes back one rewrite', await store.undoRewrite(key))
    check(
      'the first undo restores the first rewrite',
      (await store.readRewrite(key))?.title === 'بازنویسی اول',
    )
    check('the second undo has nothing left', !(await store.undoRewrite(key)))
  } finally {
    await cleanup()
  }

  if (failures > 0) {
    console.error(`\n${failures} rewrite store check(s) failed`)
    process.exit(1)
  }
  console.log('\nall rewrite store checks passed')
}

void main().catch((error) => {
  console.error(error)
  process.exit(1)
})
