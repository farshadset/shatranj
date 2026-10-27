import { PageRail } from '@/components/home/page-rail'
import { BotOpponentPicker } from '@/components/chess/bot-opponent-picker'

/**
 * The bot ladder, inside the same rail every other page sits in.
 *
 * `bot` rather than `game`: the rail lights the row the reader is on, and the game row
 * is lit while the home page's lobby is up. This page is reached from the rail rather
 * than being part of the lobby, so the row that sent them here is the one still lit.
 *
 * `PageRail` rather than the home page's own sidebar, for the reason its file comment
 * gives: the sections, the profile panels and the session all live on the home page, and
 * a second copy of that state here would be a second answer to "who is signed in" that
 * is only right until somebody changes the other one. The rail sends its choices to the
 * home page by name and lets that page answer.
 *
 * A `div` for the row rather than a `main`, because `BotOpponentPicker` is already the
 * page's landmark and the spec does not allow one `main` inside another.
 *
  * One background at every width, the site's own warm charcoal `#232323` — the same
  * ground the lobby's mobile page and the profile read on. It used to differ by
  * breakpoint — a lighter navy on a phone, a darker one above it — so the same page
  * was two shades depending on the window, and neither matched the home page it is
  * reached from.
  */
export default function BotPage() {
  return (
    <div className="flex min-h-screen flex-col bg-[#232323] text-slate-100 lg:flex-row">
      <PageRail activeDestinationId="bot" />
      <BotOpponentPicker />
    </div>
  )
}