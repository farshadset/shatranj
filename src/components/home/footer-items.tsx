"use client";

import { useMemo } from "react";

import { useIsAdmin } from "@/lib/admin/client-flag";

/**
 * The phone bar's tabs and the drawings beside them.
 *
 * Out of the home page so the bar can be drawn on every screen rather than only the one
 * it was written into, and so the four icon measurements — which are properties of the
 * files, not of the layout — have one home instead of one per screen that draws a bar.
 */

export type FooterTab = "home" | "profile" | "puzzle" | "news";

export interface FooterItem {
  id: FooterTab;
  label: string;
}

export const FOOTER_ITEMS: FooterItem[] = [
  { id: "home", label: "خانه" },
  { id: "profile", label: "پروفایل" },
  { id: "puzzle", label: "پازل" },
  { id: "news", label: "اخبار" },
];


/**
 * The one tab only the administrator is shown.
 *
 * Named rather than hard-coded into the filter so the phone bar and the desktop rail are
 * obviously drawing from the same rule — the rail says `adminOnly` on its destination,
 * and this is the phone bar's way of saying the same thing.
 *
 * Now null. Publishing used to sit behind this, which meant a reader could not reach a
 * published story at all — the tab was hidden from them and the page was behind the
 * sign-in form. Publishing is now a filter on the archive rather than a wall around it:
 * every tab is public, `/news` shows only what an administrator has ticked, and the desk
 * that ticks them is the guarded thing. Kept as a name rather than deleted because a
 * filter on a list of four is the place a fifth tab would come from.
 */
export const ADMIN_FOOTER_TAB: FooterTab | null = null;

/**
 * The drawn icon for each tab, in `public/icons/nav`.
 *
 * Applied as a mask rather than shown as an image, because the bar has two states that
 * need two colours: the chosen tab is dark text on a bright cyan fill, and the rest are
 * pale text on a dark fill. A pale icon would vanish on the cyan one. Masked, each icon
 * is painted in the colour of the text beside it and needs no second asset.
 */
/**
 * How far a chosen tab's label is allowed to open.
 *
 * Wide enough for the longest label in `FOOTER_ITEMS` at the size the bar renders it,
 * with room to spare, so no label is ever cut. The button settles at whatever width its
 * own text needs rather than at this number, so a short label does not open as far as a
 * long one.
 */
export const LABEL_OPEN_WIDTH_PX = 120;

/** The width each icon is drawn at, in pixels. */
export const FOOTER_ICON_SIZE = 32;

/**
 * The drawings, as the image model produced them.
 *
 * The files are used exactly as given: 720x1080 canvases with the icon sitting in the
 * middle and empty space around it. Shown at its own size the drawing would be a fifth
 * of the space allowed for it, so each canvas is scaled up until the drawn part spans
 * `FOOTER_ICON_SIZE`.
 *
 * `drawnPx` is the larger side of the drawing measured on the canvas it was found on —
 * taken from the files rather than guessed — and the scale is the canvas width over it.
 * The margin is transparent and is clipped by the box the icon is fitted to, so what
 * shows is the drawing itself.
 *
 * One number to change if the size does not suit: the four measurements below are
 * properties of the files, not of the layout.
 */
export const NAV_ICON_CANVAS_WIDTH = 720;
export const FOOTER_ICONS: Record<FooterTab, { src: string; drawnPx: number }> = {
  home: { src: "/icons/nav/home.png", drawnPx: 347 },
  profile: { src: "/icons/nav/profile.png", drawnPx: 273 },
  puzzle: { src: "/icons/nav/puzzle.png", drawnPx: 307 },
  news: { src: "/icons/nav/news.png", drawnPx: 352 },
};

/** The canvas width at which a drawing spans `FOOTER_ICON_SIZE`. */
export function footerIconCanvasWidth(drawnPx: number): number {
  return (NAV_ICON_CANVAS_WIDTH / drawnPx) * FOOTER_ICON_SIZE;
}

/** The tabs the administrator is not shown. One rule, read the same way as the rail's. */
export function useAdminFooterItems(): FooterItem[] {
  const isAdmin = useIsAdmin();
  return useMemo(
    () => FOOTER_ITEMS.filter((item) => item.id !== ADMIN_FOOTER_TAB || isAdmin),
    [isAdmin],
  );
}
