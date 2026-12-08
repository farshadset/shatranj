/**
 * What a coach says about one move, built from the review the engine already made.
 *
 * No model is called and nothing is generated at request time: the engine has
 * already decided the class of the move, what it cost and what it preferred, and a
 * coach only has to put those facts into a sentence. Every sentence here is assembled
 * from three slots — an opener, a detail read off the move, and a closing line that is
 * the coach's own advice — so the same fact can be said many ways without ever saying
 * something the engine did not measure.
 *
 * The repetition problem is the whole problem. A template set with one line per class
 * reads as a machine by the fourth blunder, and the reader stops reading exactly when
 * the review starts being useful. Three defences:
 *
 *  - each slot has several variants, and the seed is the game, the coach and the ply,
 *    so the same move in the same game always reads the same (a re-render must not
 *    reshuffle the sentence) while two different plies almost always differ;
 *  - the detail slot is chosen from the variants whose facts are actually true, so a
 *    line that needs a best move is never printed for a position the engine had none
 *    for;
 *  - every earlier move of the same class in the game is computed too, and the pick
 *    is shifted past all of their picks, so a game full of blunders does not cycle
 *    through the same three openers and closers.
 */

import type { AnalysisMove } from '@/lib/chess/analysis/types'
import type { CoachSituation } from './situation'
import type { OpeningMatch } from './openings'
import { COACHES, type CoachId } from './personas'

export interface CoachLineInput {
  move: AnalysisMove
  /** The name of the player whose move it was. */
  mover: string
  /** A stable id for the game, so the same review always reads the same. */
  gameKey: string
  /** The moves before this one, for the anti-repeat rule. */
  history?: AnalysisMove[]
  /** What kind of moment this move was, when the page could replay the game. */
  situation?: CoachSituation
  /** The named opening the game is following, when the page could recognise it. */
  opening?: OpeningMatch | null
}

/** The classes collapsed into the six things a coach says differently. */
type Group = 'book' | 'sharp' | 'solid' | 'slip' | 'mistake' | 'blunder'

function groupOf(moveClass: string): Group {
  switch (moveClass) {
    case 'brilliant':
    case 'great':
    case 'best':
      return 'sharp'
    case 'excellent':
    case 'good':
      return 'solid'
    case 'book':
      return 'book'
    case 'inaccuracy':
      return 'slip'
    case 'blunder':
    case 'miss':
      return 'blunder'
    case 'mistake':
      return 'mistake'
    default:
      return 'slip'
  }
}

interface Facts {
  mover: string
  san: string
  /** The square the piece landed on, for the human asides that name it. */
  to: string
  /** The engine's move, only when it differs from the one played. */
  best: string | null
  /** Centipawns given up, rounded and never negative. */
  cp: number
  /** Whole percent of winning chances given up, 0 to 100. */
  chanceLost: number
  piece: string
  capture: boolean
  castle: boolean
  check: boolean
  mate: boolean
  promotion: string | null
  /** The mover was clearly better before the move. */
  winningBefore: boolean
  /** The mover was better before and is worse after: the advantage changed hands. */
  lostAdvantage: boolean
  /** The position after the move is a mate the mover is on the wrong side of. */
  mateAgainst: boolean
  /** Whole seconds spent on the move, when the game recorded a time. */
  thinkSeconds: number | null
  moveNumber: number
}

function pieceName(token: string): string {
  switch (token[0]) {
    case 'K':
      return 'شاه'
    case 'Q':
      return 'وزیر'
    case 'R':
      return 'رخ'
    case 'B':
      return 'فیل'
    case 'N':
      return 'اسب'
    default:
      return 'سرباز'
  }
}

function factsOf(move: AnalysisMove, mover: string): Facts {
  const san = move.san
  const sign = move.color === 'white' ? 1 : -1
  const evalBefore = sign * move.evalBeforeCp
  const evalAfter = sign * move.evalAfterCp
  const promotion = san.match(/=([QRBN])/)
  const pointsLost = Number.isFinite(move.expectedPointsLost)
    ? Math.min(1, Math.max(0, move.expectedPointsLost))
    : 0
  return {
    mover,
    san,
    to: move.to,
    best: move.bestMoveSan && move.bestMoveSan !== san ? move.bestMoveSan : null,
    cp: Number.isFinite(move.cpLoss) ? Math.max(0, Math.round(move.cpLoss)) : 0,
    chanceLost: Math.round(pointsLost * 100),
    piece: san.startsWith('O-O') ? 'شاه' : pieceName(san),
    capture: san.includes('x'),
    castle: san.startsWith('O-O'),
    check: san.includes('+') || san.includes('#'),
    mate: san.includes('#'),
    promotion: promotion ? pieceName(promotion[1]) : null,
    winningBefore: evalBefore >= 300,
    lostAdvantage: evalBefore >= 100 && evalAfter <= -100,
    mateAgainst: evalAfter <= -5000,
    thinkSeconds: move.thinkMs > 0 ? move.thinkMs / 1000 : null,
    moveNumber: Math.ceil(move.ply / 2),
  }
}

