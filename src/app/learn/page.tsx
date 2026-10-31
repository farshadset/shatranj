import type { Metadata } from 'next'
import { cookies } from 'next/headers'

import { LearnContent } from '@/components/learn/learn-content'
import { PageRail } from '@/components/home/page-rail'
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin/session'

export const metadata: Metadata = {
  title: 'آموزش | ChilliChess',
  description: 'درس‌های شطرنج، گشایش به گشایش.',
}

/** The cookie decides who sees the lessons, so the answer must not be cached. */
export const dynamic = 'force-dynamic'

/**
 * The lessons page, still being built.
 *
 * Everybody sees «به زودی» until the lessons are ready to be read; the page itself is
 * kept behind the administrator cookie so it can be checked before it is announced.
 */
export default async function LearnPage() {
  const jar = cookies()
  const signedIn = await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)

  if (!signedIn) {
    return (
      <main className="flex min-h-screen flex-col bg-[#1e1e1e] text-[#f0f0f0] lg:flex-row lg:bg-[#262626]">
        <PageRail activeDestinationId="learn" />
        <div
          className="flex flex-1 items-center justify-center px-4 py-16 font-sans"
          data-testid="learn-coming-soon"
        >
          <p className="text-2xl font-bold text-slate-100">به زودی</p>
        </div>
      </main>
    )
  }

  return <LearnContent />
}
