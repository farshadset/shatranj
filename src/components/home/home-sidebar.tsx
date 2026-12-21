'use client'

import type { JSX } from 'react'

/**
 * The home page's navigation, for wide viewports.
 *
 * A rail down the edge of the window rather than a panel beside the content, because
 * that is where the eye already goes on a site with this much navigation and because a
 * rail keeps its place when the content beside it scrolls.
 *
 * It is pinned to the edge with `sticky` rather than fixed, so it takes part in the
 * document's own scrolling and the content is never measured against a floating
 * element. The page is laid out right to left, so the rail is the first child of a
 * horizontal row and lands on the right without any positioning of its own.
 *
 * Shown by the caller rather than measured here, so there is one answer to "is this a
 * desktop" in the app instead of one per component.
 */

/**
 * A destination, and the state it selects when chosen.
 */
export interface SidebarDestination {
  id: string
  label: string
  /**
   * The page section this opens.
   *
   * `panel` is set only where the destination is one of several views inside the same
   * section rather than a section of its own. Friends, games and notifications all live
   * in the profile section, and which one opens is decided by the panel, so without this
   * the items would be the same button twice.
   *
    * `href` is set for the destinations that are their own page rather than a section
    * of this one. Choosing them navigates; nothing is mounted here. The news feed has
    * its own screen, because it is somewhere to go rather than a mode of playing.
   */
  tab: 'home' | 'puzzle' | 'news' | 'profile'
  panel?: 'friends' | 'notifications' | 'games'
  href?: string
}

/**
 * In the order they are listed.
 *
 * An array rather than an object because the order is part of the design and an object
 * would make it depend on how the keys happened to be written.
 */
export const SIDEBAR_DESTINATIONS: SidebarDestination[] = [
  { id: 'game', label: 'خانه', tab: 'home' },
  { id: 'puzzle', label: 'پازل', tab: 'puzzle' },
  { id: 'classroom', label: 'کلاس درس', tab: 'home', href: '/classroom' },
  { id: 'arena', label: 'آرنا', tab: 'home', href: '/arena' },
  { id: 'clubs', label: 'باشگاه', tab: 'home', href: '/clubs' },
  { id: 'club', label: 'کلاب', tab: 'home', href: '/club' },
  { id: 'news', label: 'اخبار', tab: 'news', href: '/news' },
  { id: 'profile', label: 'پروفایل', tab: 'profile' },
  { id: 'pricing', label: 'قیمت', tab: 'home', href: '/pricing' },
  { id: 'rules', label: 'قوانین', tab: 'home', href: '/rules' },
  // Last, and last on purpose: it is the one destination that is about the site rather
  // than about playing, so it belongs below everything a player came here to do.
  { id: 'about', label: 'درباره ما', tab: 'home', href: '/about' },
]

/**
 * The controls under the rail's bottom divider.
 *
 * Not in the list above because the list is drawn with a portrait icon and a full-width
 * row each — more of those would read as more sections. These share one icon-only row
 * as chrome. Friends sits beside the bell because both are where a player checks what
 * is waiting for them; it opens the profile's friends panel rather than a page.
 */
export const SIDEBAR_FOOTER_ACTIONS: SidebarDestination[] = [
  { id: 'settings', label: 'تنظیمات', tab: 'home', href: '/settings' },
  { id: 'friends', label: 'دوستان', tab: 'profile', panel: 'friends' },
  {
    id: 'notifications',
    label: 'نوتیف‌ها',
    tab: 'profile',
    panel: 'notifications',
  },
  { id: 'support', label: 'پشتیبانی', tab: 'home', href: '/support' },
]

/**
 * Which form the profile opens on.
 *
 * Declared here rather than imported because the sidebar names the two choices and the
 * page owns the type; duplicating a literal union is the only thing this component needs
 * from it, and importing across the boundary would couple the rail to the whole profile
 * view for the sake of two words.
 */
import Link from 'next/link'
import { Bell, Headphones, Settings as SettingsIcon, Users } from 'lucide-react'
import { ProfileAvatar } from "@/components/profile/profile-avatar"
import { fetchClubsDestinationHref } from '@/lib/clubs/client'

export type AuthFormMode = 'login' | 'register'

