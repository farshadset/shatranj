import { hashSeed, type Group } from './names'
import type { Concept, ConceptKind } from './types'

/**
 * The words a coach can put around a fact.
 *
 * Nothing here decides anything: the concept detector has already proven what the
 * position contains, and a template is used only when every placeholder it asks for
 * is a fact the detector supplied. The voice is short and plain on purpose: one or
 * two sentences, the name of the idea when it has one (چنگال، آچمز، مات), and no
 * metaphor that could hide which claim is the coach's and which is the position's.
 *
 * The pick is seeded by the game, the ply and the slot, never by Math.random: the
 * same move in the same game must read the same on every render.
 */

export interface TemplateFacts {
  san: string
  piece: string
  from: string
  square: string
  target: string
  targets: string
  behind: string
  best: string
  opening: string
  mover: string
}

const PLACEHOLDER = /\{([a-z]+)\}/g

/** The line with every placeholder filled, or null when one of them has no fact. */
export function fillTemplate(template: string, facts: TemplateFacts): string | null {
  let missing = false
  const text = template.replace(PLACEHOLDER, (_, key: string) => {
    const value = (facts as unknown as Record<string, string>)[key]
    if (!value) missing = true
    return value ?? ''
  })
  return missing ? null : text
}

function joinFa(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  if (items.length === 2) return `${items[0]} و ${items[1]}`
  return `${items.slice(0, -1).join('، ')} و ${items[items.length - 1]}`
}

function pick(pool: string[], facts: TemplateFacts, seed: string): string | null {
  const usable = pool
    .map((template) => fillTemplate(template, facts))
    .filter((line): line is string => line !== null)
  if (usable.length === 0) return null
  return usable[hashSeed(seed) % usable.length]
}

const OPPONENT_OPENERS: Record<Group, string[]> = {
  book: [
    'این حرکت توی کتاب افتتاحیه‌ست.',
    'این از حرکت‌های شناخته‌شدهٔ افتتاحیه‌ست.',
  ],
  sharp: [
    'حریف حرکت خوبی زد.',
    'حریف انتخاب درستی داشت.',
    'حریف حرکت دقیقی زد.',
  ],
  solid: [
    'حریف حرکت قابل قبولی زد.',
    'حریف حرکت سالمی زد.',
    'حریف تعادل رو حفظ کرد.',
  ],
  slip: [
    'حریف اینجا دقیق نبود.',
    'حریف کمی از بهترین راه فاصله گرفت.',
    'حریف می‌تونست بهتر بازی کنه.',
  ],
  mistake: [
    'این حرکت حریف اشتباه بود.',
    'حریف اینجا اشتباه کرد.',
    'این حرکت از حریف درست نبود.',
  ],
  blunder: [
    'این حرکت حریف اشتباه بزرگی بود.',
    'حریف اینجا اشتباه سنگینی کرد.',
    'این حرکت برای حریف بهای زیادی داشت.',
  ],
}

const GROUP_OPENERS: Record<Group, string[]> = {
  book: [
    'این حرکت توی کتاب افتتاحیه‌ست.',
    'این از حرکت‌های شناخته‌شدهٔ افتتاحیه‌ست.',
  ],
  sharp: [
    'این حرکت خوب بود.',
    'انتخاب درستی بود.',
    'حرکت دقیقی بود.',
  ],
  solid: [
    'این حرکت قابل قبول بود.',
    'حرکت سالمی بود.',
    'تعادل حفظ شد.',
  ],
  slip: [
    'این حرکت دقیق نبود.',
    'کمی از بهترین راه فاصله گرفتی.',
    'اینجا می‌شد بهتر بازی کرد.',
  ],
  mistake: [
    'این حرکت اشتباه بود.',
    'اینجا اشتباه کردی.',
    'این حرکت درست نبود.',
  ],
  blunder: [
    'این حرکت اشتباه بزرگی بود.',
    'اینجا اشتباه سنگینی کردی.',
    'این حرکت بهای زیادی داشت.',
  ],
}