/**
 * What the move cost, said the way chess.com says it to a person.
 *
 * No number is printed at all. "340 سانتی‌پاون" is an engine window's unit and
 * "30٪" is a precision the expected-points model does not really have, so the
 * sentence says how big the loss felt instead: a little, a fair part, a big part.
 * Returns null when there is nothing worth saying.
 */
function costClause(facts: Facts): string | null {
  if (facts.chanceLost >= 25) return 'بخش بزرگی از شانس بردت'
  if (facts.chanceLost >= 10) return 'بخش خوبی از شانس بردت'
  if (facts.chanceLost >= 1) return 'کمی از شانس بردت'
  if (facts.cp > 0) return 'کمی از برتری'
  return null
}

/** Fills the few placeholders an opener or closer may carry from the move. */
function fill(template: string, facts: Facts): string {
  return template.replace(/\{(piece|san|to)\}/g, (_, token: string) =>
    token === 'piece' ? facts.piece : token === 'to' ? facts.to : facts.san,
  )
}

type Detail = (facts: Facts) => string | null

/**
 * The middle sentence: what the move actually did, measured.
 *
 * Every line returns null when its premise is false rather than writing around it,
 * and the caller drops the nulls before choosing. A detail that says "the best move
 * was X" in a position with no engine answer would be the review inventing a fact,
 * which is the one thing this whole page exists not to do.
 */
const BOOKISH_DETAILS: Record<Group, Detail[]> = {
  book: [],
  sharp: [
    (f) => `${f.san} همان انتخابی بود که موتور هم می‌کرد.`,
    (f) => (f.mate ? 'راه مات را دیدی.' : 'چیزی به حریف نداد.'),
    (f) =>
      f.castle
        ? 'قلعه رفتن هم شاه را امن کرد و هم رخ را وارد بازی.'
        : f.capture
          ? `${f.piece} را در بهترین لحظه جلو انداختی.`
          : `${f.piece} را در خانهٔ درستی گذاشتی.`,
    (f) => (f.check ? 'کیش هم داد و حریف را مجبور به جواب کرد.' : 'نوبت را هم از دست ندادی.'),
  ],
  solid: [
    (f) => (f.best ? `${f.best} کمی دقیق‌تر بود، ولی اختلاف کم است.` : 'انتخاب خوبی بود.'),
    (f) => {
      const cost = costClause(f)
      return cost ? `فقط ${cost} کم شد.` : 'چیزی از دست ندادی.'
    },
    () => 'موقعیت را نگه داشتی.',
  ],
  slip: [
    (f) => (f.best ? `${f.best} اینجا دقیق‌تر بود.` : 'حرکت بهتری هم وجود داشت.'),
    (f) => {
      const cost = costClause(f)
      return cost ? `${cost} کم شد.` : null
    },
    (f) => (f.check ? 'کیش دادی، ولی کیش تنها کافی نیست.' : 'حریف بعدش یک فرصت کوچک داشت.'),
    (f) => (f.best ? `بهتر بود به جای ${f.san}، ${f.best} را بازی می‌کردی.` : null),
  ],
  mistake: [
    (f) => (f.best ? `${f.best} اینجا خیلی بهتر بود.` : 'بهتر از این هم می‌شد بازی کرد.'),
    (f) => {
      const cost = costClause(f)
      return cost ? `${cost} کم شد.` : null
    },
    (f) =>
      f.lostAdvantage
        ? 'قبلاً بهتر بودی و بعدش حریف جلو افتاد.'
        : f.mateAgainst
          ? 'بعدش مات نزدیک شد.'
          : 'حریف بعدش ادامهٔ روشنی داشت.',
    (f) => (f.best ? `بهتر بود به جای ${f.san}، ${f.best} را بازی می‌کردی.` : null),
    (f) =>
      f.thinkSeconds !== null && f.thinkSeconds <= 2
        ? 'در همان یکی دو ثانیه هم بازی کردی.'
        : null,
  ],
  blunder: [
    (f) => (f.best ? `${f.best} اینجا لازم بود.` : 'جای بهتری هم بود.'),
    (f) => {
      const cost = costClause(f)
      return cost ? `${cost} کم شد.` : null
    },
    (f) =>
      f.check
        ? 'کیش داد، ولی کیش تنها کافی نیست.'
        : f.lostAdvantage
          ? 'قبلاً بهتر بودی و بعدش بازی به حریف برگشت.'
          : 'حریف بعدش مسیر روشنی داشت.',
    (f) => (f.mateAgainst ? 'بعدش ماتِ خودت نزدیک شد.' : null),
    (f) => (f.best ? `بهتر بود به جای ${f.san}، ${f.best} را بازی می‌کردی.` : null),
    (f) => (f.winningBefore ? 'موقعیت خوبی داشتی و همین‌طور رهایش کردی.' : null),
    (f) =>
      f.thinkSeconds !== null && f.thinkSeconds < 2
        ? 'در کمتر از دو ثانیه تصمیم گرفتی؛ همین کم بود.'
        : null,
  ],
}