/** The mobile bar's drawings, reused here so both bars carry one identical icon. */
/**
 * The drawn icons this rail shows in place of stroke paths.
 *
 * `profile`, `puzzle` and `news` reuse the mobile bar's drawings via `footer-items`;
 * the rest are the generated portrait-style set sitting beside them in
 * `public/icons/nav`.
 *
 * `canvasWidth`/`canvasHeight` are the file's own pixel size and `drawnPx` the larger
 * side of the drawing measured on that canvas — transparent margins sit around the
 * drawing, exactly as they do on the mobile bar's assets. The image is scaled so the
 * drawing itself spans `DRAWN_ICON_SIZE` and is then centered in the clipping box, so
 * the margins never show.
 */
const DRAWN_ICON_SIZE = 40

const DRAWN_ICONS: Record<
  string,
  { src: string; canvasWidth: number; canvasHeight: number; drawnPx: number }
> = {
  classroom: { src: '/icons/nav/learn.png', canvasWidth: 806, canvasHeight: 1080, drawnPx: 514 },
  arena: { src: '/icons/nav/arena.svg', canvasWidth: 64, canvasHeight: 64, drawnPx: 54 },
  clubs: { src: '/icons/nav/clubs.svg', canvasWidth: 64, canvasHeight: 64, drawnPx: 54 },
  club: { src: '/icons/nav/club.svg', canvasWidth: 64, canvasHeight: 64, drawnPx: 54 },
  news: { src: '/icons/nav/news.png', canvasWidth: 720, canvasHeight: 1080, drawnPx: 352 },
  profile: { src: '/icons/nav/profile.png', canvasWidth: 720, canvasHeight: 1080, drawnPx: 273 },
  puzzle: { src: '/icons/nav/puzzle.png', canvasWidth: 720, canvasHeight: 1080, drawnPx: 307 },
  game: { src: '/icons/nav/home.png', canvasWidth: 720, canvasHeight: 1080, drawnPx: 347 },
  about: { src: '/icons/nav/about.png', canvasWidth: 806, canvasHeight: 1080, drawnPx: 423 },
  pricing: { src: '/icons/nav/pricing.png', canvasWidth: 179, canvasHeight: 240, drawnPx: 120 },
}

function DrawnIcon({ tab }: { tab: string }): JSX.Element {
  const icon = DRAWN_ICONS[tab]
  const scale = DRAWN_ICON_SIZE / icon.drawnPx
  return (
    <span
      aria-hidden="true"
      className="relative block h-10 w-10 shrink-0 overflow-hidden"
    >
      <img
        src={icon.src}
        alt=""
        width={icon.canvasWidth * scale}
        height={icon.canvasHeight * scale}
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
      />
    </span>
  )
}

const FOOTER_ICONS = {
  friends: Users,
  notifications: Bell,
  settings: SettingsIcon,
  support: Headphones,
} as const

function FooterIcon({ id }: { id: string }): JSX.Element | null {
  const Icon = FOOTER_ICONS[id as keyof typeof FOOTER_ICONS]
  if (!Icon) return null
  return <Icon aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={1.7} />
}

export interface HomeSidebarProps {
  /** The destination currently open, matched by id. */
  activeDestinationId: string
  /** `glass` lets the page background show through the rail. */
  variant?: 'default' | 'glass'
  /** Friends currently online, for the friends control under the divider. */
  friendsOnlineCount?: number
  /** Unread notifications, for the bell under the divider. Zero when not known. */
  notificationUnreadCount?: number
  /** Whether someone is signed in, which decides the block at the bottom of the rail. */
  isAuthenticated?: boolean
  /** The signed-in name, shown in place of the sign-in options. */
  username?: string
  /**
   * Opens the profile on the given form.
   *
   * The rail does not carry its own sign-in form. A second one here would be a second
   * place for a password to be typed and a second thing to keep in step with the
   * account it creates, so these options go where the form already is.
   */
  onOpenAuthForm: (mode: AuthFormMode) => void
  /** Ends the session. Only offered when there is one to end. */
  onLogout: () => void
  onSelect: (destination: SidebarDestination) => void
}