const CONCEPT_LINES: Record<ConceptKind, string[]> = {
  mate: [
    'مات شد؛ {san} بازی رو تموم کرد.',
    'مات! {san} آخرین حرکت بود.',
    'شاه جای فرار نداشت؛ {san} مات کرد.',
  ],
  'smothered-mate': [
    'مات خفه؛ {piece} مات کرد و مهره‌های خود حریف راه فرار شاه رو بستن.',
    'مات خفه؛ {san} با {piece} تموم شد و شاه بین مهره‌های خودی گیر افتاد.',
  ],
  'opponent-mate-threat': [
    'حریف تهدید مات یک‌حرکتی داره؛ {square} رو ببین.',
    'حریف یک حرکت تا مات فاصله داره؛ باید جلوش رو بگیری.',
  ],
  'opponent-battery': [
    'باتری حریف؛ {piece} روی {square} آمادهٔ حمله‌ست.',
    'باتری حریف روی {square} شکل گرفته؛ مراقبش باش.',
  ],
  'x-ray': [
    'ایکس‌ری؛ {piece} از پشت {target} رد می‌شه و {behind} رو هم می‌بینه.',
    'ایکس‌ری؛ {target} جلوی دید {piece} نیست و {behind} هم در تیررسه.',
    'ایکس‌ری؛ {piece} از میان {target} به {behind} نگاه می‌کنه.',
  ],
  battery: [
    'باتری؛ {piece} روی یک خط چیده شدن و {square} رو هدف گرفتن.',
    'باتری؛ {piece} در {from} هم‌راستا شدن و {square} رو تهدید می‌کنن.',
    'باتری؛ قدرت {piece} روی {square} جمع شده.',
  ],
  'discovered-attack': [
    'کشف حمله؛ حالا {piece} از {from} {target} رو تهدید می‌کنه.',
    'کشف حمله؛ {piece} از پشت باز شد و {target} در تیررسه.',
  ],
  'remove-defender': [
    'گرفتن مدافع؛ دفاع {target} برداشته شد و حالا در تیررسه.',
    'گرفتن مدافع؛ {target} دیگه مدافع نداره و می‌شه زدش.',
  ],
  sacrifice: [
    'فدا؛ {piece} رو دادی تا حمله ادامه پیدا کنه.',
    'فدا؛ {piece} فدا شد و حمله بازتر شد.',
  ],
  'passed-pawn': [
    'سرباز رونده؛ سرباز {from} راه باز داره و سربازی جلوش نیست.',
    'سرباز رونده؛ سرباز {from} می‌تونه بی‌مخالفت جلو بره.',
  ],
  'isolated-pawn': [
    'سرباز منزوی؛ سرباز {from} سرباز کناری نداره و راحت هدف می‌شه.',
    'سرباز منزوی؛ سرباز {from} تکیه‌گاه کناری نداره.',
  ],
  'doubled-pawns': [
    'سربازان دوبل؛ دو سرباز روی یک ستون موندن و همدیگه رو ضعیف می‌کنن.',
    'سربازان دوبل؛ سربازهای {from} و {square} روی یک ستون گیر کردن.',
  ],
  'backward-pawn': [
    'سرباز عقب‌مانده؛ سرباز {from} از سربازهای کناری جا مونده و جلو رفتنش سخته.',
    'سرباز عقب‌مانده؛ سرباز {from} پشت بقیه مونده.',
  ],
  'hanging-pawns': [
    'سربازان آویزان؛ سربازهای {from} و {target} بدون تکیه‌گاه جلو رفتن و قابل حمله‌اند.',
    'سربازان آویزان؛ دو سرباز {from} و {target} تکیه‌گاه کناری ندارن.',
  ],
  iqp: [
    'سرباز منزوی وزیر؛ سرباز {from} تکیه‌گاه کناری نداره و خانه‌های جلوش ضعیف می‌شن.',
    'سرباز منزوی وزیر؛ سرباز {from} ضعف ساختاری می‌سازه.',
  ],
  fianchetto: [
    'فیانکتو؛ فیل در {from} نشست و قطری بلند رو کنترل می‌کنه.',
    'فیانکتو؛ فیل در {from} جای خوبی برای مهار مرکز پیدا کرد.',
  ],
  'pawn-chain': [
    'زنجیرهٔ سربازان؛ سربازها در {from} به هم وصل شدن و ستون‌ها رو کنترل می‌کنن.',
    'زنجیرهٔ سربازان؛ سربازها در {from} به هم تکیه کردن.',
  ],
  'pawn-majority': [
    'اکثریت سربازان؛ در {target} سرباز بیشتری داری و می‌تونی اکثریت رو جلو ببری.',
    'اکثریت سربازان؛ در {target} تعداد سربازهات از حریف بیشتره.',
  ],
  outpost: [
    'سنگر؛ {piece} در {from} توسط سرباز حمایت می‌شه و سرباز حریف نمی‌تونه بیرونش کنه.',
    'سنگر؛ {piece} در {from} جای مطمئنی گرفته و سرباز حریف راهی بهش نداره.',
  ],
  'open-file': [
    'ستون باز؛ رخ در {from} ستون بی‌سرباز رو در اختیار گرفته.',
    'ستون باز؛ رخ در {from} می‌تونه آزادانه وارد ستون بشه.',
  ],
  'semi-open-file': [
    'ستون نیمه‌باز؛ رخ در {from} روی ستونی نشسته که فقط سرباز حریف درشه.',
    'ستون نیمه‌باز؛ رخ در {from} ستون رو تحت فشار گرفته.',
  ],
  stonewall: [
    'دیوار سنگی؛ سربازها در {from} آرایش محکم دیوار سنگی رو ساختن.',
    'دیوار سنگی؛ سربازها در {from} یک دیوار دفاعی ساختند.',
  ],
  'back-rank': [
    'تهدید مات صف آخر داری؛ مات از {square} میاد.',
    'مات صف آخر در راهه؛ {square} رو ببین.',
    'تهدید مات صف آخر داری؛ {square} خونهٔ کلیدیه.',
  ],
  'mate-threat': [
    'تهدید مات روی {square} داری؛ می‌تونی حریف رو مات کنی.',
    'یک حرکت تا مات مونده؛ {square} رو ببین.',
    'تهدید مات یک‌حرکتی داری؛ حریف باید جواب بده.',
  ],
  'double-check': [
    'کیش دوگانه؛ دو مهره هم‌زمان شاه رو تهدید می‌کنن و راهی برای دفاع نمی‌مونه.',
    'کیش دوگانه؛ {piece} و مهرهٔ دیگری هم‌زمان شاه رو تهدید می‌کنن.',
    'دو تهدید هم‌زمان روی شاه؛ تنها جواب، حرکت شاهه.',
  ],
  'discovered-check': [
    'کیش کشف‌شده؛ {piece} کنار رفت و راه کیش باز شد.',
    'کیش کشف‌شده؛ تهدید از مهرهٔ پشت {piece} میاد.',
    'کیش کشف‌شده؛ {piece} کنار رفت و مهرهٔ پشتش کیش داد.',
  ],
  fork: [
    'چنگال؛ {piece} در {from} هم {target} رو می‌بینه هم {behind} رو.',
    'چنگال؛ {piece} هم‌زمان {targets} رو تهدید می‌کنه.',
    'چنگال؛ {targets} هم‌زمان تهدید می‌شن.',
    'چنگال؛ {piece} هم‌زمان این‌ها رو تهدید می‌کنه: {targets}.',
  ],
  pin: [
    'آچمز؛ {target} به {behind} دوخته شده و نمی‌تونه تکون بخوره.',
    'آچمز؛ اگر {target} جابه‌جا بشه، راه {behind} باز می‌شه.',
    'آچمز؛ {piece} در {from} {target} رو قفل کرده.',
    'آچمز؛ {target} گیر افتاده و پشتش {behind} ایستاده.',
  ],
  skewer: [
    'سیخ؛ {target} در تیررسه و پشتش {behind}.',
    'سیخ؛ اگر {target} فرار کنه، {behind} در تیر می‌مونه.',
    'سیخ؛ {piece} در {from} دو مهره رو روی یک خط گرفته: {target} و {behind}.',
    'سیخ؛ {piece} {target} و {behind} رو به سیخ کشیده.',
  ],
  hanging: [
    '{piece} در {from} بی‌دفاعه؛ حریف می‌تونه بزندش.',
    'این مهره بی‌دفاعه؛ می‌شه زدش.',
    '{piece} رو رها کردی؛ در {from} بی‌دفاعه و کسی حمایتش نمی‌کنه.',
  ],
  exposed: [
    '{piece} در {from} هدف مهرهٔ ارزان‌تره؛ حتی با دفاع هم ضرر می‌کنی.',
    'مهرهٔ ارزان‌تر {piece} رو تهدید می‌کنه؛ این خونه امن نیست.',
    'این خونه برای {piece} امن نیست؛ مهرهٔ ارزان‌تر تهدیدش می‌کنه.',
  ],
  promotion: [
    'ارتقا؛ سرباز {piece} شد.',
    'ارتقا؛ سرباز به آخر رسید و {piece} شد.',
    'ارتقا به {piece}؛ حالا مهرهٔ قوی‌تری داری.',
  ],
  'en-passant': [
    'آن پاسان؛ سرباز حریف رو در عبور گرفتی.',
    'آن پاسان؛ سرباز رو در حال عبور زدی.',
    'آن پاسان؛ سرباز حریف رو از خونهٔ کنارش گرفتی.',
  ],
  castle: [
    '{target}؛ شاه امن شد و رخ هم وارد بازی شد.',
    '{target} رفتی؛ شاه امن‌تر شد.',
    '{target}؛ دو مهره هم‌زمان فعال شدن.',
  ],
}