/** The same facts in the voice the other two coaches speak: plain, spoken Persian. */
const COLLOQUIAL_DETAILS: Record<Group, Detail[]> = {
  book: [],
  sharp: [
    (f) => `${f.san} همون انتخاب موتور بود.`,
    (f) => (f.mate ? 'راه مات رو دیدی.' : 'چیزی به حریف نداد.'),
    (f) =>
      f.castle
        ? 'قلعه رفت و هم شاه امن شد هم رخ اومد بازی.'
        : f.capture
          ? `${f.piece} رو بهترین موقع جلو انداختی.`
          : `${f.piece} رو خونهٔ درستی گذاشتی.`,
    (f) => (f.check ? 'کیش هم داد و حریف رو مجبور کرد جواب بده.' : 'نوبت رو هم از دست ندادی.'),
  ],
  solid: [
    (f) => (f.best ? `${f.best} یه کم دقیق‌تر بود، ولی اختلافش کمه.` : 'انتخاب خوبی بود.'),
    (f) => {
      const cost = costClause(f)
      return cost ? `فقط ${cost} کم شد.` : 'چیزی از دست ندادی.'
    },
    () => 'موقعیت رو نگه داشتی.',
  ],
  slip: [
    (f) => (f.best ? `${f.best} اینجا دقیق‌تر بود.` : 'حرکت بهتری هم بود.'),
    (f) => {
      const cost = costClause(f)
      return cost ? `${cost} کم شد.` : null
    },
    (f) => (f.check ? 'کیش دادی، ولی کیش تنها کافی نیست.' : 'حریف بعدش یه فرصت کوچیک داشت.'),
    (f) => (f.best ? `بهتر بود جای ${f.san}، ${f.best} رو بازی می‌کردی.` : null),
  ],
  mistake: [
    (f) => (f.best ? `${f.best} اینجا خیلی بهتر بود.` : 'می‌شد بهتر هم بازی کرد.'),
    (f) => {
      const cost = costClause(f)
      return cost ? `${cost} کم شد.` : null
    },
    (f) =>
      f.lostAdvantage
        ? 'قبلاً بهتر بودی و بعدش حریف جلو افتاد.'
        : f.mateAgainst
          ? 'بعدش مات نزدیک شد.'
          : 'حریف بعدش ادامهٔ روشنی داشت.',
    (f) => (f.best ? `بهتر بود جای ${f.san}، ${f.best} رو بازی می‌کردی.` : null),
    (f) => (f.thinkSeconds !== null && f.thinkSeconds <= 2 ? 'تو همون یکی دو ثانیه بازی کردی.' : null),
  ],
  blunder: [
    (f) => (f.best ? `${f.best} اینجا لازم بود.` : 'جای بهتری هم بود.'),
    (f) => {
      const cost = costClause(f)
      return cost ? `${cost} رفت.` : null
    },
    (f) =>
      f.check
        ? 'کیش داد، ولی کیش تنها کافی نیست.'
        : f.lostAdvantage
          ? 'قبلاً بهتر بودی و بعدش بازی برگشت به حریف.'
          : 'حریف بعدش راه روشنی داشت.',
    (f) => (f.best ? `بهتر بود جای ${f.san}، ${f.best} رو بازی می‌کردی.` : null),
    (f) => (f.mateAgainst ? 'بعدش ماتِ خودت نزدیک شد.' : null),
    (f) => (f.winningBefore ? 'موقعیت خوبی داشتی و همین‌جوری رهاش کردی.' : null),
    (f) =>
      f.thinkSeconds !== null && f.thinkSeconds < 2
        ? 'کمتر از دو ثانیه تصمیم گرفتی؛ همین کم بود.'
        : null,
  ],
}

