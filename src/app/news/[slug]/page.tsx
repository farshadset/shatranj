import type { Metadata } from 'next'
import Link from 'next/link'
import { cookies } from 'next/headers'

import { NewsArticle } from '@/components/news/news-article'
import { MobileTabBar } from '@/components/home/mobile-tab-bar'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'

/**
 * The article route.
 *
 * The headline is not known at build time — the slug is whatever the reader clicked — so the
 * metadata is generic. A server component would have to scrape the article again just to
 * write a `<title>`, which is the exact work this page is built to avoid doing twice.
 */
export const metadata: Metadata = {
  title: 'خبر شطرنج | Realtime Chess Arena',
  description: 'متن کامل خبر شطرنج، به‌صورت خودکار ترجمه‌شده به فارسی.',
}

/** The cookie decides who reads the article, so the answer must not be cached. */
export const dynamic = 'force-dynamic'

/**
 * Articles belong to the news section, so they sit behind the same administrator cookie the
 * news page does: a reader who cannot open the list cannot open a story from it either.
 */
export default async function NewsArticleRoute(props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  const jar = await cookies()
  const signedIn = await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)

  if (!signedIn) {
    return (
      <main
        className="flex min-h-screen flex-col bg-[#080D1E] text-slate-100"
        data-testid="news-article-coming-soon"
      >
        <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 px-4 py-6 sm:py-8">
          <header className="flex items-center justify-between gap-3">
            <Link
              href="/"
              data-testid="news-article-coming-soon-back"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
            >
              خانه
            </Link>
            <h1 className="text-lg font-bold text-slate-100">اخبار</h1>
          </header>
          <div className="flex flex-1 items-center justify-center py-16">
            <p className="text-2xl font-bold text-slate-100">به زودی</p>
          </div>
        </div>
        <MobileTabBar activeTab="news" />
      </main>
    )
  }

  return <NewsArticle slug={params.slug} />
}