/**
 * The same ideas when the opponent played the move, so the second person always
 * points at the reader. A neutral sentence is left in CONCEPT_LINES alone.
 */
const OPPONENT_CONCEPT_LINES: Partial<Record<ConceptKind, string[]>> = {
  mate: [
    'حریف با {san} ماتت کرد؛ بازی تموم شد.',
    'مات شدی؛ {san} آخرین حرکت حریف بود.',
    'شاهت جای فرار نداشت؛ حریف با {san} مات کرد.',
  ],
  'back-rank': [
    'حریف تهدید مات صف آخر داره؛ مات از {square} میاد.',
    'مراقب مات صف آخر باش؛ {square} رو ببین.',
    'حریف تهدید مات صف آخر داره؛ {square} خونهٔ کلیدیه.',
  ],
  'mate-threat': [
    'حریف تهدید مات روی {square} داره؛ باید جلوش رو بگیری.',
    'حریف یک حرکت تا مات فاصله داره؛ {square} رو ببین.',
    'حریف تهدید مات یک‌حرکتی داره؛ باید جواب بدی.',
  ],
  'smothered-mate': [
    'حریف با مات خفه ماتت کرد؛ {piece} ضربهٔ آخر رو زد.',
    'مات خفه؛ مهره‌های خودت راه فرار شاه رو بستن و حریف با {san} مات کرد.',
  ],
  'opponent-mate-threat': [
    'حریف تهدید مات یک‌حرکتی برات جا گذاشته؛ {target} رو ببین.',
    'حالا می‌تونی حریف رو در یک حرکت مات کنی؛ {target} رو ببین.',
  ],
  'opponent-battery': [
    'باتری‌ات هنوز روی {square} کار می‌کنه؛ حریف جلوش رو نگرفته.',
    'باتری‌ات روی {square} آماده‌ست.',
  ],
  'x-ray': [
    'ایکس‌ری حریف؛ {piece} از پشت {target} رد می‌شه و {behind} رو هم می‌بینه.',
    'ایکس‌ری حریف؛ {target} جلوی دید {piece} نیست و {behind} در تیررسه.',
  ],
  battery: [
    'باتری حریف؛ {piece} روی یک خط چیده شدن و {square} رو هدف گرفتن.',
    'باتری حریف؛ {piece} در {from} هم‌راستا شدن و {square} رو تهدید می‌کنن.',
  ],
  'discovered-attack': [
    'کشف حملهٔ حریف؛ {piece} از {from} {target} رو تهدید می‌کنه.',
    'کشف حملهٔ حریف؛ حالا {piece} از پشت باز شده و {target} در تیررسه.',
  ],
  'remove-defender': [
    'حریف مدافع {target} رو برداشت؛ حالا در تیررسه.',
    'حریف دفاع {target} رو از بین برد.',
  ],
  sacrifice: [
    'حریف {piece} رو فدا کرد تا حمله کنه.',
    'فدای حریف؛ {piece} رو داد تا حمله بازتر بشه.',
  ],
  'passed-pawn': [
    'حریف سرباز رونده داره؛ سرباز {from} راه باز داره.',
    'سرباز روندهٔ حریف در {from} باید مهار بشه.',
  ],
  'isolated-pawn': [
    'سرباز حریف در {from} منزویه؛ می‌تونی هدفش بگیری.',
    'سرباز منزوی حریف در {from} ضعفه.',
  ],
  'doubled-pawns': [
    'سربازهای حریف روی یک ستون دوبل شدن؛ ضعفشون قابل حمله‌ست.',
    'سربازان دوبل حریف در {from} و {square} ضعف ساختن.',
  ],
  'backward-pawn': [
    'سرباز عقب‌ماندهٔ حریف در {from} ضعفه.',
    'سرباز عقب‌ماندهٔ حریف در {from} قابل حمله‌ست.',
  ],
  'hanging-pawns': [
    'سربازان آویزان حریف در {from} و {target} قابل حمله‌اند.',
    'سربازان آویزان حریف تکیه‌گاه کناری ندارن.',
  ],
  iqp: [
    'سرباز منزوی وزیر حریف در {from} ضعفه.',
    'سرباز منزوی وزیر حریف در {from} خانه‌های اطرافش رو ضعیف کرده.',
  ],
  fianchetto: [
    'حریف فیانکتو کرد؛ فیلش در {from} نشسته.',
    'فیانکتوی حریف؛ فیل در {from} قطری بلند رو کنترل می‌کنه.',
  ],
  'pawn-chain': [
    'حریف زنجیرهٔ سربازانش رو در {from} وصل کرد.',
    'حریف سربازها رو در {from} به هم وصل کرده.',
  ],
  'pawn-majority': [
    'حریف در {target} اکثریت سرباز داره؛ حواست به جلو رفتنشون باشه.',
    'حریف در {target} سرباز بیشتری داره.',
  ],
  outpost: [
    'حریف در {from} سنگر ساخته؛ {piece} رو سرباز حمایت می‌کنه و سرباز تو راهی بهش نداری.',
    'سنگر حریف در {from}؛ اسب با سرباز حمایت می‌شه.',
  ],
  'open-file': [
    'حریف رخش رو در {from} روی ستون باز مستقر کرد.',
    'رخ حریف در {from} ستون باز رو در اختیار گرفته.',
  ],
  'semi-open-file': [
    'حریف رخش رو در {from} روی ستون نیمه‌باز مستقر کرد.',
    'رخ حریف در {from} ستون نیمه‌باز رو تحت فشار گرفته.',
  ],
  stonewall: [
    'حریف دیوار سنگی رو در {from} ساخت.',
    'حریف سربازها رو در {from} به شکل دیوار سنگی چید.',
  ],
  hanging: [
    '{piece} حریف در {from} بی‌دفاعه؛ می‌تونی بزنی‌اش.',
    'مهرهٔ حریف بی‌دفاعه؛ می‌شه زدش.',
    'حریف {piece} رو در {from} بی‌دفاع رها کرده؛ می‌تونی بزنی‌اش.',
  ],
  exposed: [
    '{piece} حریف در {from} هدف مهرهٔ ارزان‌تره؛ حتی با دفاع هم ضرر می‌کنه.',
    'مهرهٔ ارزان‌ترت {piece} حریف رو تهدید می‌کنه؛ این خونه براش امن نیست.',
    'حریف {piece} رو در خونه‌ای گذاشته که مهرهٔ ارزان‌تر تهدیدش می‌کنه.',
  ],
  promotion: [
    'حریف ارتقا داد؛ سربازش {piece} شد.',
    'حریف سربازش رو به آخر برد و {piece} شد.',
    'ارتقای حریف به {piece}؛ حالا باید مراقبش باشی.',
  ],
  'en-passant': [
    'آن پاسان؛ حریف سربازت رو در عبور گرفت.',
    'آن پاسان؛ حریف سرباز رو در حال عبور زد.',
    'آن پاسان؛ حریف سربازت رو از خونهٔ کنارش گرفت.',
  ],
}