type Tone = 'bookish' | 'colloquial'

/** Which of the two detail voices each coach speaks in. */
const TONE: Record<CoachId, Tone> = {
  ostad: 'bookish',
  arash: 'colloquial',
  mehrava: 'colloquial',
}

function detailsFor(group: Group, facts: Facts, tone: Tone): string[] {
  const pool = tone === 'colloquial' ? COLLOQUIAL_DETAILS : BOOKISH_DETAILS
  return pool[group]
    .map((detail) => detail(facts))
    .filter((line): line is string => Boolean(line))
}

interface Voice {
  open: Record<Group, string[]>
  close: Record<Group, string[]>
}

/**
 * Each coach's own words, by group.
 *
 * The opener and the closer are the voice; the detail between them is shared,
 * because a fact is not more or less true depending on who says it. What separates
 * the three is what they do with the fact: the professor turns it into a principle,
 * the competitor into a consequence, the companion into permission to keep playing.
 *
 * Each pool holds more variants than a usual game has moves of that class. The picker
 * still shifts past what earlier moves used, but a pool of three would run out in a
 * game with four blunders and then have to repeat no matter how it chose.
 *
 * One entry in every opener pool is an aside that names the move itself
 * («هوووم، اسب به خونهٔ h3…»), because that is how a person reacts: to the piece that
 * moved and where it landed, not only to the class the engine gave it. It is one
 * entry among several, so it appears now and then rather than on every move.
 */
