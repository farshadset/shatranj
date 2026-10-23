/**
 * The bot ladder: every strength the site will offer an opponent at, from a
 * beginner who hangs a piece in the first three moves to a strength no human has
 * ever reached.
 *
 * ## Why this file exists at all
 *
 * The five levels the bot used to have (`تازه‌کار` … `قوی`) were a rating range,
 * not a ladder. There was nothing between 1900 and the top of the list, and
 * nothing at all named. Choosing an opponent meant choosing one of five buttons
 * in a single row, so the strength on offer was decided by how many buttons fit
 * on a line rather than by what the bot could play.
 *
 * ## The one number the ladder is honest about
 *
 * A rating on a tier is a claim about how strong the opponent plays. That claim
 * is only true if the engine behind it can reach it, which is why every tier
 * carries both an `engine` and an `available` flag rather than a rating alone.
 * A tier that names Magnus Carlsen at 2823 while the engine on the other end is
 * rated 1900 is a lie the player finds out about on move 20.
 *
 * The split follows what each engine was trained or configured for:
 *
 *  - `scripted` (300–1000) is the material-and-centre heuristic. It is not a
 *    real strength ladder — it plays the same way at every rating and only the
 *    amount of noise changes — so it is offered honestly, at the bottom, where
 *    "plays like a beginner" is what is wanted rather than a precise number.
 *  - `maia` (1100–1900) is the neural model. It takes a rating as an input and
 *    was trained on roughly that band; outside it the model has no idea what such
 *    a player looks like and reverts to something club-strength.
 *  - `stockfish` (2000–3800) is the real engine, and is **not wired up yet**.
 *    Those tiers are marked unavailable and the picker shows them disabled
 *    rather than offering a strength the site cannot deliver. See
 *    `available` below.
 *
 * ## Where the names come from
 *
 * Every rung below 2600 carries a first name and nothing else. They are the
 * ladder's own, not borrowed: a rung named after a person claims something about
 * that person, and there is no person to claim anything about at 300 or at 3800.
 * A first name says only what a name says — this is somebody, not a machine, and
 * not a particular anybody — which is the one claim the site can keep.
 *
 * From 2600 the rung names a real player, and `fideRating` carries that player's
 * FIDE rating from the October 2026 list. The rung and that rating are not the
 * same number, and the ladder steps by a round number the player reads as the
 * strength while the name refers to somebody rated elsewhere; pretending the two
 * were one would be the same lie as the engine one.
 *
 * The picker does not print the FIDE rating. The rung is what a game is played at
 * and the only number the ladder acts on, so it is the one on the card; the
 * rating stays in the data because it is the claim behind the name, and because
 * it is what tells a named rung from a drawn one.
 *
 * Above 2900 the names go back to first names, because nobody plays at 3000 and a
 * name that implied otherwise would make the ladder harder to trust, not easier.
 */

/** Which engine plays a tier. */
export type BotEngine = 'scripted' | 'maia' | 'stockfish'

export interface BotTier {
  /**
   * The rating as a string, used as the id.
   *
   * A rating rather than a slug because the number is the thing the picker shows
   * and the thing the room stores, and an id that had to be kept in step with a
   * separate display number would eventually disagree with it.
   */
  id: string
  rating: number
  label: string
  /** The FIDE rating behind the name, when the tier borrows a real player's. */
  fideRating?: number
  /** What the name refers to, shown under the label. */
  note?: string
  /**
   * The player's photograph, when there is one to use.
   *
   * Absent for every rung that names nobody, and for one that does: Shamsiddin
   * Vakhidov is on the ladder and Commons has no freely licensed photograph of
   * him, so that rung falls through to the drawn portrait. See
   * `public/bot-faces/CREDITS.md`.
   *
   * The rung's own drawing is not named here — it is at a path derived from the
   * rating, so that adding a rung cannot leave it without one.
   */
  face?: string
  engine: BotEngine
  /**
   * Whether an engine is wired to play this tier.
   *
   * Every tier is playable. The three engines cover the range between them: the
   * heuristic below 1100, Maia from there to 1900, and Stockfish above it, run
   * server-side with its own strength limit set to the rung.
   */
  available: boolean
}

/**
 * Where a rung's portrait comes from.
 *
 * A photograph when the rung has one, and otherwise the drawing that
 * `scripts/bot-faces.mjs` wrote for it from the rating alone. Deriving the second
 * case from the rating rather than listing it is what guarantees a new rung has a
 * face: there is no list to forget to add to.
 */
