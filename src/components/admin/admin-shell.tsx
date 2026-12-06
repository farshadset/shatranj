import Link from 'next/link'
import { AdminSignOut } from '@/components/admin/admin-sign-out'

/**
 * The frame every admin page sits in: the section title, the links to the other
 * sections, and the sign-out button.
 *
 * `active` is handed down by each page rather than read from the pathname, so the
 * correct tab is drawn on the server and there is no flash of the wrong one.
 */
const SECTIONS = [
  { href: '/admin', id: 'dashboard', label: 'داشبورد' },
  { href: '/admin/games', id: 'games', label: 'بازی‌ها' },
  { href: '/admin/unmatched', id: 'unmatched', label: 'درخواست‌های بی‌پاسخ' },
  { href: '/admin/sessions', id: 'sessions', label: 'آنلاین‌ها' },
  { href: '/admin/errors', id: 'errors', label: 'خطاها' },
  { href: '/admin/players', id: 'players', label: 'بازیکنان' },
  { href: '/admin/anti-cheat', id: 'anti-cheat', label: 'ضدتقلب' },
  { href: '/admin/chat', id: 'chat', label: 'گفتگوها' },
  { href: '/admin/news', id: 'news', label: 'اخبار' },
  { href: '/admin/scale', id: 'scale', label: 'مقیاس' },
  { href: '/admin/discounts', id: 'discounts', label: 'تخفیف‌ها' },
  { href: '/admin/clubs', id: 'clubs', label: 'باشگاه‌ها' },
  { href: '/admin/backups', id: 'backups', label: 'بکاپ' },
  { href: '/admin/settings', id: 'settings', label: 'تنظیمات' },
] as const

export function AdminShell({
  active,
  title,
  description,
  children,
}: {
  active: string
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <main className="min-h-screen bg-[#0C1226] px-4 py-8 text-slate-100">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <header className="space-y-4" data-testid="admin-shell">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-lg font-bold">{title}</h1>
              {description ? (
                <p className="mt-1 text-xs leading-6 text-slate-400">{description}</p>
              ) : null}
            </div>
            <AdminSignOut />
          </div>
          <nav
            className="flex flex-wrap gap-2"
            data-testid="admin-section-nav"
            aria-label="بخش‌های پنل مدیریت"
          >
            {SECTIONS.map((section) => {
              const isActive = section.id === active
              // Every prefetch competes with the desk's own data on a one-core server.
              return (
                <Link
                  key={section.id}
                  href={section.href}
                  prefetch={false}
                  aria-current={isActive ? 'page' : undefined}
                  className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
                    isActive
                      ? 'bg-cyan-400 text-slate-950'
                      : 'border border-slate-700 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {section.label}
                </Link>
              )
            })}
          </nav>
        </header>
        {children}
      </div>
    </main>
  )
}
