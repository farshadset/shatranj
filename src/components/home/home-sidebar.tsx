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

import { useIsAdmin } from '@/lib/admin/client-flag'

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
   * of this one. Choosing them navigates; nothing is mounted here. The bot ladder and
   * the news feed both have their own screens, because both are somewhere to go rather
   * than a mode of playing.
   */
  tab: 'home' | 'puzzle' | 'news' | 'profile'
  panel?: 'friends' | 'notifications' | 'games'
  href?: string
  /**
   * Shown only to the administrator.
   *
   * Not a permission — the news pages and their API are closed by middleware whatever this
   * says, and nothing here could open them. This is so that the link is not drawn for
   * everyone else: a destination that is visible to all and leads nowhere for most of them
   * is worse than one that is not there. See `useIsAdmin` for what this actually reads.
   */
  adminOnly?: boolean
}

/**
 * In the order they are listed.
 *
 * An array rather than an object because the order is part of the design and an object
 * would make it depend on how the keys happened to be written.
 */
export const SIDEBAR_DESTINATIONS: SidebarDestination[] = [
  { id: 'game', label: 'بازی', tab: 'home' },
  { id: 'bot', label: 'بازی با ربات', tab: 'home', href: '/bot' },
  { id: 'puzzle', label: 'پازل', tab: 'puzzle' },
  { id: 'learn', label: 'آموزش', tab: 'home', href: '/learn' },
  { id: 'news', label: 'اخبار', tab: 'news', href: '/news', adminOnly: true },
  { id: 'sync', label: 'همگام سازی', tab: 'home', href: '/sync' },
  { id: 'friends', label: 'دوستان', tab: 'profile', panel: 'friends' },
  { id: 'games', label: 'بازی‌های من', tab: 'profile', panel: 'games' },
  { id: 'profile', label: 'پروفایل', tab: 'profile' },
  // Last, and last on purpose: it is the one destination that is about the site rather
  // than about playing, so it belongs below everything a player came here to do.
  { id: 'about', label: 'درباره ما', tab: 'home', href: '/about' },
]

