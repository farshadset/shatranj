/**
 * Shared by the two swipe surfaces (home→clubs and clubs→home).
 *
 * The flag tells the home page that it was just revealed by a rightward drag on
 * the clubs page, so it can play the matching entrance instead of appearing
 * instantly. Session storage rather than a query parameter: the address should
 * stay `/`, and the flag is about one transition, not about the page.
 */
export const SWIPE_ENTER_LEFT_FLAG = 'chillichess:swipe-enter-left'

/** The settle curve both directions use: fast start, long soft landing. */
export const SWIPE_SETTLE_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)'