export function HomeSidebar({
  activeDestinationId,
  variant = 'default',
  friendsOnlineCount = 0,
  notificationUnreadCount = 0,
  isAuthenticated = false,
  username = '',
  onOpenAuthForm,
  onLogout,
  onSelect,
}: HomeSidebarProps) {
  const glass = variant === 'glass'
  // No destination is admin-only any more. News used to be, which hid it from readers
  // as well as protecting it — and the thing that needed protecting is the desk, not
  // the stories. Publishing is a tick on the archive now, so the row is public and the
  // list a reader reaches shows only what somebody published.
  const destinations = SIDEBAR_DESTINATIONS

  const footerActions = SIDEBAR_FOOTER_ACTIONS.map((action) => {
    const isActive = action.id === activeDestinationId
    const badge =
      action.id === 'notifications'
        ? notificationUnreadCount
        : action.id === 'friends'
          ? friendsOnlineCount
          : 0
    return (
      <button
        key={action.id}
        type="button"
        onClick={() => onSelect(action)}
        aria-label={action.label}
        aria-current={isActive ? 'page' : undefined}
        title={action.label}
        data-testid={`sidebar-action-${action.id}`}
        className={[
          'relative flex h-9 flex-1 items-center justify-center rounded-lg border transition',
          isActive
            ? glass
              ? 'border-white/20 bg-white/[0.12] text-white shadow-[inset_0_1px_rgba(255,255,255,0.2),0_3px_10px_rgba(0,0,0,0.2)]'
              : 'border-[#ffffff2b] bg-[linear-gradient(145deg,#36373c,#242529)] text-[#f4f4f5] shadow-[inset_0_1px_rgba(255,255,255,0.125),0_3px_10px_rgba(0,0,0,0.2)]'
            : glass
              ? 'border-transparent text-slate-300 hover:bg-white/[0.08] hover:text-white'
              : 'border-transparent text-slate-400 hover:bg-[#232323] hover:text-slate-100',
        ].join(' ')}
      >
        <FooterIcon id={action.id} />
        {badge > 0 ? (
          <span
            data-testid={
              action.id === 'notifications'
                ? 'sidebar-notifications-badge'
                : 'sidebar-friends-footer-badge'
            }
            className={[
              'absolute -right-0.5 -top-0.5 min-w-[16px] rounded-full px-1 text-center text-[10px] font-bold leading-4 text-white',
              action.id === 'friends' ? 'bg-blue-500' : 'bg-red-500',
            ].join(' ')}
          >
            {badge > 99 ? '99+' : badge}
          </span>
        ) : null}
      </button>
    )
  })

  return (
    <nav
      aria-label="ناوبری اصلی"
      data-testid="home-sidebar"
      className={[
        'sticky top-0 z-20 flex h-screen w-60 shrink-0 flex-col gap-1 overflow-y-auto px-3 py-5',
        glass
          ? 'rounded-l-[28px] border-l border-white/10 bg-[linear-gradient(155deg,rgba(255,255,255,0.2)_0%,rgba(10,30,56,0.26)_45%,rgba(4,11,23,0.34)_100%)] shadow-[inset_1px_0_0_rgba(255,255,255,0.28),inset_0_1px_0_rgba(255,255,255,0.14),-24px_0_60px_rgba(2,8,18,0.3)] backdrop-blur-[26px] backdrop-saturate-[1.8] backdrop-brightness-[1.08]'
          : 'bg-[#141414]',
      ].join(' ')}
    >
      {destinations.map((destination) => {
        const isActive = destination.id === activeDestinationId
        return (
          <button
            key={destination.id}
            type="button"
            onClick={async () => {
              // A member's «باشگاه» opens their own club; everyone else gets the
              // list. Asked on every tap rather than cached, because joining or
              // leaving a club changes the answer while this rail stays mounted.
              if (destination.id === 'clubs') {
                const href = await fetchClubsDestinationHref()
                onSelect(href === destination.href ? destination : { ...destination, href })
                return
              }
              onSelect(destination)
            }}
            aria-current={isActive ? 'page' : undefined}
            data-testid={`sidebar-item-${destination.id}`}
            className={[
               'flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-right text-sm font-bold transition',

               isActive
                 ? glass
                   ? 'border-white/20 bg-white/[0.13] text-white shadow-[inset_0_1px_rgba(255,255,255,0.22),0_8px_20px_rgba(0,0,0,0.18)] hover:-translate-y-0.5 hover:bg-white/[0.17]'
                   : 'border-[#ffffff2b] bg-[linear-gradient(145deg,#36373c,#242529)] text-[#f4f4f5] shadow-[inset_0_1px_rgba(255,255,255,0.125),0_5px_15px_rgba(0,0,0,0.2)] hover:-translate-y-0.5 hover:brightness-[1.12]'
                 : glass
                   ? 'border-transparent text-slate-100 hover:bg-white/[0.08]'
                   : 'border-transparent text-slate-200 hover:bg-[#232323]',

            ].join(' ')}
          >
            {DRAWN_ICONS[destination.id] ? (
              <DrawnIcon tab={destination.id} />
            ) : null}
            <span className="flex-1">{destination.label}</span>
          </button>
        )
      })}

      {/* Sits at the bottom of the rail rather than under the last item: these are
          about who is using the page, not about where they are in it. */}
      <div
        className={[
          'relative mt-auto pt-3 before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:to-transparent',
          glass ? 'before:via-white/20' : 'before:via-[#3A3A3A]',
        ].join(' ')}
        data-testid="sidebar-auth-block"
      >
        {isAuthenticated ? (
          <>
            <Link
              href="/?tab=profile"
              data-testid="sidebar-auth-profile-link"
              className={[
                'flex items-center justify-end gap-2 rounded-lg px-3 pb-2 transition',
                glass ? 'hover:bg-white/[0.08]' : 'hover:bg-[#232323]',
              ].join(' ')}
            >
              <p
                className="text-xs text-slate-400"
                data-testid="sidebar-auth-username"
              >
                {username}
              </p>
              <ProfileAvatar name={username} size={36} />
            </Link>
            {/* The three chrome controls share the logout's line rather than taking a
                row of their own: they are the bottom edge of the rail, and the profile
                link above already separates the account from the rest. */}
            <div className="mb-1 flex items-center gap-1">
              <div
                className="flex min-w-0 flex-1 items-center gap-1"
                data-testid="sidebar-footer-actions"
              >
                {footerActions}
              </div>
              <button
                type="button"
                onClick={onLogout}
                aria-label="خروج"
                title="خروج"
                data-testid="sidebar-logout-btn"
                className={[
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-transparent transition',
                  glass
                    ? 'text-slate-300 hover:bg-white/[0.08] hover:text-white'
                    : 'text-slate-400 hover:bg-[#232323] hover:text-slate-100',
                ].join(' ')}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="h-[18px] w-[18px] shrink-0"
                >
                  <path d="M14 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-2M18 15l3-3-3-3M21 12H9" />
                </svg>
              </button>
            </div>
          </>
        ) : (
          <>
            <div
              className="mb-1 flex items-center gap-1"
              data-testid="sidebar-footer-actions"
            >
              {footerActions}
            </div>
            <button
              type="button"
              onClick={() => onOpenAuthForm('register')}
              data-testid="sidebar-signup-btn"
              className="flex min-h-[48px] w-full items-center gap-3 rounded-[13px] border border-[#67e8f9]/40 bg-[linear-gradient(145deg,#22d3ee,#0e7490)] px-4 text-right text-[14px] font-semibold text-slate-950 shadow-[inset_0_1px_rgba(255,255,255,0.22),0_5px_18px_rgba(8,145,178,0.35)] transition hover:-translate-y-0.5 hover:brightness-[1.12]"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="h-5 w-5 shrink-0"
              >
                <path d="M15 19v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M8.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM19 8v6M22 11h-6" />
              </svg>
              <span className="flex-1">ثبت نام</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenAuthForm('login')}
              data-testid="sidebar-login-btn"
              className={[
                'mt-1 flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-right text-sm font-bold text-slate-200 transition',
                glass
                  ? 'border-white/15 bg-white/[0.04] hover:bg-white/[0.1]'
                  : 'border-slate-700 hover:bg-[#232323]',
              ].join(' ')}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="h-5 w-5 shrink-0"
              >
                <path d="M10 17l5-5-5-5M15 12H3M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
              </svg>
              <span className="flex-1">ورود</span>
            </button>
          </>
        )}
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 px-2 pb-1 pt-2 text-[10px] text-slate-500">
          <Link href="/rules" className="transition hover:text-slate-300">
            قوانین
          </Link>
          <span aria-hidden="true">·</span>
          <Link href="/privacy" className="transition hover:text-slate-300">
            حریم خصوصی
          </Link>
          <span aria-hidden="true">·</span>
          <Link href="/contact" className="transition hover:text-slate-300">
            تماس
          </Link>
          <span aria-hidden="true">·</span>
          <Link href="/terms" className="transition hover:text-slate-300">
            بازگشت وجه
          </Link>
        </div>
      </div>
    </nav>
  )
}