const OPENING_LINES = [
  'این هم «{opening}».',
  'در «{opening}» هستیم.',
  'این حرکت از «{opening}» میاد.',
]

const FALLBACK_DETAILS: Record<Group, string[]> = {
  book: [],
  sharp: [
    'چیزی از دست ندادی.',
    'انتخاب خوبی بود.',
  ],
  solid: [
    '{best} کمی بهتر بود.',
    'چیزی از دست ندادی.',
  ],
  slip: ['{best} بهتر بود.'],
  mistake: ['{best} بهتر بود.'],
  blunder: ['{best} بهتر بود.'],
}

/**
 * The same fallbacks for the opponent's move. The best move named here is still
 * the mover's own alternative: the next player's best reply belongs to another
 * move and another turn, so it is never attached to this one.
 */
const OPPONENT_FALLBACK_DETAILS: Record<Group, string[]> = {
  book: [],
  sharp: [],
  solid: [],
  slip: ['بهترین حرکتش {best} بود.', '{best} بهتر بود.'],
  mistake: ['بهترین حرکتش {best} بود.', 'حریف می‌تونست {best} بازی کنه.'],
  blunder: ['بهترین حرکتش {best} بود.', 'حریف می‌تونست {best} بازی کنه.'],
}

function conceptFacts(concept: Concept, base: TemplateFacts): TemplateFacts {
  return {
    ...base,
    piece: concept.piece,
    from: concept.from,
    square: concept.square,
    target: concept.targets[0] ?? '',
    targets: joinFa(concept.targets),
    behind: concept.targets[1] ?? '',
  }
}

