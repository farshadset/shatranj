import type { Metadata } from 'next'
import Link from 'next/link'
import { cookies } from 'next/headers'

import { SyncPage } from '@/components/sync/sync-page'
import { MobileTabBar } from '@/components/home/mobile-tab-bar'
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
 * administrator cookie so it can be checked before it is announced.
 */
export default async function SyncRoute() {
  const jar = cookies()
  const signedIn = await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)

  if (!signedIn) {
    return (
      <main
        className="flex min-h-screen flex-col bg-[#080D1E] text-slate-100"
        data-testid="sync-coming-soon"
      >
        <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-5 px-4 py-6 sm:py-8">
          <header className="flex items-center justify-between gap-3">
            <Link
              href="/"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
            >
              خانه
            </Link>
            <h1 className="text-lg font-bold text-slate-100">همگام سازی</h1>
          </header>
          <div className="flex flex-1 items-center justify-center py-16">
            <p className="text-2xl font-bold text-slate-100">به زودی</p>
          </div>
        </div>
        <MobileTabBar activeTab="home" />
      </main>
    )
  }

  return <SyncPage />
}
