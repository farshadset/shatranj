import type { Metadata } from 'next'
import { cookies } from 'next/headers'

import { NewsFeed } from '@/components/news/news-feed'
import { PageRail } from '@/components/home/page-rail'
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
 * the administrator cookie, the same way the sync screen is. The page is drawn exactly
 * the way the lessons page is, so the three unaunched sections read as one thing
 * wherever a player reaches them.
 */
export default async function NewsRoute() {
  const jar = await cookies()
  const signedIn = await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)

  if (!signedIn) {
    return (
      <main className="flex min-h-screen flex-col bg-[#1e1e1e] text-[#f0f0f0] lg:flex-row lg:bg-[#262626]">
        <PageRail activeDestinationId="news" />
        <div
          className="flex flex-1 items-center justify-center px-4 py-16 font-sans"
          data-testid="news-coming-soon"
        >
          <p className="text-2xl font-bold text-slate-100">به زودی</p>
        </div>
      </main>
    )
  }

  return <NewsFeed />
}
