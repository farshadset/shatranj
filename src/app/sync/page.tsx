import type { Metadata } from 'next'
import { cookies } from 'next/headers'

import { SyncPage } from '@/components/sync/sync-page'
import { PageRail } from '@/components/home/page-rail'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'

export const metadata: Metadata = {
  title: 'همگام سازی | Realtime Chess Arena',
  description:
    'اتصال حساب chess.com یا lichess و وارد کردن ریتینگ‌ها و تاریخچهٔ بازی‌ها از API عمومی هر سرویس.',
}

/** The cookie decides who sees the sync screen, so the answer must not be cached. */
export const dynamic = 'force-dynamic'

/**
 * The sync screen, still being built.
 *
 * Everybody sees «به زودی» until it is ready; the screen itself is kept behind the
 * administrator cookie so it can be checked before it is announced. The page is drawn
 * exactly the way the lessons page is, so the three unaunched sections read as one
 * thing wherever a player reaches them.
 */
export default async function SyncRoute() {
  const jar = cookies()
  const signedIn = await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)

  if (!signedIn) {
    return (
      <main className="flex min-h-screen flex-col bg-[#1e1e1e] text-[#f0f0f0] lg:flex-row lg:bg-[#262626]">
        <PageRail activeDestinationId="sync" />
        <div
          className="flex flex-1 items-center justify-center px-4 py-16 font-sans"
          data-testid="sync-coming-soon"
        >
          <p className="text-2xl font-bold text-slate-100">به زودی</p>
        </div>
      </main>
    )
  }

  return <SyncPage />
}
