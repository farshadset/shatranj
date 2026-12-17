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
  /** Which seat the reader played, so the coach can tell their moves from the opponent's. */
  readerColor?: 'white' | 'black' | null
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
  if (facts.chanceLost >= 1) return 'یه خرده از شانس بردت'
  if (facts.cp > 0) return 'یه خرده از برتری'
  return null
}

/** The verdict words a detail can repeat from an opener. */
const VERDICT_WORDS = new Set([
  'بهتر',
  'اشتباه',
  'گران',
  'خوب',
  'بد',
  'دقیق',
  'درست',
  'فرصت',
  'کتاب',
  'قبول',
])

/** The word without its comparative or indefinite ending, so بهتری/بهترین meet بهتر. */
function verdictStem(word: string): string {
  const clean = word.replace(/[^\p{L}\p{N}]/gu, '')
  if (clean.endsWith('ین')) return clean.slice(0, -2)
  if (clean.endsWith('ی')) return clean.slice(0, -1)
  return clean
}

function verdictWords(line: string): string[] {
  return line
    .split(/\s+/)
    .map(verdictStem)
    .filter((word) => VERDICT_WORDS.has(word))
}

/** Whether opener and detail judge the move in the same word. */
function sharesVerdict(open: string, detail: string): boolean {
  const openWords = verdictWords(open)
  return verdictWords(detail).some((word) => openWords.includes(word))
}