function conceptLine(
  concept: Concept,
  base: TemplateFacts,
  seed: string,
  reader: boolean,
): string | null {
  const pool = reader
    ? CONCEPT_LINES[concept.kind]
    : (OPPONENT_CONCEPT_LINES[concept.kind] ?? CONCEPT_LINES[concept.kind])
  return pick(pool, conceptFacts(concept, base), seed)
}

export interface BuildLinesInput {
  concepts: Concept[]
  facts: TemplateFacts
  group: Group
  seedBase: string
  opening: string | null
  best: string | null
  /** False when the opponent played the move, so player references are third-person. */
  reader?: boolean
}

export interface BuiltLines {
  lines: string[]
  reasons: string[]
}

export function buildLines(input: BuildLinesInput): BuiltLines {
  const reader = input.reader ?? true
  const lines: string[] = []
  const reasons: string[] = []
  const push = (line: string | null, reason = false) => {
    if (!line || lines.includes(line)) return
    lines.push(line)
    if (reason) reasons.push(line)
  }

  if (input.opening && input.group === 'book') {
    push(pick(OPENING_LINES, { ...input.facts, opening: input.opening }, `${input.seedBase}|opening`))
  }

  /* A loose piece on a good move is not a lesson yet; it is only said when the
     move was actually a slip, a mistake or a blunder. */
  const badMove =
    input.group === 'slip' || input.group === 'mistake' || input.group === 'blunder'
  const dangerKinds: ReadonlySet<ConceptKind> = new Set([
    'opponent-mate-threat',
    'opponent-battery',
  ])
  const concepts = input.concepts.filter(
    (concept) =>
      (concept.kind !== 'hanging' || badMove) &&
      !(reader && dangerKinds.has(concept.kind)),
  )

  if (concepts.length > 0) {
    for (const [index, concept] of concepts.entries()) {
      if (lines.length >= 2) break
      push(
        conceptLine(concept, input.facts, `${input.seedBase}|concept|${index}`, reader),
        true,
      )
    }
  } else {
    const openers = reader ? GROUP_OPENERS : OPPONENT_OPENERS
    push(pick(openers[input.group], input.facts, `${input.seedBase}|open`))
    if (input.best) {
      const pool = (reader ? FALLBACK_DETAILS : OPPONENT_FALLBACK_DETAILS)[
        input.group
      ].filter((line) => !line.includes('{best}') || input.best !== null)
      push(
        pick(pool, { ...input.facts, best: input.best ?? '' }, `${input.seedBase}|detail`),
        true,
      )
    }
  }

  if (
    input.best &&
    (input.group === 'slip' || input.group === 'mistake' || input.group === 'blunder') &&
    lines.length < 2
  ) {
    push(
      reader
        ? `${input.best} بهتر بود.`
        : `حریف می‌تونست ${input.best} بازی کنه.`,
      true,
    )
  }

  return { lines, reasons }
}
