import { useEffect, useState } from 'react'

/**
 * The `desktop` breakpoint from the Tailwind config.
 *
 * Named rather than repeated as a literal because the sidebar and this hook have to
 * agree about where "desktop" begins, and a 1024 written in one file and 1023 in the
 * other would show the sidebar and the footer at the same time on exactly one width.
 */
export const DESKTOP_BREAKPOINT_PX = 1024

/**
 * Whether the viewport is wide enough to be treated as a desktop.
 *
 * Only for decisions that are not layout. Layout is left to CSS on purpose: this hook
 * answers the question after hydration, and the server has no viewport to ask about, so
 * anything built on it painted one layout first and rebuilt itself once — the reader saw
 * the phone shell on a desktop and then watched it turn into the desktop one. The
 * `lg:` breakpoint has the same answer before the first pixel and costs nothing, so the
 * sidebar, the bottom bar and the two lobby layouts are all decided that way now.
 *
 * What is left here is work that has no visible layout to get wrong, such as whether to
 * start polling a list nobody on this screen can see.
 *
 * A media query rather than `window.innerWidth`, because the query is the same source of
 * truth CSS uses: a scrollbar or a zoom level cannot make the two disagree about which
 * layout is in effect. `DESKTOP_BREAKPOINT_PX` is also Tailwind's own `lg`, which is
 * what keeps the two from disagreeing by a pixel at one width.
 */
export function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(false)

  useEffect(() => {
    const query = window.matchMedia(`(min-width: ${DESKTOP_BREAKPOINT_PX}px)`)

    // Read once as well as subscribing: a media query listener does not fire for the
    // state it is already in, so subscribing alone leaves the value false forever when
    // the page was loaded at desktop width and never resized.
    const sync = () => setIsDesktop(query.matches)
    sync()

    // `addEventListener` on the query rather than the deprecated `addListener`, which
    // is absent from the TypeScript type for MediaQueryList in recent lib versions.
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])

  return isDesktop
}