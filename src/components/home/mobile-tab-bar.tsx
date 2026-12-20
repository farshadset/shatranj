"use client";

import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";

import {
  FOOTER_ICON_SIZE,
  footerIconCanvasWidth,
  LABEL_OPEN_WIDTH_PX,
  NAV_ICON_CANVAS_WIDTH,
  FOOTER_ICONS,
  useAdminFooterItems,
} from "@/components/home/footer-items";
import {
  SIDEBAR_DESTINATIONS,
} from "@/components/home/home-sidebar";
import type { FooterTab } from "@/components/home/footer-items";
import type { NavigationGuardTarget } from "@/components/home/page-rail";

type NavigationAttempt = (
  target: NavigationGuardTarget,
) => Promise<boolean> | boolean;

/**
 * What the phone bar hides behind «بیشتر».
 *
 * The rail's destinations that are pages of their own and are not already a
 * footer tab. Kept here rather than derived from `SIDEBAR_DESTINATIONS`
 * because the bar shows a chosen subset: clubs and the legal pages are not in
 * this sheet, and deriving would silently add them the day the rail grows.
 */
interface MoreItem {
  id: string;
  label: string;
  href: string;
  icon?: string;
}

const MORE_ITEMS: MoreItem[] = [
  {
    id: "classroom",
    label: "کلاس درس",
    href: "/classroom",
    icon: "/icons/nav/learn.png",
  },
  {
    id: "arena",
    label: "آرنا",
    href: "/arena",
    icon: "/icons/nav/arena.svg",
  },
  {
    id: "club",
    label: "کلاب",
    href: "/club",
    icon: "/icons/nav/club.svg",
  },
  {
    id: "pricing",
    label: "قیمت",
    href: "/pricing",
    icon: "/icons/nav/pricing.png",
  },
  { id: "rules", label: "قوانین", href: "/rules" },
  {
    id: "about",
    label: "درباره ما",
    href: "/about",
    icon: "/icons/nav/about.png",
  },
];

/**
 * The clubs page's own bar.
 *
 * Three drawings instead of the four tabs, because the page is the war and its
 * navigation is not the site's navigation. The destinations are not chosen yet,
 * so the buttons deliberately do nothing; the labels are placeholders for the
 * same reason and only give screen readers something to say.
 */
export type MobileBarVariant = "default" | "clubs";

const CLUB_BAR_ITEMS = [
  {
    id: "clubs",
    label: "باشگاه‌ها",
    src: "/icons/nav/clubs-1.png",
    transform: "translate(-26.82px, -20px) scale(1.284)",
  },
  {
    id: "ranks",
    label: "رتبه‌بندی باشگاه‌ها",
    src: "/icons/nav/clubs-3.png",
    transform: "translate(-15.75px, -41px) scale(1.844)",
  },
  {
    id: "war",
    label: "جنگ باشگاه‌ها",
    src: "/icons/nav/clubs-2.png",
    transform: "translate(16px, -20px) scale(1.284)",
  },
];

/**
 * The phone's bottom bar.
 *
 * A component of its own rather than part of the home page, because the home page was the
 * only place it existed and every other page had none. A player who opened a game from
 * the bar and then wanted the puzzle page had to go back first, which makes the bar look
 * like it belongs to one screen rather than to the site.
 *
 * It still asks the home page where to go, the same way `PageRail` does: the sections and
 * the session live there, and a second copy of that state is a second thing to disagree
 * about. Everything it needs is handed in.
 *
 * Hidden from `lg` up, where the rail down the side is the navigation and two bars would
 * be one too many.
 *
 * `order-last` because the pages that carry a rail render this component first, as part of
 * the rail, while their content comes after it. In a flex column that would pin the bar to
 * the top of a long page — `mt-auto` has no free space to absorb when the page scrolls — so
 * the order is what actually puts it at the bottom.
 */