const VOICES: Record<CoachId, Voice> = {
  ostad: {
    open: {
      book: [
        'این افتتاحیه هنوز از کتاب است.',
        'تا اینجا شروع بازی است، نه انتخاب تو.',
        'کتاب این حرکت را می‌شناسد.',
        'اینجا هنوز از حافظهٔ جمعی شطرنج نقل می‌کنی.',
        'هوووم، {piece} به خونهٔ {to}… از کتاب.',
      ],
      sharp: [
        'دقیق بود.',
        'این حرکت را موتور هم دوست دارد.',
        'همان چیزی را دیدی که باید.',
        '{san} انتخاب درستی بود.',
        'اینجا خوب دیدی.',
        'هوووم، {piece} به خونهٔ {to}… خوب نشست.',
      ],
      solid: [
        'قابل قبول بود.',
        'حرکت بدی نبود.',
        'نزدیک بودی.',
        '{san} را می‌شد بهتر هم بازی کرد، ولی نه خیلی.',
        'اینجا کار درستی کردی.',
        'هوووم، {piece} به خونهٔ {to}… بد نبود.',
      ],
      slip: [
        'اینجا کمی دقت کم شد.',
        'حواس‌پرتی بود، نه فاجعه.',
        'حرکت بد نیست، ولی بهترین نیست.',
        '{san} را با عجله زدی.',
        'یک چیز کوچک را جا انداختی.',
        'هوووم، {piece} به خونهٔ {to}… اینجا دقت لازم بود.',
      ],
      mistake: [
        'این یکی را باید می‌دیدی.',
        'اشتباه شد.',
        'موقعیت را جدی از دست دادی.',
        '{san} به حریف فرصت داد.',
        'اینجا رفتی توی تله.',
        'هوووم، {piece} به خونهٔ {to}… این یکی خوب نبود.',
      ],
      blunder: [
        'این حرکت سنگین بود.',
        'اینجا تقریباً بازی عوض شد.',
        'حیف شد.',
        'اینجا یک اشتباه بزرگ بود.',
        'این یکی سخت بود.',
        'اینجا یک لحظه غفلت کافی بود.',
        'هوووم، {piece} به خونهٔ {to}… این یکی سخت بود.',
      ],
    },
    close: {
      book: [
        'حالا که بازی تمام شده، بپرس این حرکت چه چیزی را می‌پوشاند.',
        'وقتی کتاب تمام شد، اصولش را با خودت ببر.',
        'اینجا فرصت خوبی بود که «چرا»ی حرکت را بفهمی.',
        'کتاب شروع را می‌گوید، نه وسط بازی را.',
      ],
      sharp: [
        'این را نگه دار: حرکت خوب چیزی می‌سازد، نه فقط چیزی را نمی‌بازد.',
        'در بازی بعد هم همین سؤال را بپرس: چه چیزی را تهدید می‌کنم؟',
        'حریف هم مجبور شد مشکل را حل کند.',
        'دقت را تکرار کن، نه حرکت را.',
        'این‌طور بازی کن: هر حرکت یک هدف داشته باشد.',
      ],
      solid: [
        'در بازی بعد، اول تهدید حریف را ببین.',
        'اگر وقت داشتی، گزینهٔ کیش و گرفتن را هم حساب کن.',
        'دقت همین است: یک قدم کوچک هر بار.',
        'خوب بود، ولی بهترین هنوز روی میز بود.',
        'یک لحظه بیشتر فکر کردن، همین بود که کم شد.',
      ],
      slip: [
        'سؤال درست این بود: این حرکت چه چیزی را تهدید می‌کند؟',
        'دفعهٔ بعد یک نفس بکش و گزینه‌های کیش، گرفتن و تهدید را بشمار.',
        'همین یک قدم بود که بازی را عوض کرد.',
        'دفعهٔ بعد اول تهدید حریف را ببین.',
        'کمی صبر و خیلی دقت؛ همین کم بود.',
      ],
      mistake: [
        'قبل از آن حرکت باید آخرین تهدید حریف را می‌دیدی.',
        'اشتباه‌ها همین‌جا درس می‌شوند: کدام مهره بی‌دفاع ماند؟',
        'این را در بازی بعد با دقت جبران کن.',
        'یک حرکت صبر بیشتر، این را عوض می‌کرد.',
        'دفاع را جدی بگیر؛ همین‌جا کم بود.',
      ],
      blunder: [
        'پیش از هر حرکت، سؤال آخر باید این باشد: بعدش حریف چه می‌کند؟',
        'این یکی را در دفترت بنویس.',
        'آرام باش؛ مهم‌تر از نتیجه، یاد گرفتن است.',
        'از اینجا به بعد فقط با دقت.',
        'هر حرکت را با تهدیدش بسنج.',
        'یک نفس بکش و دوباره بشمار.',
      ],
    },
  },
  arash: {
    open: {
      book: [
        'کتابه؛ هنوز بازی خودت شروع نشده.',
        'اینا رو حفظ نکن، بفهم.',
        'حریف هم همینو می‌دونه.',
        'هنوز داری از کتاب می‌خونی.',
        'خب، {piece} رفت خونهٔ {to}… کتابه.',
      ],
      sharp: [
        'آفرین، همین حرکت بود.',
        'حالا اینو ببین: دقیقاً همین.',
        'حریف باید جواب بده، خوبه.',
        '{san} رو خوب دیدی.',
        'اینو می‌پسندم.',
        'ببین، {piece} رفت خونهٔ {to}… خوب نشست.',
      ],
      solid: [
        'بد نبود، ولی بهترین هم نبود.',
        'خب، قبول.',
        'هنوز می‌تونی بهتر باشی.',
        '{san}؛ بد نیست.',
        'قبول، ولی نه عالی.',
        'خب، {piece} رفت خونهٔ {to}… قبوله.',
      ],
      slip: [
        'دقیق نبودی.',
        'همین‌جا کم آوردی.',
        'حواس‌پرت شدی.',
        '{san} رو شل بازی کردی.',
        'یه قدم عقب رفتی.',
        'ببین، {piece} رفت خونهٔ {to}… اینجا شل بود.',
      ],
      mistake: [
        'این اشتباه بود.',
        'چیکار کردی؟',
        'این یکی رو از دست دادی.',
        '{san}؟ جدی؟',
        'اینجا کم آوردی.',
        'خب، {piece} رفت خونهٔ {to}… این یکی نه.',
      ],
      blunder: [
        'این دیگه چی بود؟',
        'بازی رو دادی دست حریف.',
        'این یکی نه.',
        'این دیگه زیاده‌روی بود.',
        'این حرکت رو از کجا آوردی؟',
        'نه، این‌جوری نمی‌شه.',
        'ببین، {piece} رفت خونهٔ {to}… این یکی نه.',
      ],
    },
    close: {
      book: [
        'از خونهٔ کتاب که بیرون آمدی، بازی خودت شروع شد.',
        'دیگه منتظر حریف نمون.',
        'اینجا کسی برنده نشد؛ خودت بازی رو شروع کن.',
        'کتاب که تموم شد، تازه شروع می‌شه.',
      ],
      sharp: [
        'همین فشار رو در بازی بعد هم ادامه بده.',
        'نذاشتی نفس بگیره.',
        'خوب بازی کردی؛ حالا تکرارش کن.',
        'حریف رو عقب نگه داشتی.',
        'مسیرت درست بود، ادامه بده.',
      ],
      solid: [
        'دفعهٔ بعد سریع‌تر تصمیم نگیر.',
        'دفعهٔ بعد همه‌چیز رو روی میز بذار، بعد حرکت کن.',
        'تو بازی بعد، حواست باشه.',
        'یه کم دقیق‌تر، همین.',
        'بهترین رو می‌خواستی، نه قبول رو.',
      ],
      slip: [
        'دفعهٔ بعد هدیه نده.',
        'دفعهٔ بعد یه ثانیه بیشتر فکر کن.',
        'جبرانش کن، ولی تکرارش نکن.',
        'تو بازی بعد بیدارتر باش.',
        'اینو تو بازی بعد جبران کن.',
      ],
      mistake: [
        'دیگه این اشتباه رو نکن.',
        'حریف بو کرد؛ ولی دست‌پاچه نشو.',
        'این یکی رو بذار حساب اشتباه‌هات.',
        'دفاع رو جدی بگیر.',
        'خون‌سرد باش و جبران کن.',
      ],
      blunder: [
        'دفعهٔ بعد بیدارتر باش!',
        'بازی هنوز تموم نشده بود؛ ولی دیگه آسون نده.',
        'روی هر حرکت فکر کن، نه فقط این یکی.',
        'جدی بگیر.',
        'از اینجا باید محکم‌تر بازی می‌کردی.',
        'همین اشتباه رو دوباره نکن.',
      ],
    },
  },
  mehrava: {
    open: {
      book: [
        'تا اینجا همه‌چیز طبق کتابه.',
        'این حرکت رو خیلی‌ها بازی می‌کنن.',
        'فعلاً همه‌چیز مرتبه.',
        'اینجا هنوز مسیر آشناس.',
        '{piece} رفت خونهٔ {to}… آشناست.',
      ],
      sharp: [
        'چه خوب!',
        'این یکی رو عالی زدی.',
        'دقیقاً همینو می‌خواستیم.',
        '{san} قشنگ بود.',
        'آفرین!',
        '{piece} رفت خونهٔ {to}… چه خوب.',
      ],
      solid: [
        'خوب بود!',
        'قابل قبوله.',
        'نزدیک بودی.',
        '{san} بد نبود.',
        'خوب پیش میری.',
        '{piece} رفت خونهٔ {to}… خوب بود.',
      ],
      slip: [
        'نزدیک بود!',
        'اشکالی نداره، حرکت بدی نبود.',
        'کمی از راه فاصله گرفتی.',
        '{san} خوب بود، ولی نه بهترین.',
        'یه فرصت کوچیک دادی، مهم نیست.',
        '{piece} رفت خونهٔ {to}… نزدیک بود.',
      ],
      mistake: [
        'این یکی درست نبود.',
        'همه اشتباه می‌کنن.',
        'کمی از دستت رفت.',
        '{san} به حریف ادامه داد.',
        'این یکی سخت شد.',
        '{piece} رفت خونهٔ {to}… این یکی نشد.',
      ],
      blunder: [
        'این یکی خیلی سخت بود.',
        'اشکالی نداره، اتفاق می‌افته.',
        'این یکی گرون بود.',
        'اینجا یه اشتباه بزرگ شد.',
        'اینجا شوکه شدم.',
        'این یکی رو رها کردی.',
        '{piece} رفت خونهٔ {to}… این یکی سخت بود.',
      ],
    },
    close: {
      book: [
        'حالا کم‌کم بازی خودت شروع شد.',
        'نگران نباش، ادامه بده.',
        'هر بازی‌ای از یه جایی به بعد مال خودته.',
        'با آرامش ادامه بده.',
      ],
      sharp: [
        'همین حس رو یادت نگه دار.',
        'داری خوب پیش میری.',
        'خیلی خوب بود، واقعاً.',
        'به خودت افتخار کن.',
        'همین‌جوری ادامه بده.',
      ],
      solid: [
        'اشکالی نداره، بازی بعدی جبرانش می‌کنی.',
        'کم‌کم دقیق‌تر می‌شی.',
        'همین که فکر می‌کردی کافیه.',
        'یه قدم بهتر، همین.',
        'وقت داری، ادامه بده.',
      ],
      slip: [
        'ولی کافی بود، نگران نباش.',
        'از این یکی یاد بگیر و برو جلو.',
        'هنوز بازی سر جاش بود.',
        'دفعهٔ بعد دقیق‌تر باش.',
        'خون‌سرد باش، خوب می‌شی.',
      ],
      mistake: [
        'نگران نباش، جبرانش می‌کنی.',
        'قدم بعدی رو محکم بردار.',
        'اینو یاد بگیر و ادامه بده.',
        'بازی تموم شد، ولی درسش موند.',
        'یه نفس بکش، دوباره نگاه کن.',
      ],
      blunder: [
        'نفس بکش؛ بازی بعدی از نو شروع می‌شه.',
        'هر اشتباه یه درسه؛ همینو ببر.',
        'رهاش نکن، ادامه بده.',
        'دوباره تمرکز کن.',
        'جبرانش می‌کنی، باور کن.',
        'قدم بعدی رو آروم بردار.',
      ],
    },
  },

}

