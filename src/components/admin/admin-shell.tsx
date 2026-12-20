import Link from 'next/link'
import {
  Activity,
  BookOpen,
  Crown,
  DatabaseBackup,
  Eye,
  Gauge,
  Inbox,
  LayoutDashboard,
  MessageCircle,
  MessageSquare,
  Newspaper,
  Percent,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Swords,
  Trophy,
  UserCog,
  Users,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import { AdminSignOut } from '@/components/admin/admin-sign-out'
import { AdminActivity } from '@/components/admin/admin-activity'
import { hasPermission } from '@/lib/admin/permissions'

/**
 * The frame every admin page sits in.
 *
 * It follows the site's own surface language rather than the blue-slate admin
 * template it started as: warm charcoal, the classroom teal for the active choice,
 * and cream text. `active` is handed down by each page so the correct section is
 * drawn on the server and there is no flash of the wrong one.
 */
type AdminNavItem = {
  href: string
  id: string
  label: string
  icon: LucideIcon
  permission: string
}

const GROUPS: Array<{ label: string; items: AdminNavItem[] }> = [
  {
    label: 'مرور',
    items: [
      { href: '/admin', id: 'dashboard', label: 'داشبورد', icon: LayoutDashboard, permission: 'dashboard.view' },
      { href: '/admin/games', id: 'games', label: 'بازی‌ها', icon: Swords, permission: 'games.view' },
      { href: '/admin/unmatched', id: 'unmatched', label: 'درخواست‌های بی‌پاسخ', icon: Inbox, permission: 'unanswered.view' },
      { href: '/admin/sessions', id: 'sessions', label: 'آنلاین‌ها', icon: Activity, permission: 'sessions.view' },
      { href: '/admin/visits', id: 'visits', label: 'بازدیدها', icon: Eye, permission: 'sessions.view' },
      { href: '/admin/errors', id: 'errors', label: 'خطاها', icon: ShieldAlert, permission: 'errors.view' },
    ],
  },
  {
    label: 'بازیکنان',
    items: [
      { href: '/admin/players', id: 'players', label: 'بازیکنان', icon: Users, permission: 'players.view' },
      { href: '/admin/anti-cheat', id: 'anti-cheat', label: 'ضدتقلب', icon: ShieldCheck, permission: 'anti-cheat.view' },
      { href: '/admin/chat', id: 'chat', label: 'گفتگوها', icon: MessageSquare, permission: 'chat.view' },
    ],
  },
  {
    label: 'محتوا',
    items: [
      { href: '/admin/learn', id: 'learn', label: 'آموزش', icon: BookOpen, permission: 'learn.view' },
      { href: '/admin/news', id: 'news', label: 'اخبار', icon: Newspaper, permission: 'news.view' },
      { href: '/admin/discounts', id: 'discounts', label: 'تخفیف‌ها', icon: Percent, permission: 'discounts.view' },
      { href: '/admin/clubs', id: 'clubs', label: 'باشگاه‌ها', icon: Trophy, permission: 'clubs.view' },
      { href: '/admin/arena', id: 'arena', label: 'آرنا', icon: Crown, permission: 'arena.view' },
    ],
  },
  {
    label: 'سیستم',
    items: [
      { href: '/admin/scale', id: 'scale', label: 'مقیاس', icon: Gauge, permission: 'scale.view' },
      { href: '/admin/messages', id: 'messages', label: 'پیام‌های سایت', icon: MessageCircle, permission: 'dashboard.view' },
      { href: '/admin/server-rules', id: 'server-rules', label: 'قوانین سرور', icon: Server, permission: 'settings.manage' },
      { href: '/admin/backups', id: 'backups', label: 'بکاپ', icon: DatabaseBackup, permission: 'backups.view' },
      { href: '/admin/admins', id: 'admins', label: 'ادمین‌ها', icon: UserCog, permission: 'admins.manage' },
      { href: '/admin/settings', id: 'settings', label: 'تنظیمات', icon: Settings, permission: 'settings.manage' },
    ],
  },
]

const ALL_ITEMS = GROUPS.flatMap((group) => group.items)

function isActive(active: string, id: string): boolean {
  return active === id
}

export function AdminShell({
  active,
  title,
  description,
  permissions = ['*'],
  children,
}: {
  active: string
  title: string
  description?: string
  /** Effective permissions of the signed-in administrator; `['*']` is the owner. */
  permissions?: readonly string[]
  children: React.ReactNode
}) {
  const groups = GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => hasPermission(permissions, item.permission)),
  })).filter((group) => group.items.length > 0)
  const allItems = groups.flatMap((group) => group.items)

  return (
    <main className="min-h-screen bg-[#171717] text-[#f0f0f0]" dir="rtl">
      <AdminActivity section={active} />
      <div className="mx-auto flex min-h-screen w-full max-w-[1600px]">
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-l border-[#3f3b38] bg-[#1e1e1e] lg:flex">
          <Link
            href="/admin"
            className="flex items-center gap-3 border-b border-[#3f3b38] px-5 py-5"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-[4px] bg-[#2F6A66] text-[#E8E2D4] shadow-[inset_0_1px_0_rgba(232,226,212,0.18)]">
              <Swords className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-black tracking-tight text-[#f0f0f0]">
                ChilliChess
              </span>
              <span className="mt-0.5 block text-[10px] font-bold text-[#9f9a92]">
                پنل مدیریت
              </span>
            </span>
          </Link>

          <nav
            aria-label="بخش‌های پنل مدیریت"
            data-testid="admin-section-nav"
            className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4"
          >
            {groups.map((group) => (
              <div key={group.label}>
                <p className="px-2 pb-1.5 text-[9px] font-black uppercase tracking-[0.18em] text-[#6f6a63]">
                  {group.label}
                </p>
                <ul className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon
                    const current = isActive(active, item.id)
                    return (
                      <li key={item.id}>
                        <Link
                          href={item.href}
                          prefetch={false}
                          aria-current={current ? 'page' : undefined}
                          className={`group flex items-center gap-2.5 rounded-[4px] px-2.5 py-2 text-xs font-bold transition-colors ${
                            current
                              ? 'bg-[#2F6A66] text-[#E8E2D4]'
                              : 'text-[#b9b5ae] hover:bg-[#2a2a2a] hover:text-[#f0f0f0]'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </nav>

          <div className="border-t border-[#3f3b38] px-4 py-3">
            <p className="flex items-center gap-1.5 text-[10px] font-bold text-[#7f7a73]">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              پنل مدیریت ChilliChess
            </p>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <header
            className="sticky top-0 z-20 border-b border-[#3f3b38] bg-[#1e1e1e]/95 backdrop-blur"
            data-testid="admin-shell"
          >
            <div className="flex items-start justify-between gap-3 px-4 py-4 sm:px-6">
              <div className="min-w-0">
                <div className="flex items-center gap-2 lg:hidden">
                  <span className="flex h-7 w-7 items-center justify-center rounded-[4px] bg-[#2F6A66] text-[#E8E2D4]">
                    <Swords className="h-3.5 w-3.5" />
                  </span>
                  <span className="text-[11px] font-black text-[#9f9a92]">ChilliChess</span>
                </div>
                <h1 className="mt-1 truncate text-lg font-black tracking-tight text-[#f0f0f0] lg:mt-0">
                  {title}
                </h1>
                {description ? (
                  <p className="mt-1 max-w-3xl text-[11px] leading-5 text-[#9f9a92]">
                    {description}
                  </p>
                ) : null}
              </div>
              <AdminSignOut />
            </div>

            <nav
              className="flex gap-1.5 overflow-x-auto px-4 pb-3 sm:px-6 lg:hidden"
              aria-label="بخش‌های پنل مدیریت"
            >
              {allItems.map((item) => {
                const current = isActive(active, item.id)
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    prefetch={false}
                    aria-current={current ? 'page' : undefined}
                    className={`shrink-0 rounded-[4px] border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                      current
                        ? 'border-[#2F6A66] bg-[#2F6A66] text-[#E8E2D4]'
                        : 'border-[#3f3b38] text-[#b9b5ae] hover:border-[#5a554f] hover:text-[#f0f0f0]'
                    }`}
                  >
                    {item.label}
                  </Link>
                )
              })}
            </nav>
          </header>

          <div className="px-4 py-5 sm:px-6 sm:py-6">{children}</div>
        </div>
      </div>
    </main>
  )
}