/** The icons, keyed to match the destinations above. Drawn rather than imported. */
const DESTINATION_ICONS: Record<string, JSX.Element> = {
  // A rook, for playing.
  game: (
    <path
      d="M6 20h12M7 20v-3h10v3M6 17h12v-2H6v2ZM7 15v-4h10v4M8 11V9h1.5V6.5h1.5V9h2V6.5h1.5V9H16v2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  // A circled "i" for the page about the site itself.
  about: (
    <>
      <circle cx="12" cy="12" r="9" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 11v5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 7.5h.01" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  // A bot for the bot page: a rounded head over a wide chassis.
  bot: (
    <path
      d="M9.5 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM4.5 9h15v2h-15V9ZM7 11.5h1.5v4H7v-4ZM11 11.5h1.5v4H11v-4ZM15 11.5h1.5v4H15v-4ZM3 19.5h18V21H3v-1.5ZM9.5 11.5h5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  // A knight, for puzzles.
  puzzle: (
    <path
      d="M12 3.5c-1.6 0-2.4 1-2.9 2.2-.3.8-.8 1.2-1.6 1.6C6.3 7.9 5.5 8.8 5.5 10c0 .9.4 1.6 1.1 2.1-.5.6-.7 1.3-.7 2.1 0 1.5 1.2 2.6 2.7 2.6h1.2v3.7h4.4v-3.7h1.2c1.5 0 2.7-1.1 2.7-2.6 0-.8-.2-1.5-.7-2.1.7-.5 1.1-1.2 1.1-2.1 0-1.2-.8-2.1-2-2.7-.8-.4-1.3-.8-1.6-1.6-.5-1.2-1.3-2.2-2.9-2.2Z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  // An open book, for the lessons.
  learn: (
    <path
      d="M12 7c-1.8-1.4-3.9-2-6-1.8a.9.9 0 0 0-.9.9v11.2c0 .6.5 1 1 1 1.9-.2 3.9.4 5.9 1.8 2-1.4 4-2 5.9-1.8.5 0 1-.4 1-1V6.1a.9.9 0 0 0-.9-.9c-2.1-.2-4.2.4-6 1.8ZM12 7v12.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  // A newspaper, for news.
  news: (
    <path
      d="M4 5.5h12v13H5.5A1.5 1.5 0 0 1 4 17V5.5ZM16 9h2.5A1.5 1.5 0 0 1 20 10.5v6A1.5 1.5 0 0 1 18.5 18H16M7 9h6M7 12h6M7 15h4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  // Two arcs chasing each other, for sync.
  sync: (
    <path
      d="M20 11a8 8 0 0 0-13.66-5.66L4 8M4 13a8 8 0 0 0 13.66 5.66L20 16M4 4v4h4M20 20v-4h-4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  // Two figures, for friends.
  friends: (
    <path
      d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 19.5c0-2.5 2.7-4.5 6-4.5s6 2 6 4.5M16 11.5a2.5 2.5 0 1 0 0-5M17 15c2.4.3 4 1.9 4 3.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  // A clock with an arrow running back to it, for a history of games.
  games: (
    <path
      d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3.5 4.5V9H8M12 7.75V12l3 1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  // A card with a person on it, for profile.
  profile: (
    <path
      d="M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM8 9.5a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5ZM6 16c0-1.6 1.6-2.8 3.5-2.8S13 14.4 13 16M14.5 8.5h3M14.5 12h3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
}

/**
 * Which form the profile opens on.
 *
 * Declared here rather than imported because the sidebar names the two choices and the
 * page owns the type; duplicating a literal union is the only thing this component needs
 * from it, and importing across the boundary would couple the rail to the whole profile
 * view for the sake of two words.
 */
export type AuthFormMode = 'login' | 'register'

export interface HomeSidebarProps {
  /** The destination currently open, matched by id. */
  activeDestinationId: string
  /** Badges shown at the end of an item's row, such as pending friend requests. */
  friendsBadge?: number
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
  friendsBadge = 0,
  isAuthenticated = false,
  username = '',
  onOpenAuthForm,
  onLogout,
  onSelect,
}: HomeSidebarProps) {
  const isAdmin = useIsAdmin()
  const destinations = SIDEBAR_DESTINATIONS.filter(
    // No destination is admin-only any more. News used to be, which hid it from readers
    // as well as protecting it — and the thing that needed protecting is the desk, not
    // the stories. Publishing is a tick on the archive now, so the row is public and the
    // list a reader reaches shows only what somebody published.
    () => true,
  )

  return (
    <nav
      aria-label="ناوبری اصلی"
      data-testid="home-sidebar"
      className="sticky top-0 flex h-screen w-60 shrink-0 flex-col gap-1 border-l border-slate-800 bg-slate-950/60 px-3 py-5"
    >
      {destinations.map((destination) => {
        const isActive = destination.id === activeDestinationId
        const badge = destination.id === 'friends' ? friendsBadge : 0
        return (
          <button
            key={destination.id}
            type="button"
            onClick={() => onSelect(destination)}
            aria-current={isActive ? 'page' : undefined}
            data-testid={`sidebar-item-${destination.id}`}
            className={[
              'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-right text-sm font-bold transition',
              isActive
                ? 'bg-cyan-400 text-slate-950'
                : 'text-slate-200 hover:bg-slate-800/80',
            ].join(' ')}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
              className="h-5 w-5 shrink-0"
            >
              {DESTINATION_ICONS[destination.id]}
            </svg>
            <span className="flex-1">{destination.label}</span>
            {badge > 0 ? (
              <span
                data-testid="sidebar-friends-badge"
                className={[
                  'rounded-full px-1.5 py-0.5 text-xs font-bold tabular-nums',
                  isActive ? 'bg-slate-950 text-cyan-300' : 'bg-cyan-400 text-slate-950',
                ].join(' ')}
              >
                {badge}
              </span>
            ) : null}
          </button>
        )
      })}

      {/* Sits at the bottom of the rail rather than under the last item: these are
          about who is using the page, not about where they are in it. */}
      <div className="mt-auto border-t border-slate-800 pt-3" data-testid="sidebar-auth-block">
        {isAuthenticated ? (
          <>
            <p
              className="px-3 pb-2 text-xs text-slate-400"
              data-testid="sidebar-auth-username"
            >
              {username}
            </p>
            <button
              type="button"
              onClick={onLogout}
              data-testid="sidebar-logout-btn"
              className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-right text-sm font-bold text-slate-200 transition hover:bg-slate-800/80"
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
                <path d="M14 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-2M18 15l3-3-3-3M21 12H9" />
              </svg>
              <span className="flex-1">خروج</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => onOpenAuthForm('register')}
              data-testid="sidebar-signup-btn"
              className="flex w-full items-center gap-3 rounded-xl bg-cyan-400 px-3 py-3 text-right text-sm font-bold text-slate-950 transition hover:bg-cyan-300"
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
              className="mt-1 flex w-full items-center gap-3 rounded-xl border border-slate-700 px-3 py-3 text-right text-sm font-bold text-slate-200 transition hover:bg-slate-800/80"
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
      </div>
    </nav>
  )
}