/**
 * The lines for moments that are about the position and not about move quality.
 *
 * A mate is not an "excellent move" and a threefold repetition is not a "mistake":
 * they end the game, and the coach that keeps grading them sounds like it was not
 * watching. These take priority over the class lines whenever the situation is known.
 */
interface SpecialVoice {
  mate: string[]
  draw: string[]
  repetition: string[]
}

const SPECIALS: Record<CoachId, SpecialVoice> = {
  ostad: {
    mate: [
      'مات! با {san} بازی را بستی.',
      'مات! {san} آخرین حرکت بازی بود.',
      'مات! پایان تمیزی بود.',
    ],
    draw: ['بازی مساوی شد ({reason}).', 'این یکی مساوی است: {reason}.'],
    repetition: [
      'این موقعیت قبلاً هم آمده بود؛ یک بار دیگر تکرار شود، بازی مساوی می‌شود.',
      'دو بار همین موقعیت شد؛ تکرار سوم بازی را مساوی می‌کند.',
    ],
  },
  arash: {
    mate: [
      'مات! با {san} حریف رو خوابوندی.',
      'تموم شد؛ {san} و مات.',
      'مات! همین رو می‌خواستم.',
    ],
    draw: ['مساوی شد ({reason}).', 'بازی مساوی: {reason}.'],
    repetition: [
      'این موقعیت تکراریه؛ یک بار دیگه و بازی مساوی می‌شه.',
      'داری تکرار می‌کنی؛ مواظب باش.',
    ],
  },
  mehrava: {
    mate: ['مات! با {san} بازی تموم شد. عالی بود!', 'مات! خوب بازی کردی.'],
    draw: ['بازی مساوی شد ({reason}). هر دو خوب بازی کردید.', 'مساوی! {reason}.'],
    repetition: [
      'این موقعیت دوباره تکرار شد؛ یک بار دیگه مساوی می‌شه.',
      'همین موقعیت بود؛ یک بار دیگه و مساوی.',
    ],
  },
}