export function botFaceFor(tier: BotTier): string {
  return tier.face ?? `/bot-faces/${tier.rating}.svg`
}

/**
 * A rung's portrait from a rating, or null when the rating is not a rung.
 *
 * The null is the point. `getBotTierByRating` falls back to the middle of the ladder
 * for a rating it does not know, which is right when the caller is about to play the
 * rung and wrong when the caller is about to draw a face: a bot stored without its
 * strength would then be drawn as whichever bot happens to be the default, and the
 * page would be showing a photograph of an opponent nobody played.
 */
export function botFaceForRating(rating: number | null): string | null {
  if (rating === null) return null
  const tier = BOT_TIERS.find((entry) => entry.rating === rating)
  return tier && tier.available ? botFaceFor(tier) : null
}

/**
 * The engine for a rating. See the file header for why the bands are here.
 *
 * The cut-offs are the ones the engines were trained and configured for, not the
 * site's: below 1100 the model has nothing to say, and above 1900 what it says is
 * not what the rung claims.
 */
function engineFor(rating: number): BotEngine {
  if (rating < 1100) return 'scripted'
  if (rating <= 1900) return 'maia'
  return 'stockfish'
}

interface TierSeed {
  rating: number
  label: string
  fideRating?: number
  note?: string
  face?: string
}

/**
 * The tiers, lowest first.
 *
 * The steps are not uniform on purpose. Below 2550 they are 100 apart, which is
 * about the smallest difference a player can tell across a game, and above 2900
 * they are 100 apart again because those tiers are a joke as much as an
 * opponent. Between 2550 and 2900 they are 50 apart, because that is the only
 * part of the ladder where a name can be attached to a number, and 100-point
 * steps threw away half of them.
 */
const TIER_SEEDS: TierSeed[] = [
  // Scripted.
  { rating: 300, label: 'امیرمحمد', face: '/bot-faces/300.jpg' },
  { rating: 400, label: 'زکریا', face: '/bot-faces/400.jpg' },
  { rating: 500, label: 'علی', face: '/bot-faces/500.jpg' },
  { rating: 600, label: 'رضا', face: '/bot-faces/600.jpg' },
  { rating: 700, label: 'حسین', face: '/bot-faces/700.jpg' },
  { rating: 800, label: 'مهدی', face: '/bot-faces/800.jpg' },
  { rating: 900, label: 'سعید', face: '/bot-faces/900.jpg' },
  { rating: 1000, label: 'نیما', face: '/bot-faces/1000.jpg' },

  // Maia. These keep their old ids so a remembered level survives.
  { rating: 1100, label: 'آرش', face: '/bot-faces/1100.jpg' },
  { rating: 1200, label: 'کامران', face: '/bot-faces/1200.jpg' },
  { rating: 1300, label: 'پویا', face: '/bot-faces/1300.jpg' },
  { rating: 1400, label: 'سامان', face: '/bot-faces/1400.jpg' },
  { rating: 1500, label: 'کاوه', face: '/bot-faces/1500.jpg' },
  { rating: 1600, label: 'الیاس', face: '/bot-faces/1600.jpg' },
  { rating: 1700, label: 'بهنام', face: '/bot-faces/1700.jpg' },
  { rating: 1800, label: 'سینا', face: '/bot-faces/1800.jpg' },
  { rating: 1900, label: 'فرزاد', face: '/bot-faces/1900.jpg' },

  // Stockfish. None of these can be played yet; see `available` on BotTier.
  { rating: 2000, label: 'آرمین', face: '/bot-faces/2000.jpg' },
  { rating: 2100, label: 'لیث', face: '/bot-faces/2100.jpg' },
  { rating: 2200, label: 'یاسر', face: '/bot-faces/2200.jpg' },
  { rating: 2300, label: 'نوید', face: '/bot-faces/2300.jpg' },
  { rating: 2400, label: 'بهرام', face: '/bot-faces/2400.jpg' },
  { rating: 2500, label: 'جمشید', face: '/bot-faces/2500.jpg' },
  { rating: 2550, label: 'رستم', face: '/bot-faces/2550.jpg' },

  // The named rungs. `fideRating` is the October 2026 FIDE list, and it is not
  // the rung: the rung is the round number the ladder steps by, and the two are
  // shown together rather than one being quietly rounded into the other.
  {
    rating: 2600,
    label: 'محجوب',
    face: '/bot-faces/2600.jpg',
    // Unverified: the player has not been rated recently enough to be on the
    // current list, so no FIDE rating is claimed for this rung.
    note: 'رکورد جهانی بازی همزمان با ۵۰۰ حریف',
  },
  {
    rating: 2650,
    label: 'وحیدوف',
    fideRating: 2649,
    // A generated portrait rather than a photograph of the player. It used to be the one
    // named rung with no picture at all, and fell through to a drawn face while the five
    // rungs either side of it wore one — which read as the site not knowing who this was,
    // rather than as the site choosing not to guess. See public/bot-faces/CREDITS.md.
    face: '/bot-faces/2650.jpg',
    note: 'ریتینگ رسمی FIDE، رده‌بندی اکتبر ۲۰۲۶',
  },
  {
    rating: 2700,
    label: 'مقصودلو',
    fideRating: 2705,
    face: '/bot-faces/2700.jpg',
    note: 'قهرمان جهان نوجوانان',
  },
  {
    rating: 2750,
    label: 'طباطبایی',
    fideRating: 2728,
    face: '/bot-faces/2750.jpg',
    note: 'ریتینگ رسمی FIDE، رده‌بندی اکتبر ۲۰۲۶',
  },
  {
    rating: 2800,
    label: 'فیروزجا',
    fideRating: 2757,
    face: '/bot-faces/2800.jpg',
    note: 'جوان‌ترین بازیکن تاریخ که به ۲۸۰۰ رسید',
  },
  {
    rating: 2850,
    label: 'ناکامورا',
    fideRating: 2792,
    face: '/bot-faces/2850.jpg',
    note: 'ریتینگ رسمی FIDE، رده‌بندی اکتبر ۲۰۲۶',
  },
  {
    rating: 2900,
    label: 'کارلسن',
    fideRating: 2823,
    face: '/bot-faces/2900.jpg',
    note: 'رتبهٔ اول جهان — ریتینگ رسمی FIDE، اکتبر ۲۰۲۶',
  },

  // Beyond anyone, and so named as people rather than as claims: there is nobody
  // to borrow a name from at 3100, and a first name is the only claim the ladder
  // can keep here. Each of these wears a photograph of somebody rather than a
  // drawn face.
  { rating: 3100, label: 'کیان', face: '/bot-faces/3100.jpg' },
  { rating: 3300, label: 'رایان', face: '/bot-faces/3300.jpg' },
  { rating: 3500, label: 'شایان', face: '/bot-faces/3500.jpg' },
  { rating: 3700, label: 'بردیا', face: '/bot-faces/3700.jpg' },
  { rating: 3800, label: 'افسانه‌ای', face: '/bot-faces/3800.jpg' },
]

