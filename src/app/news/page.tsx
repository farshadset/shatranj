import type { Metadata } from 'next'
import Link from 'next/link'
import { cookies } from 'next/headers'

import { NewsFeed } from '@/components/news/news-feed'
import { MobileTabBar } from '@/components/home/mobile-tab-bar'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'

export const metadata: Metadata = {
  title: 'اخبار شطرنج | Realtime Chess Arena',
  description: 'تازه‌ترین اخبار دنیای شطرنج، اسکرپ‌شده از سایت‌های خبری و ترجمه‌شده به فارسی.',
}

/** The cookie decides who sees the news feed, so the answer must not be cached. */
export const dynamic = 'force-dynamic'

/**
 * The news screen, still being built.
 *
 * Everybody sees «به زودی» until the section is announced; the feed itself is kept behind
 * the administrator cookie, the same way the sync screen is.
 */
export default async function NewsRoute() {
  const jar = cookies()
  const signedIn = await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)

  if (!signedIn) {
    return (
      <main
        className="flex min-h-screen flex-col bg-[#080D1E] text-slate-100"
        data-testid="news-coming-soon"
      >
        <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 px-4 py-6 sm:py-8">
          <header className="flex items-center justify-between gap-3">
            <Link
              href="/"
              data-testid="news-coming-soon-back"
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

  return <NewsFeed />
}