/** Why the game is drawn, in words a reader who has never seen the rule can follow. */
function drawReason(situation: CoachSituation): string {
  if (situation.stalemate) return 'پات شدن حریف'
  if (situation.threefold) return 'سه بار تکرار موقعیت'
  if (situation.fiftyMove) return 'پنجاه حرکت بدون گرفتن یا حرکت سرباز'
  if (situation.insufficient) return 'کم بودن مهره‌ها برای مات'
  return 'تکرار موقعیت'
}

function specialLine(
  coachId: CoachId,
  situation: CoachSituation,
  seedBase: string,
): string | null {
  const voice = SPECIALS[coachId]
  const pick = (pool: string[], slot: string) => pool[hashSeed(`${seedBase}|${slot}`) % pool.length]
  if (situation.mateDelivered) return pick(voice.mate, 'mate')
  if (situation.stalemate || situation.threefold || situation.insufficient || situation.fiftyMove) {
    return pick(voice.draw, 'draw').replace('{reason}', drawReason(situation))
  }
  if (situation.repetition) return pick(voice.repetition, 'repetition')
  return null
}

/**
 * What each coach says while the game is still inside a named opening.
 *
 * The name comes from the lessons data, so it is the same name the lessons page
 * uses for the same line. Said only on book moves: once the engine stops calling
 * the move theory, the name of the opening is no longer the most useful thing to
 * say about it.
 */
const OPENING_LINES: Record<CoachId, string[]> = {
  ostad: [
    'این حرکت از کتاب است؛ الان در «{opening}» هستیم.',
    'کتاب اینجا «{opening}» است؛ به جای حفظ کردن، نقشهٔ آن را بفهم.',
    '«{opening}»؛ تا اینجا مسیر شناخته‌شده است.',
  ],
  arash: [
    'کتاب است؛ الان تو «{opening}» هستیم.',
    'این «{opening}» است؛ حریف هم می‌دونه.',
    '«{opening}»؛ از اینجا به بعد رو خودت بازی کن.',
  ],
  mehrava: [
    'الان تو «{opening}» هستیم؛ همه‌چیز مرتبه.',
    'این حرکت از «{opening}» میاد.',
    '«{opening}»؛ مسیر آشناست.',
  ],
}

