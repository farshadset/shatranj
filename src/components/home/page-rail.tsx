"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import {
  HomeSidebar,
  SIDEBAR_DESTINATIONS,
  type SidebarDestination,
} from "@/components/home/home-sidebar";
import {
  MobileTabBar,
  type MobileBarVariant,
} from "@/components/home/mobile-tab-bar";
import { PROFILE_USERNAME_STORAGE_KEY } from "@/lib/profile/constants";
import { clearClientEntitlements } from "@/lib/plans/client-entitlements";
import {
  clearAllStoredSessions,
  writeStoredSession,
} from "@/lib/chess/session-storage";

/** The seat in a game, kept in the browser the same way the account is. */

/**
 * The navigation rail for a page that does not own the home page's state.
 *
 * The rail on the home page is fed by that page: it knows which section is open, who is
 * signed in and how many friends are online. A game in progress holds none of
 * that, and moving any of it here would mean the home page and a game disagreed about
 * who is signed in.
 *
 * So this one does not try to hold it either. It sends every choice to the home page as
 * a link and lets that page answer, which keeps one place where the sections and the
 * session actually live. The cost is that the rail cannot act in place: a tap leaves
 * the game, which is what the person tapping it asked for anyway.
 *
 * What it does keep is who is signed in, read from the same place the home page writes
 * it, so the rail does not offer to create an account to someone who already has one.
 */
/**
 * Where an attempted navigation wants to go. `href` is the address already resolved —
 * `destination.href` when the destination is a page of its own, `/?tab=` otherwise — so
 * a guard that allows the navigation does not have to rebuild it.
 */
export type NavigationGuardTarget = {
  id: string;
  href: string;
};

export function PageRail({
  /** The destination the rail should show as open on this page. */
  activeDestinationId,
  /** `glass` lets the page background show through the rail. */
  sidebarVariant = 'default',
  /** Friends currently online, for the badge. Zero when the page does not know. */
  friendsOnlineCount = 0,
  /** Asked before the rail navigates away; `false` keeps the reader on this page. */
  onNavigateAttempt,
  /** Set false on a page that carries its own top navigation instead. */
  showDesktopSidebar = true,
  /** Phone bar variant, for the one page whose bottom bar is its own. */
  mobileBarVariant = "default",
}: {
  activeDestinationId: string;
  sidebarVariant?: 'default' | 'glass';
  friendsOnlineCount?: number;
  onNavigateAttempt?: (
    target: NavigationGuardTarget,
  ) => Promise<boolean> | boolean;
  showDesktopSidebar?: boolean;
  mobileBarVariant?: MobileBarVariant;
}) {
  const router = useRouter();
  const [username, setUsername] = useState<string | null>(null);

  useEffect(() => {
    const read = () => {
      const stored =
        localStorage.getItem(PROFILE_USERNAME_STORAGE_KEY)?.trim() ?? "";
      setUsername(stored.length > 0 ? stored : null);
    };
    read();
    // The name is written by the home page, which is a different document, so a
    // `storage` event is the browser telling this one. The old two-second poll was
    // a worse version of the same fact: it kept reading for a change that has an
    // event, and it only stopped when the page was closed. Focus and visibility
    // remain as the safety net for a tab that was asleep when the write happened.
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === PROFILE_USERNAME_STORAGE_KEY) {
        read();
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") read();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const goToHome = useCallback(
    async (destination: SidebarDestination) => {
      const href = destination.href ?? `/?tab=${destination.id}`;
      // The ask happens before anything moves: a guard that answers no leaves
      // the reader exactly where they were.
      if (
        onNavigateAttempt &&
        !(await onNavigateAttempt({ id: destination.id, href }))
      ) {
        return;
      }
      // A destination that is its own page is not a section of the home page, so it is
      // not opened through `?tab=`: sending it there would land on whatever the home
      // page defaults to and look like the button did nothing.
      router.push(href);
    },
    [router, onNavigateAttempt],
  );

  /**
   * Signs out.
   *
   * The same thing the home page does: this session is kept in the browser and nowhere
   * else, so removing it here is the whole of it, and the home page reads the same keys
   * and will show the sign-in form next time it is opened.
   *
   * Both keys, because the home page clears both. It used to be only the name here,
   * which left a signed-out player still holding a seat in whatever game they had open —
   * the session the room page reads to decide whose board it is drawing. Signing out from
   * a page that is not the home page should leave the same machine as signing out from
   * the home page does.
   */
  /* The destinations already carry the footer tab they belong under, so the bar does not
   * need a second, disagreeing map. A page with no destination of its own — a game in
   * progress — lights nothing, which is truer than lighting "home" on it. The bell is
   * the one footer action with a mobile equivalent (the profile tab); settings and
   * support are pages of their own, and lighting «خانه» on them would be a lie. */
  const activeTabForDestination =
    activeDestinationId === "notifications"
      ? "profile"
      : SIDEBAR_DESTINATIONS.find((item) => item.id === activeDestinationId)?.tab ?? "";

  const signOut = useCallback(() => {
    clearClientEntitlements();
    localStorage.removeItem(PROFILE_USERNAME_STORAGE_KEY);
    clearAllStoredSessions();
    setUsername(null);
  }, []);

  return (
    <>
      {/* `lg:contents` so the rail stays a direct flex child of `main` and its `w-60`
       * is still the width it claims to be, while being out of the way entirely on a
       * phone — where the bar below is the navigation instead. */}
      {showDesktopSidebar ? (
        <div className="hidden lg:contents">
          <HomeSidebar
            activeDestinationId={activeDestinationId}
            variant={sidebarVariant}
            friendsOnlineCount={friendsOnlineCount}
            isAuthenticated={username !== null}
            username={username ?? ""}
            onOpenAuthForm={(mode) =>
              router.push(mode === "register" ? "/signup" : "/login")
            }
            onLogout={signOut}
            onSelect={goToHome}
          />
        </div>
      ) : null}
      <MobileTabBar
        activeTab={activeTabForDestination}
        onNavigateAttempt={onNavigateAttempt}
        variant={mobileBarVariant}
      />
    </>
  );
}

export { SIDEBAR_DESTINATIONS };