export function MobileTabBar({
  activeTab,
  onSelect,
  onNavigateAttempt,
  variant = "default",
}: {
  /** Which tab is lit. A string rather than the union so a page can pass what it was
   *  handed, and optional so a page with no tab of its own can pass nothing. */
  activeTab?: FooterTab | string;
  /**
   * Where a chosen tab goes, for a page that is already mounted and holds the state
   * itself.
   *
   * `HomeShell` passes its own `goToDestination`, which is the same one the rail uses.
   * That is what makes the two halves of the navigation agree: the rail switched
   * sections by setting the shell's own state, and this bar used to switch them by
   * `router.push` instead. A push to the same page with a new query is a soft
   * navigation — the component is not unmounted and remounted, so the shell's effect
   * that reads `?tab=` (which runs once, on mount) never ran again. The address
   * changed and nothing else did: the pill stayed lit on the old tab and the section
   * never appeared.
   *
   * Optional because most pages draw this bar without owning a section to switch, and
   * those still want a tap to work. Without it the bar falls back to navigating, which
   * is right on a page that is entirely its own thing and wrong on one that is not.
   */
  onSelect?: (tab: FooterTab) => void;
  /** Imports the same ask-the-page-first hook the rail carries, so a phone tap is
   *  held to the same "the game asks before it lets you go" rule the desktop rail is. */
  onNavigateAttempt?: NavigationAttempt;
  /**
   * `clubs` swaps the whole tab row — and the «بیشتر» sheet — for the clubs page's
   * three drawings. A variant rather than a page-local bar so the chrome (the dark
   * rounded bar, its safe-area padding, its `lg:hidden`) stays one component and the
   * two cannot drift apart.
   */
  variant?: MobileBarVariant;
}) {
  const router = useRouter();
  const items = useAdminFooterItems();
  const activeTabId = (activeTab ?? "") as FooterTab;
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = MORE_ITEMS.some((entry) => entry.id === activeTabId);

  const openMoreItem = async (item: MoreItem) => {
    if (
      onNavigateAttempt &&
      !(await onNavigateAttempt({ id: item.id, href: item.href }))
    ) {
      return;
    }
    setMoreOpen(false);
    router.push(item.href);
  };

  return (
    <footer className="sticky bottom-0 z-20 order-last mt-auto w-full pb-[env(safe-area-inset-bottom)] pt-0 lg:hidden">
      {variant === "clubs" ? (
        <div className="rounded-t-[26px] border-x border-t border-white/[0.07] bg-[#141414] px-3 pb-2.5 pt-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-2xl">
          <nav
            aria-label="ناوبری باشگاه‌ها"
            className="mx-auto flex w-full max-w-md items-center justify-around gap-6"
          >
            {CLUB_BAR_ITEMS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                aria-label={entry.label}
                data-testid={`club-bar-${entry.id}`}
                className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full transition-transform duration-200 active:scale-95"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={entry.src}
                  alt=""
                  draggable={false}
                  style={{ transform: entry.transform, transformOrigin: "top left" }}
                  className="h-12 w-auto max-w-full object-contain drop-shadow-[0_2px_4px_rgba(0,0,0,0.45)]"
                />
              </button>
            ))}
          </nav>
        </div>
      ) : (
        <>
      {/* Dims and blurs the page behind the sheet. Drawn before the bar, so the
          bar itself stays crisp and uncovered. */}
      <button
        type="button"
        aria-label="بستن"
        onClick={() => setMoreOpen(false)}
        tabIndex={moreOpen ? undefined : -1}
        className={[
          "fixed inset-0 transition-opacity duration-300",
          moreOpen ? "opacity-100" : "pointer-events-none opacity-0",
        ].join(" ")}
        style={{ background: "rgba(0,0,0,0.45)", backdropFilter: "blur(4px)" }}
      />
      {/* Absolute above the bar rather than in the flow: opening the sheet must
          not move the page content around. */}
      <div
        id="footer-more-sheet"
        data-testid="footer-more-sheet"
        aria-hidden={!moreOpen}
        className={[
          "absolute inset-x-0 bottom-full origin-bottom transition-all duration-300",
          "ease-[cubic-bezier(0.34,1.2,0.64,1)]",
          moreOpen
            ? "translate-y-0 opacity-100"
            : "pointer-events-none translate-y-3 opacity-0",
        ].join(" ")}
      >
        <div className="rounded-t-[26px] border-x border-t border-white/[0.07] bg-[#141414] px-3 pb-2 pt-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-2xl">
          <div className="mt-1 flex items-center justify-end px-0">
            <button
              type="button"
              onClick={() => setMoreOpen(false)}
              tabIndex={moreOpen ? undefined : -1}
              aria-label="بستن"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.07] text-slate-400 transition hover:bg-white/[0.13] hover:text-slate-200"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                aria-hidden="true"
                className="h-4 w-4"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div className="space-y-0.5">
            {MORE_ITEMS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => void openMoreItem(entry)}
                tabIndex={moreOpen ? undefined : -1}
                data-testid={`footer-more-${entry.id}`}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-right text-sm font-bold text-slate-200 transition hover:bg-[#232323]"
              >
                {entry.icon ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={entry.icon}
                    alt=""
                    className="h-14 w-14 shrink-0 object-contain"
                  />
                ) : (
                  <span aria-hidden="true" className="h-14 w-14 shrink-0" />
                )}
                <span className="flex-1">{entry.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <div
        className={[
          // One background everywhere, as the bar itself asked for: a component that
          // looks different from page to page is not chrome but a different bar, and
          // the reader learns the navigation by its colour.
          moreOpen
            ? "rounded-none border-x border-t border-white/[0.07] px-3 pb-2.5 pt-2.5"
            : "rounded-t-[26px] border-x border-t border-white/[0.07] px-3 pb-2.5 pt-2.5",
          // No cast shadow. The bar sits against the page rather than floating over it,
          // and the dark blur that used to sit above it read on a dark game page as a
          // band of black rather than as depth. The 1px inset line stays: that is the
          // top edge catching the light, not a shadow.
          "shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-2xl",
          "bg-[#141414]",
        ].join(" ")}
      >
{/* A row rather than a grid: only the chosen tab widens, and four equal columns
            would either clip the label or leave the widened row hanging outside its
            column. Centred as a group so the row grows towards the middle rather
            than pushing everything to one side.

            `min-w-0` on the nav, so the four pills are allowed to be narrower than
            their own labels rather than pushing the page sideways. The pills keep
            `shrink-0`, so what gives way first is the gap and then the label
            inside each pill, and the row stops being a horizontal scrollbar on a
            screen under about 220px — where it used to hang off the right edge and
            scroll the whole page with it. */}
        <nav className="mx-auto flex w-full min-w-0 max-w-md items-center justify-center gap-1.5">
          {items.map((item) => {
            // While «بیشتر» is open it is the only widened pill: the tab that was
            // open before folds back to its icon, so the row never shows two labels.
            const isActive = item.id === activeTabId && !moreOpen;
            return (
              <Fragment key={item.id}>
              <button
                key={item.id}
                type="button"
                onClick={async () => {
                  setMoreOpen(false);
                  // A page that owns its own sections says where to go; everything else
                  // is a page of its own, so a navigation is the whole of it.
                  if (onSelect) {
                    onSelect(item.id);
                    return;
                  }
                  // A tab that is its own page is opened directly; the rest are a section
                  // of the home page and are opened through `?tab=`, the same way the
                  // rail opens them.
                  const destination = SIDEBAR_DESTINATIONS.find(
                    (candidate) =>
                      candidate.tab === item.id && !candidate.panel,
                  );
                  const href = destination?.href ?? `/?tab=${item.id}`;
                  // The room's ask-before-you-leave hook, when the page has given
                  // one. A no keeps the reader on this page, which is exactly
                  // what the tap then did — nothing.
                  if (
                    onNavigateAttempt &&
                    !(await onNavigateAttempt({ id: item.id, href }))
                  ) {
                    return;
                  }
                  router.push(href);
                }}
                data-testid={`footer-tab-${item.id}`}
                aria-current={isActive ? "page" : undefined}
                className={[
                  "relative flex h-10 shrink items-center justify-center overflow-hidden rounded-full sm:shrink-0",
                  "text-sm font-bold backdrop-blur-xl",
                  // The last part overshoots slightly on the way to its size and settles
                  // back, which is what makes the row feel like it has weight rather
                  // than sliding on a rail.
                  "duration-[450ms] ease-[cubic-bezier(0.34,1.36,0.64,1)]",
                  // The chosen tab keeps its steel-blue base (#364B55) across the top
                  // and melts into the site's own sky blue at the bottom, with the
                  // sky border and the sky glow that the bar first shipped with —
                  // blue enough to carry the site's accent, and grounded enough to
                  // read as the same chrome. Both states carry a border so that
                  // choosing a tab does not change the pill's size.
                  isActive
                    ? "border border-sky-300/25 bg-gradient-to-b from-[#364B55] to-sky-400/25 px-3.5 text-sky-50 shadow-[0_2px_12px_-6px_rgba(56,189,248,0.35)]"
                    : "border border-white/10 bg-white/[0.07] px-2.5 text-slate-200 hover:bg-white/[0.13]",
                ].join(" ")}
              >
                {/* A highlight along the top edge and a shade along the bottom, which is
                  what reads as a raised pane of glass rather than a tinted rectangle. */}
                <span
                  aria-hidden="true"
                  className={[
                    "pointer-events-none absolute inset-x-0 top-0 h-1/2 transition-opacity duration-300",
                    isActive ? "opacity-20" : "opacity-50",
                  ].join(" ")}
                  style={{
                    background:
                      "linear-gradient(to bottom, rgba(255,255,255,0.55), rgba(255,255,255,0))",
                  }}
                />
                {/* The image itself rather than a mask over it. A mask throws away
                  everything but the alpha channel, which is what flattened these
                  drawings: the gradient across each surface and the shadow under it
                  are colour, not shape, and a mask paints over them. Shown as drawn,
                  the chosen tab needs its icon darkened, since the drawing is pale
                  grey and the chosen button is bright cyan. Inverting only the chosen
                  one keeps the shading and turns the pale grey dark enough to read,
                  rather than flattening it to a silhouette. */}
                {/* The label comes before the icon, so on a right-to-left page the text
                  sits at the right and the drawing follows it to the left. */}
                <span
                  data-testid={`footer-tab-${item.id}-label`}
                  className={[
                    "transition-all duration-[450ms]",
                    "ease-[cubic-bezier(0.34,1.36,0.64,1)]",
                    // The label is one line where it can be and is allowed to wrap to
                    // two where it cannot. `whitespace-nowrap` was what held the row
                    // open: four pills that refuse to shorten are wider than a 200px
                    // screen, and the bar hung off the right edge and scrolled the page
                    // sideways with it. Below `sm` the pill is also a fixed 2.5rem
                    // square, so a wrapped label has room inside it rather than beside.
                    "min-w-0 whitespace-normal sm:whitespace-nowrap",
                    isActive
                      ? "translate-y-0 opacity-100"
                      : "translate-y-1 opacity-0",
                  ].join(" ")}
                  // Four, not eight. The drawings do not fill the box they are placed
                  // in, so what sits between the label and the icon is this margin plus
                  // that built-in air on both sides of the drawing, and at eight the
                  // pair read as two separate things sitting in the same pill.
                  style={{
                    maxWidth: isActive ? LABEL_OPEN_WIDTH_PX : 0,
                    marginInlineEnd: isActive ? 4 : 0,
                  }}
                >
                  {item.label}
                </span>
                <span
                  aria-hidden="true"
                  data-testid={`footer-tab-${item.id}-icon`}
                  style={{
                    width: FOOTER_ICON_SIZE,
                    height: FOOTER_ICON_SIZE,
                  }}
                  className={[
                    "relative block shrink-0 overflow-hidden transition-transform duration-[450ms]",
                    "ease-[cubic-bezier(0.34,1.36,0.64,1)]",
                    isActive ? "scale-110" : "scale-100",
                  ].join(" ")}
                >
                  <img
                    src={FOOTER_ICONS[item.id].src}
                    alt=""
                    width={footerIconCanvasWidth(
                      FOOTER_ICONS[item.id].drawnPx,
                    )}
                    height={
                      footerIconCanvasWidth(FOOTER_ICONS[item.id].drawnPx) *
                      1.5
                    }
                    style={{
                      position: "absolute",
                      left: "50%",
                      top: "50%",
                      transform: "translate(-50%, -50%)",
                      // Left as drawn on both states now. The chosen pill is a soft
                      // blue rather than a bright cyan, so the pale drawing reads on it
                      // directly — inverting it to fight the old fill would leave a dark
                      // shape on a dark blue.
                    }}
                  />
                </span>
              </button>
              {item.id === "home" ? (
                <button
                  type="button"
                  onClick={() => setMoreOpen((value) => !value)}
                  aria-expanded={moreOpen}
                  aria-haspopup="dialog"
                  data-testid="footer-tab-more"
                  className={[
                    // `order-first` because the row is right-to-left: the first
                    // element is the rightmost one, and «بیشتر» belongs on the
                    // right edge, before «خانه».
                    "order-first relative flex h-10 shrink items-center justify-center overflow-hidden rounded-full sm:shrink-0",
                    "text-sm font-bold backdrop-blur-xl",
                    "duration-[450ms] ease-[cubic-bezier(0.34,1.36,0.64,1)]",
                    moreOpen || moreActive
                      ? "border border-sky-300/25 bg-gradient-to-b from-[#364B55] to-sky-400/25 px-3.5 text-sky-50 shadow-[0_2px_12px_-6px_rgba(56,189,248,0.35)]"
                      : "border border-white/10 bg-white/[0.07] px-2.5 text-slate-200 hover:bg-white/[0.13]",
                  ].join(" ")}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-1/2 opacity-30"
                    style={{
                      background:
                        "linear-gradient(to bottom, rgba(255,255,255,0.55), rgba(255,255,255,0))",
                    }}
                  />
                  <span
                    className={[
                      "min-w-0 whitespace-nowrap transition-all duration-[450ms]",
                      "ease-[cubic-bezier(0.34,1.36,0.64,1)]",
                      moreOpen ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0",
                    ].join(" ")}
                    style={{
                      maxWidth: moreOpen ? LABEL_OPEN_WIDTH_PX : 0,
                      marginInlineEnd: moreOpen ? 4 : 0,
                    }}
                  >
                    بیشتر
                  </span>
                  <span
                    aria-hidden="true"
                    className="relative block shrink-0"
                    style={{ width: FOOTER_ICON_SIZE, height: FOOTER_ICON_SIZE }}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      className="h-full w-full p-1.5"
                    >
                      <path d="M4 7h16M4 12h16M4 17h16" />
                    </svg>
                  </span>
                </button>
              ) : null}
              </Fragment>
            );
          })}
        </nav>
      </div>
        </>
      )}
    </footer>
  );
}