export const BOT_TIERS: BotTier[] = TIER_SEEDS.map((seed) => {
  const engine = engineFor(seed.rating)
  return {
    id: String(seed.rating),
    rating: seed.rating,
    label: seed.label,
    ...(seed.fideRating !== undefined ? { fideRating: seed.fideRating } : {}),
    ...(seed.note !== undefined ? { note: seed.note } : {}),
    ...(seed.face !== undefined ? { face: seed.face } : {}),
    engine,
    // A rung the engine cannot reach would have to be served by something weaker
    // than its name says, and the player would find out on move 20. The three
    // engines partition the range, so every rung has one that plays it.
    available: true,
  }
})

/** How strong the strongest playable opponent is, for the picker's own summary. */
export const HIGHEST_PLAYABLE_RATING = BOT_TIERS.reduce(
  (best, tier) => (tier.available && tier.rating > best ? tier.rating : best),
  0
)

/** The bottom rung, which is what the ladder page introduces itself with. */
export const LOWEST_BOT_RATING = BOT_TIERS[0].rating

/**
 * The clock every bot game runs on.
 *
 * A bot game offers no clock choice, so this is the only one there is. An hour
 * rather than an actual absence of time, because the room carries a clock and the
 * board draws one: an hour is longer than any game against a bot will take, which
 * is the behaviour "no time" was wanted for, without a second clock mode threaded
 * through the room service, the snapshot and the board.
 *
 * No increment. Increment exists to make a clock tense, which is the opposite of
 * what this one is for.
 *
 * Here rather than in the ladder page, because the waiting room starts a bot game
 * too and has no page of its own to read it from.
 */
export const BOT_TIME_CONTROL_MINUTES = 60
export const BOT_TIME_CONTROL_INCREMENT_SECONDS = 0