/** A small stable hash, so a seed string becomes an index without any randomness. */
function hashSeed(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

interface Picks {
  open: number
  detail: number
  close: number
}

function rawPicks(coachId: CoachId, facts: Facts, group: Group, seedBase: string): Picks {
  const voice = VOICES[coachId]
  const details = detailsFor(group, facts, TONE[coachId])
  return {
    open: hashSeed(`${seedBase}|open`) % voice.open[group].length,
    detail: details.length > 0 ? hashSeed(`${seedBase}|detail`) % details.length : -1,
    close: hashSeed(`${seedBase}|close`) % voice.close[group].length,
  }
}

/** The next index that none of the earlier sentences used, when there is one. */
function shifted(index: number, count: number, avoid: number[]): number {
  if (count < 2 || avoid.length === 0) return index
  let next = index
  for (let attempt = 0; attempt < count && avoid.includes(next); attempt += 1) {
    next = (next + 1) % count
  }
  return next
}

/** The same rule for a detail pool, which is chosen by text rather than by index. */
function shiftedText(index: number, pool: string[], used: Set<string>): number {
  if (pool.length < 2) return index
  let next = index
  for (let attempt = 0; attempt < pool.length && used.has(pool[next]); attempt += 1) {
    next = (next + 1) % pool.length
  }
  return next
}

/** The line a coach says about a move. */
export function coachLine(coachId: CoachId, input: CoachLineInput): string {
  const facts = factsOf(input.move, input.mover)
  const seedRoot = `${input.gameKey}|${coachId}|${input.move.ply}`
  if (input.situation) {
    const special = specialLine(coachId, input.situation, seedRoot)
    if (special) return fill(special, facts)
  }
  const group = groupOf(input.move.class)
  if (input.opening && group === 'book') {
    const pool = OPENING_LINES[coachId]
    return pool[hashSeed(`${seedRoot}|opening`) % pool.length].replace(
      '{opening}',
      input.opening.name,
    )
  }
  const seedFor = (move: AnalysisMove) =>
    `${input.gameKey}|${coachId}|${move.ply}|${group}`
  const picks = rawPicks(coachId, facts, group, seedFor(input.move))

  const voice = VOICES[coachId]
  const opens = voice.open[group]
  const closers = voice.close[group]
  const details = detailsFor(group, facts, TONE[coachId])

  /*
   * Replays the earlier moves of this class and records what each one actually
   * showed, not what it would have shown alone. The difference matters: the first
   * blunder may have been shifted off its raw pick because of an even earlier one,
   * and a later move that only avoided the raw picks would then repeat the shift.
   */
  const usedOpens: number[] = []
  const usedCloses: number[] = []
  const usedDetails = new Set<string>()
  for (const move of input.history ?? []) {
    if (groupOf(move.class) !== group) continue
    const earlierFacts = factsOf(move, input.mover)
    const raw = rawPicks(coachId, earlierFacts, group, seedFor(move))
    usedOpens.push(shifted(raw.open, opens.length, usedOpens))
    usedCloses.push(shifted(raw.close, closers.length, usedCloses))

    const pool = detailsFor(group, earlierFacts, TONE[coachId])
    if (pool.length > 0) {
      usedDetails.add(pool[shiftedText(raw.detail, pool, usedDetails)])
    }
  }

  const open = fill(opens[shifted(picks.open, opens.length, usedOpens)], facts)
  const close = fill(closers[shifted(picks.close, closers.length, usedCloses)], facts)
  const detail =
    details.length > 0
      ? details[shiftedText(picks.detail, details, usedDetails)]
      : null

  return [open, detail, close].filter((part): part is string => Boolean(part)).join(' ')
}

/** What a coach says before any move is picked. */
export function coachIntro(coachId: CoachId): string {
  switch (coachId) {
    case 'arash':
      return 'یه حرکت انتخاب کن؛ رک و راست درباره‌اش حرف بزنیم.'
    case 'mehrava':
      return 'یه حرکت انتخاب کن؛ با هم آروم نگاهش می‌کنیم.'
    default:
      return 'یک حرکت را از فهرست انتخاب کن تا با هم ببینیم چه اتفاقی افتاده.'
  }
}

/** Every coach, for a picker that does not want to import the personas itself. */
export const COACH_IDS = COACHES.map((coach) => coach.id)