/** Whether the opener already said what this detail would say again. */
function repeatsWords(open: string, detail: string, facts: Facts): boolean {
  if (open.includes(facts.san) && detail.includes(facts.san)) return true
  if (
    facts.piece !== 'سرباز' &&
    open.includes(facts.piece) &&
    detail.includes(facts.piece)
  ) {
    return true
  }
  return false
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
/**
 * The middle sentence: what the move actually did, measured, in spoken Persian.
 *
 * Every line returns null when its premise is false rather than writing around it,
 * and the caller drops the nulls before choosing. A detail that says "the best move
 * was X" in a position with no engine answer would be the review inventing a fact,
 * which is the one thing this whole page exists not to do.
 */
const DETAILS: Record<Group, Detail[]> = {
  book: [],
  sharp: [
    () => 'دقیقاً همون حرکتی بود که موتور پیشنهاد می‌داد.',
    (f) => (f.mate ? 'راه مات رو دیدی.' : 'چیزی از دست ندادی.'),
    (f) =>
      f.castle
        ? 'قلعه رفتی؛ هم شاه امن شد هم رخ وارد بازی شد.'
        : f.capture
          ? `با ${f.piece} به موقع ضربه زدی.`
          : `${f.piece} رو خونهٔ درستی گذاشتی.`,
    (f) =>
      f.check
        ? 'کیش هم دادی و حریف رو مجبور کردی جواب بده.'
        : 'نوبت رو هم از دست ندادی.',
  ],
  solid: [
    (f) => (f.best ? `${f.best} انتخاب بهتری بود، ولی اختلافش کمه.` : 'انتخاب خوبی بود.'),
    (f) => {
      const cost = costClause(f)
      return cost ? `فقط ${cost} کم شد.` : 'چیزی از دست ندادی.'
    },
    () => 'موقعیت رو نگه داشتی.',
  ],
  slip: [
    (f) => (f.best ? `${f.best} بهتر بود.` : 'حرکت بهتری هم بود.'),
    (f) => {
      const cost = costClause(f)
      return cost ? `${cost} کم شد.` : null
    },
    (f) => (f.check ? 'کیش دادی، ولی کیش تنها کافی نبود.' : 'حریف بعدش می‌تونست جلو بیفته.'),
    (f) => (f.best ? `به جای ${f.san}، بهتر بود ${f.best} بازی می‌کردی.` : null),
  ],
  mistake: [
    (f) => (f.best ? `${f.best} خیلی بهتر بود.` : 'می‌شد بهتر هم بازی کرد.'),
    (f) => {
      const cost = costClause(f)
      return cost ? `${cost} کم شد.` : null
    },
    (f) =>
      f.lostAdvantage
        ? 'قبلاً جلو بودی و بعدش حریف جلو افتاد.'
        : f.mateAgainst
          ? 'بعدش خطر مات شدن برات جدی شد.'
          : 'حریف بعدش مسیر روشنی داشت.',
    (f) => (f.best ? `به جای ${f.san}، بهتر بود ${f.best} بازی می‌کردی.` : null),
    (f) => (f.thinkSeconds !== null && f.thinkSeconds <= 2 ? 'فقط یکی دو ثانیه فکر کردی.' : null),
  ],
  blunder: [
    (f) => (f.best ? `${f.best} لازم بود.` : 'جای بهتری هم بود.'),
    (f) => {
      const cost = costClause(f)
      return cost ? `${cost} کم شد.` : null
    },
    (f) =>
      f.check
        ? 'کیش دادی، ولی کیش تنها کافی نبود.'
        : f.lostAdvantage
          ? 'قبلاً جلو بودی و بعدش ورق برگشت.'
          : 'حریف بعدش بازی راحتی داشت.',
    (f) => (f.best ? `به جای ${f.san}، بهتر بود ${f.best} بازی می‌کردی.` : null),
    (f) => (f.mateAgainst ? 'بعدش خطر مات شدن جدی شد.' : null),
    (f) => (f.winningBefore ? 'موقعیت خوبی داشتی و همین‌جوری رهاش کردی.' : null),
    (f) =>
      f.thinkSeconds !== null && f.thinkSeconds < 2
        ? 'زیر دو ثانیه فکر کردی؛ این حرکت عجله‌ای بود.'
        : null,
  ],
}

function detailsFor(group: Group, facts: Facts): string[] {
  return DETAILS[group]
    .map((detail) => detail(facts))
    .filter((line): line is string => Boolean(line))
}

/** How much the opponent gave up, said as their loss rather than the reader's. */
function opponentCost(facts: Facts): string | null {
  if (facts.chanceLost >= 25) return 'بخش بزرگی از برتری‌اش رو از دست داد'
  if (facts.chanceLost >= 10) return 'بخش خوبی از برتری‌اش رو از دست داد'
  if (facts.cp > 0) return 'یه خرده از برتری‌اش رو از دست داد'
  return null
}

/**
 * The middle sentence about the opponent's move.
 *
 * The same measured facts, turned around: what cost the mover winning chances is an
 * opportunity for the reader, and the engine's preferred move is named as the one
 * the opponent did not find rather than as a correction of the reader, who did not
 * play this move at all.
 */
const OPPONENT_DETAILS: Record<Group, Detail[]> = {
  book: [],
  sharp: [
    (f) => `${f.san} انتخاب خوبی بود.`,
    (f) => (f.check ? 'کیش هم داد؛ حواست به شاه باشه.' : 'فشار رو روی تو آورد.'),
    (f) => (f.capture ? 'یه مهره گرفت؛ مراقب مهره‌هات باش.' : null),
  ],
  solid: [
    (f) => `${f.san} بد نبود.`,
    () => 'وضعیت رو همون‌طور که بود نگه داشت.',
  ],
  slip: [
    (f) => (f.best ? `${f.san} دقیق نبود؛ ${f.best} رو داشت.` : `${f.san} دقیق نبود.`),
    (f) => {
      const cost = opponentCost(f)
      return cost ? `${cost}.` : null
    },
  ],
  mistake: [
    (f) => (f.best ? `${f.san} اشتباه بود؛ ${f.best} بهتر بود.` : `${f.san} اشتباه بود.`),
    (f) => {
      const cost = opponentCost(f)
      return cost ? `${cost}.` : null
    },
    (f) => (f.winningBefore ? 'نزدیک بود برتری‌اش رو از دست بدهد.' : null),
  ],
  blunder: [
    (f) => (f.best ? `${f.san} گران بود؛ ${f.best} رو داشت.` : `${f.san} گران بود.`),
    (f) => {
      const cost = opponentCost(f)
      return cost ? `${cost}.` : null
    },
    (f) => (f.winningBefore ? 'برتری‌اش رو با همین حرکت رها کرد.' : null),
    (f) => (f.check ? 'کیش داد، ولی کیش خوبی نبود.' : null),
  ],
}

function opponentDetailsFor(group: Group, facts: Facts): string[] {
  return OPPONENT_DETAILS[group]
    .map((detail) => detail(facts))
    .filter((line): line is string => Boolean(line))
}

interface Voice {
  open: Record<Group, string[]>
  close: Record<Group, string[]>
  /** The same two slots for the opponent's moves: the reader did not play them. */
  opponentOpen: Record<Group, string[]>
  opponentClose: Record<Group, string[]>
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
  babak: {
    open: {
      book: [
        'اینجا هنوز تو کتاب افتتاحیه هستیم.',
        'این حرکت شناخته‌شده‌ست؛ حریف هم همین رو می‌دونه.',
        'اینا رو حفظ نکن، ایده‌ش رو بفهم.',
        'تا اینجا مسیر کتابه.',
        'خب، {piece} رفت خونهٔ {to}… این هم از کتابه.',
      ],
      sharp: [
        'آفرین، این حرکت درست بود.',
        'خوب دیدی؛ همین درست بود.',
        'حریف حالا باید جواب درستی پیدا کنه.',
        '{san} انتخاب خوبی بود.',
        'این حرکت رو دوست دارم.',
        'ببین، {piece} رفت خونهٔ {to}… خوب نشست.',
      ],
      solid: [
        'بد نبود، ولی بهتر هم می‌شد.',
        'قبولش دارم.',
        'نزدیک بود، ولی بهتر هم می‌شد.',
        '{san}؛ بد نیست.',
        'خوب بود، ولی نه بهترین.',
        'خب، {piece} رفت خونهٔ {to}… قبوله.',
      ],
      slip: [
        'اینجا دقتت کمی کم شد.',
        'حواس‌پرت شدی، ولی فاجعه نیست.',
        'حرکت بدی نبود، ولی بهتر هم می‌شد.',
        '{san} دقیق نبود.',
        'یه فرصت کوچیک از دستت رفت.',
        'ببین، {piece} رفت خونهٔ {to}…',
      ],
      mistake: [
        'این یکی اشتباه بود.',
        'اینجا اشتباه کردی.',
        'این حرکت به حریف برتری داد.',
        '{san}؟ اینجا باید بهتر نگاه می‌کردی.',
        'یه اشتباه بود، ولی بازی تموم نشده.',
        'خب، {piece} رفت خونهٔ {to}…',
      ],
      blunder: [
        'این حرکت برات گرون بود.',
        'اینجا موقعیت عوض شد.',
        'این یکی سنگین بود.',
        'اینجا اشتباه بزرگی کردی.',
        'حیف شد؛ این حرکت رو نمی‌خواستیم.',
        'بعد از این حرکت، بازی برای حریف باز شد.',
        'ببین، {piece} رفت خونهٔ {to}…',
      ],
    },
    close: {
      book: [
        'این‌ها تازه اول کاره؛ ادامه‌ش رو خودت بساز.',
        'وقتی از تئوری خارج شدیم، اصولش رو با خودت ببر.',
        'با حوصله پیش برو؛ بازی تازه داره شروع می‌شه.',
      ],
      sharp: [
        'همین‌طور محکم ادامه بده.',
        'عالی بود؛ همین رو تکرار کن.',
        'همین تمرکز رو نگه دار.',
        'بازی هنوز تموم نشده؛ پیش برو.',
        'دفعهٔ بعد هم همین‌قدر خوب بازی کن.',
      ],
      solid: [
        'دفعهٔ بعد یه کم بیشتر فکر کن.',
        'همهٔ گزینه‌ها رو ببین، بعد حرکت کن.',
        'هر حرکت یک فرصت تازه است؛ پیش برو.',
        'یه کم بیشتر فکر کن، همین.',
        'به کم راضی نشو؛ بیشتر بخواه.',
      ],
      slip: [
        'دفعهٔ بعد صفحه رو دقیق‌تر بررسی کن.',
        'نفس عمیقی بکش و گزینه‌ها رو دوباره مرور کن.',
        'درسش رو بگیر و نگران نباش.',
        'دفعهٔ بعد با حوصله‌تر باش.',
        'این رو جبران کن.',
      ],
      mistake: [
        'دفعهٔ بعد قبل از حرکت، صفحه رو دقیق‌تر بررسی کن.',
        'به هر حرکت کمی بیشتر فکر کن.',
        'حالا با حوصله جبران کن.',
        'از این اشتباه یاد بگیر.',
        'خون‌سرد باش و جبران کن.',
        'این اشتباه رو یادداشت کن.',
      ],
      blunder: [
        'نفس بکش و از اینجا محکم‌تر بازی کن.',
        'قبل از هر حرکت، صفحه رو دقیق‌تر بررسی کن.',
        'هنوز بازی تموم نشده؛ جبران کن.',
        'این اشتباه رو تکرار نکن.',
        'روی هر حرکت فکر کن، نه فقط حرکت آخر.',
      ],
    },
    opponentOpen: {
      book: [
        'حریف هم داره از کتاب بازی می‌کنه.',
        'این هم یه حرکت کتابیه.',
        'افتتاحیه ادامه داره.',
      ],
      sharp: [
        'حریف خوب بازی کرد.',
        'این حرکت حریف خوب بود.',
        'حریف حرکت درست رو دید.',
      ],
      solid: [
        'حریف حرکت بدی نزد.',
        'حریف بد بازی نکرد.',
        'حریف وضعیت رو عوض نکرد.',
      ],
      slip: [
        'حریف یه لحظه حواسش پرت شد.',
        'حریف بهترین حرکت رو نزد.',
        'این حرکت حریف بهترین نبود.',
      ],
      mistake: [
        'حریف اشتباه کرد.',
        'این حرکت حریف درست نبود.',
        'حریف یه قدم اشتباه برداشت.',
      ],
      blunder: [
        'حریف اشتباه بزرگی کرد.',
        'حریف بی‌احتیاطی کرد.',
        'این حرکت از حریف گران تمام شد.',
      ],
    },
    opponentClose: {
      book: [
        'موقعیت هنوز تو مسیر شناخته‌شده‌ست.',
        'صبر کن بازی باز بشه.',
        'حرف تازه‌ای در این موقعیت نیست.',
      ],
      sharp: [
        'حواست به حرکاتش باشه.',
        'دفاع رو جدی بگیر.',
        'ادامهٔ بازی رو با دقت ببین.',
      ],
      solid: [
        'پیش برو، چیزی از دست نرفته.',
        'نوبت توست که بهتر بازی کنی.',
        'حواست رو جمع کن، بازی نزدیکه.',
      ],
      slip: [
        'این فرصت رو جدی بگیر.',
        'فرصت رو همین الان جدی بگیر.',
        'فرصت کوچیکی به دستت اومد؛ از دستش نده.',
      ],
      mistake: [
        'از این فرصت استفاده کن، تا دیر نشده.',
        'حالا وقت خوبیه برای فکر کردن.',
        'فرصت خوبیه؛ با دقت ادامه بده.',
      ],
      blunder: [
        'این فرصت رو از دست نده.',
        'حالا نوبت توست؛ محکم بازی کن.',
        'فرصت خوبیه؛ با دقت ادامه بده.',
        'وقت خوبیه؛ با تمرکز ادامه بده.',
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
  /** The same moment when it was the opponent who delivered it. */
  mated: string[]
  draw: string[]
  repetition: string[]
}

const SPECIALS: Record<CoachId, SpecialVoice> = {
  babak: {
    mate: [
      'مات! با {san} بازی رو تموم کردی.',
      'مات شد؛ {san} آخرین حرکت بازی بود.',
      'مات! خوب تمومش کردی.',
    ],
    mated: [
      'حریف با {san} ماتت کرد؛ بازی تموم شد.',
      'مات شدی؛ {san} آخرین حرکت حریف بود.',
      'بازی با مات حریف تموم شد؛ ازش درس بگیر.',
    ],
    draw: ['بازی مساوی شد: {reason}.', 'این بازی مساوی تموم شد: {reason}.'],
    repetition: [
      'این موقعیت تکراریه؛ یک بار دیگه و بازی مساوی می‌شه.',
      'همین موقعیت دوباره تکرار شد؛ مراقب باش.',
    ],
  },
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
  babak: [
    'آره، شروع بازی «{opening}»؛ بهتر از این نمی‌شه.',
    'این «{opening}»‌ست؛ حرکت تمیزی بود.',
    'تو خط «{opening}» هستیم؛ همین مسیر درسته.',
    '«{opening}»؛ ایدهٔ اصلیش رو ببین و ادامه بده.',
    'این حرکت از «{opening}» میاد؛ حریف هم همین رو می‌دونه.',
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

/** Why the game is drawn, in words a reader who has never seen the rule can follow. */
function drawReason(situation: CoachSituation, reader: boolean): string {
  if (situation.stalemate) return reader ? 'پات شدن حریف' : 'پات شدی'
  if (situation.threefold) return 'سه بار تکرار موقعیت'
  if (situation.fiftyMove) return 'پنجاه حرکت بدون گرفتن یا حرکت سرباز'
  if (situation.insufficient) return 'کم بودن مهره‌ها برای مات'
  return 'تکرار موقعیت'
}

function specialLine(
  coachId: CoachId,
  situation: CoachSituation,
  seedBase: string,
  reader: boolean,
): string | null {
  const voice = SPECIALS[coachId]
  const pick = (pool: string[], slot: string) =>
    pool[hashSeed(`${seedBase}|${slot}`) % pool.length]
  if (situation.mateDelivered) return pick(reader ? voice.mate : voice.mated, 'mate')
  if (situation.stalemate || situation.threefold || situation.insufficient || situation.fiftyMove) {
    return pick(voice.draw, 'draw').replace('{reason}', drawReason(situation, reader))
  }
  if (situation.repetition) return pick(voice.repetition, 'repetition')
  return null
}

interface Picks {
  open: number
  detail: number
  close: number
}

function rawPicks(
  coachId: CoachId,
  facts: Facts,
  group: Group,
  seedBase: string,
  reader: boolean,
): Picks {
  const voice = VOICES[coachId]
  const opens = reader ? voice.open[group] : voice.opponentOpen[group]
  const closers = reader ? voice.close[group] : voice.opponentClose[group]
  const details = reader ? detailsFor(group, facts) : opponentDetailsFor(group, facts)
  return {
    open: hashSeed(`${seedBase}|open`) % opens.length,
    detail: details.length > 0 ? hashSeed(`${seedBase}|detail`) % details.length : -1,
    close: hashSeed(`${seedBase}|close`) % closers.length,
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
  if (pool.length === 0) return -1
  const start = index % pool.length
  if (pool.length < 2) return start
  let next = start
  for (let attempt = 0; attempt < pool.length && used.has(pool[next]); attempt += 1) {
    next = (next + 1) % pool.length
  }
  return next
}

/** The line a coach says about a move. */
export function coachLine(coachId: CoachId, input: CoachLineInput): string {
  const facts = factsOf(input.move, input.mover)
  const group = groupOf(input.move.class)
  const seedRoot = `${input.gameKey}|${coachId}|${input.move.ply}`
  const isReaderMove = (move: AnalysisMove) =>
    !input.readerColor || move.color === input.readerColor
  const reader = isReaderMove(input.move)

  if (input.situation) {
    const special = specialLine(coachId, input.situation, seedRoot, reader)
    if (special) return fill(special, facts)
  }

  if (input.opening && group === 'book') {
    const pool = OPENING_LINES[coachId]
    return pool[hashSeed(`${seedRoot}|opening`) % pool.length].replace(
      '{opening}',
      input.opening.name,
    )
  }

  const seedFor = (move: AnalysisMove) =>
    `${input.gameKey}|${coachId}|${move.ply}|${group}`
  const voice = VOICES[coachId]
  const opens = reader ? voice.open[group] : voice.opponentOpen[group]
  const closers = reader ? voice.close[group] : voice.opponentClose[group]
  const details = reader ? detailsFor(group, facts) : opponentDetailsFor(group, facts)
  const picks = rawPicks(coachId, facts, group, seedFor(input.move), reader)

  /*
   * Replays the earlier moves of this class *and this side* and records what each one
   * actually showed, not what it would have shown alone. The side matters: the
   * reader's pool and the opponent's are different lengths, so an index from one
   * says nothing about the other.
   */
  const usedOpens: number[] = []
  const usedCloses: number[] = []
  const usedDetails = new Set<string>()
  for (const move of input.history ?? []) {
    if (groupOf(move.class) !== group || isReaderMove(move) !== reader) continue
    const earlierFacts = factsOf(move, input.mover)
    const raw = rawPicks(coachId, earlierFacts, group, seedFor(move), reader)
    usedOpens.push(shifted(raw.open, opens.length, usedOpens))
    usedCloses.push(shifted(raw.close, closers.length, usedCloses))

    const pool = reader
      ? detailsFor(group, earlierFacts)
      : opponentDetailsFor(group, earlierFacts)
    if (pool.length > 0) {
      usedDetails.add(pool[shiftedText(raw.detail, pool, usedDetails)])
    }
  }

  const openText = fill(opens[shifted(picks.open, opens.length, usedOpens)], facts)
  // The opener has already named the piece or the move in some variants; a detail
  // that names it again reads as a stutter ("cxd5 خوب بود. cxd5 هم انتخاب موتور
  // بود."). Those details are used only when nothing else fits.
  const fresh = details.filter(
    (detail) =>
      !repeatsWords(openText, detail, facts) &&
      !sharesVerdict(openText, detail),
  )
  const detailPool = fresh.length > 0 ? fresh : details
  const detailIndex = shiftedText(picks.detail, detailPool, usedDetails)
  const detail = detailIndex >= 0 ? detailPool[detailIndex] : null

  const closeText = (closer: string) => fill(closer, facts)
  // The closer is advice, so it may echo the verdict word by accident ("خوب نشست.
  // ... خوب بازی کردی"). Those are skipped while another closer is left.
  const closeOk = (line: string) =>
    !sharesVerdict(openText, line) &&
    !(detail !== null && sharesVerdict(detail, line))
  const closeChoices = closers
    .map((_, index) => index)
    .filter((index) => closeOk(closeText(closers[index])))
  const closePool = closeChoices.length > 0 ? closeChoices : closers.map((_, index) => index)
  const closeStart = picks.close % closePool.length
  let closeIndex = closePool[closeStart]
  for (
    let attempt = 0;
    attempt < closePool.length && usedCloses.includes(closeIndex);
    attempt += 1
  ) {
    closeIndex = closePool[(closeStart + attempt + 1) % closePool.length]
  }
  const close = closeText(closers[closeIndex])

  // A detail that names the move already carries the verdict ("Kg8 اشتباه بود؛
  // Rd8 بهتر بود."), so an opener that only repeats it ("این یکی از حریف درست
  // نبود.") is dropped. The opener still leads when the detail is about the cost or
  // the position, where it is the only thing that gives the sentence a subject.
  const open =
    detail && (detail.includes(facts.san) || sharesVerdict(openText, detail))
      ? ''
      : openText

  return [open, detail, close].filter((part): part is string => Boolean(part)).join(' ')
}

/** What a coach says before any move is picked. */
/** What each coach says before a move is picked. */
const INTROS: Record<CoachId, string> = {
  babak: 'یه حرکت انتخاب کن؛ با هم نگاهش می‌کنیم و ازش یاد می‌گیریم.',
}

export function coachIntro(coachId: CoachId): string {
  return INTROS[coachId]
}

/** Every coach, for a picker that does not want to import the personas itself. */
export const COACH_IDS = COACHES.map((coach) => coach.id)