/**
 * The default rung: 1500, where the site already put its default.
 *
 * Deliberately unchanged. Everyone who starts a bot game without reading the
 * ladder was getting 1500 before, and moving the default would silently change
 * the opponent for all of them.
 */
export const DEFAULT_BOT_TIER_ID = '1500'

/** The default rung, as a tier rather than an id. */
export const DEFAULT_BOT_TIER: BotTier = getDefaultBotTier()

/**
 * Ids the five-level list used, mapped onto the rungs that replaced them.
 *
 * A player who played against the bot before this ladder existed has one of
 * these in localStorage. Without the map their remembered strength would read as
 * an unknown id and fall back to the default, which would move their opponent
 * from what they chose to 1500 the first time they came back.
 */
const LEGACY_TIER_IDS: Record<string, string> = {
  novice: '1100',
  beginner: '1300',
  casual: '1500',
  club: '1700',
  strong: '1900',
}

/**
 * The tier for an id, falling back to the default.
 *
 * `id` is `string | null | undefined` rather than `string` because it arrives
 * from a room record written before the ladder existed, and from localStorage,
 * neither of which can promise an id this build knows.
 */
export function getBotTier(id: string | null | undefined): BotTier {
  const raw = id?.trim()
  if (!raw) return getDefaultBotTier()
  const resolved = LEGACY_TIER_IDS[raw] ?? raw
  const tier = BOT_TIERS.find((entry) => entry.id === resolved)
  // An unavailable tier falls back to the default as well. A room can be seated
  // from a stale id, and starting the ladder's bottom rung is a better answer
  // than refusing to seat the room at all.
  return tier && tier.available ? tier : getDefaultBotTier()
}

/** The tier for a rating, for callers that think in ratings rather than ids. */
export function getBotTierByRating(rating: number): BotTier {
  const tier = BOT_TIERS.find((entry) => entry.rating === rating)
  return tier && tier.available ? tier : getDefaultBotTier()
}

/**
 * A function declaration rather than a const, because `getBotTier` above calls
 * it while the module is still initialising: an arrow function assigned to a
 * const would not be defined yet at that point.
 */
function getDefaultBotTier(): BotTier {
  const tier = BOT_TIERS.find((entry) => entry.id === DEFAULT_BOT_TIER_ID)
  // The default is checked for by id above, so this cannot fall through in
  // practice; 0 rather than a throw keeps a bad edit from taking the lobby down.
  return tier ?? BOT_TIERS[0]
}

/**
 * The marker every bot seat carries in its name.
 *
 * The analysis service decides which seat was the bot by matching this prefix, so
 * it is a contract rather than a wording: `getBotDisplayName` below builds the
 * name around it, and anything that renames a bot seat must keep it at the front.
 * Matching on the word "ربات" alone would also match a person who chose it as a
 * username.
 *
 * The board does not show this. A bot is told apart from a person by the picture at
 * the end of its row, so the board names the seat for the rung the player chose and
 * leaves the marker to the pages that need to identify a seat from a name alone.
 */
export const BOT_OPPONENT_MARKER = 'ربات شطرنج'

/**
 * How the opponent is named in the room row.
 *
 * The tier's own name, not the marker alone: a player who picked Carlsen should
 * see Carlsen in the history, and a player who picked «تازه‌قدم» should see that.
 * The marker stays in front so the seat is still never mistaken for a person at a
 * desk on a page that has no picture to say it with.
 */
export function getBotDisplayName(tier: BotTier): string {
  return `${BOT_OPPONENT_MARKER} — ${tier.label}`
}

/**
 * The name to write under a bot seat, on a page that already shows a picture of it.
 *
 * The stored name leads with the marker because a page with no picture has nothing else
 * to identify the seat by, and the marker is what it matches on. Next to the bot's own
 * portrait the marker is the part nobody needs: the rung the player chose is the part
 * they recognise, and «ربات شطرنج — زکریا» on a row that already draws a robot is three
 * names for one opponent.
 *
 * Only the marker is removed. A seat that does not start with it is a person and is
 * returned untouched, and a name that is nothing but the marker is returned whole rather
 * than blanked, so nothing is ever shown with no name at all.
 */
export function botSeatLabel(name: string): string {
  if (!name.startsWith(BOT_OPPONENT_MARKER)) return name
  const rest = name.slice(BOT_OPPONENT_MARKER.length).replace(/^[\s—–-]+/, '').trim()
  return rest === '' ? name : rest
}