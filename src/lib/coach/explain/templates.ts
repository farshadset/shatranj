import { hashSeed, type Group } from './names'
import type { Concept, ConceptKind } from './types'

/**
 * The words a coach can put around a fact.
 *
 * Nothing here decides anything: the concept detector has already proven what the
 * position contains, and a template is used only when every placeholder it asks for
 * is a fact the detector supplied. The voice is short and plain on purpose: one or
 * two sentences, the name of the idea when it has one (فورک، پین، مات), and no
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
  reply: string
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

const GROUP_OPENERS: Record<Group, string[]> = {
  book: [
    'این حرکت جزو کتاب شروع بازیه.',
    'این یکی از حرکت‌های شناخته‌شدهٔ شروع بازیه.',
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
    'مات شد. {san} بازی را تموم کرد.',
    'مات! {san} آخرین حرکت بود.',
    'شاه جای فرار نداشت؛ {san} مات کرد.',
  ],
  'back-rank': [
    'مراقب صف آخر باش؛ مات از {square} میاد.',
    'مات صف آخر در راهه؛ {square} را ببین.',
    'تهدید مات صف آخر داری؛ {square} خانهٔ کلیدیه.',
  ],
  'mate-threat': [
    'تهدید مات روی {square} داری؛ می‌تونی حریف را مات کنی.',
    'یک حرکت تا مات مونده؛ {square} را ببین.',
    'مات در یک حرکت تهدید می‌شه؛ حریف باید جواب بده.',
  ],
  'double-check': [
    'کیش دوگانه. دو مهره هم‌زمان شاه را تهدید می‌کنن؛ دفاع سخته.',
    'کیش دوگانه؛ {piece} و مهرهٔ دیگری هم‌زمان شاه را تهدید می‌کنن.',
    'دو تهدید هم‌زمان روی شاه؛ تنها جواب، حرکت شاهه.',
  ],
  'discovered-check': [
    'کیش کشف شده. {piece} کنار رفت و راه کیش باز شد.',
    'کیش کشف شده؛ تهدید از مهرهٔ پشت {piece} میاد.',
    'کیش کشف شده؛ {piece} کنار رفت و مهرهٔ پشتش کیش داد.',
  ],
  fork: [
    'فورک. {piece} {from} هم {target} را می‌بینه هم {behind}.',
    'چنگال؛ {piece} هم‌زمان {targets} را تهدید می‌کنه.',
    'فورک؛ {targets} هم‌زمان تهدید می‌شن.',
    'چنگال. {piece} هم‌زمان این‌ها را تهدید می‌کنه: {targets}.',
  ],
  pin: [
    'پین. {target} به {behind} دوخته شده و نمی‌تونه تکان بخوره.',
    'سنجاق؛ {target} اگر جابه‌جا بشه، راه {behind} باز می‌شه.',
    'پین؛ {piece} از {from} {target} را قفل کرده.',
    'سنجاق؛ {target} در بنده و پشتش {behind} ایستاده.',
  ],
  skewer: [
    'سیخ. {target} در تیره و پشتش {behind}.',
    'سیخ؛ اگر {target} فرار کنه، {behind} در تیر می‌مونه.',
    'سیخ؛ {piece} از {from} دو مهره را روی یک خط گرفته: {target} و {behind}.',
    'سیخ؛ {piece} {target} و {behind} را به سیخ کشیده.',
  ],
  hanging: [
    '{piece} در {from} بی‌دفاعه؛ حریف می‌تونه بزندش.',
    'این مهره بی‌دفاعه؛ می‌شه زدش.',
    '{piece} را رها کردی؛ در {from} بی‌دفاعه و کسی دفاعش نمی‌کنه.',
  ],
  exposed: [
    '{piece} در {from} هدف مهرهٔ ارزان‌تره؛ حتی با دفاع هم ضرر داره.',
    'مهرهٔ ارزان‌تر {piece} را تهدید می‌کنه؛ این خانه امن نیست.',
    'این خانه برای {piece} امن نیست؛ مهرهٔ ارزان‌تر تهدیدش می‌کنه.',
  ],
  promotion: [
    'ارتقا. سرباز {piece} شد.',
    'ارتقا؛ سرباز به آخر رسید و {piece} شد.',
    'ارتقا به {piece}؛ حالا مهرهٔ قوی‌تری داری.',
  ],
  'en-passant': [
    'آن پاسان؛ سرباز حریف را در عبور گرفتی.',
    'آن پاسان؛ سرباز را در حال عبور زدی.',
    'آن پاسان؛ سرباز حریف را از خانهٔ کنارش گرفتی.',
  ],
  castle: [
    '{target}. شاه امن شد و رخ وارد بازی شد.',
    '{target} رفتی؛ شاه امن تر است.',
    '{target}؛ دو مهره هم‌زمان فعال شدند.',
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
  slip: [
    '{best} بهتر بود.',
    'حریف با {reply} جواب می‌ده.',
  ],
  mistake: [
    '{best} بهتر بود.',
    '{reply} تهدید حریفه.',
  ],
  blunder: [
    '{best} بهتر بود.',
    '{reply} جواب حریفه؛ باید جبران کنی.',
  ],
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

function conceptLine(concept: Concept, base: TemplateFacts, seed: string): string | null {
  return pick(CONCEPT_LINES[concept.kind], conceptFacts(concept, base), seed)
}

export interface BuildLinesInput {
  concepts: Concept[]
  facts: TemplateFacts
  group: Group
  seedBase: string
  opening: string | null
  best: string | null
  reply: string | null
}

export interface BuiltLines {
  lines: string[]
  reasons: string[]
}

export function buildLines(input: BuildLinesInput): BuiltLines {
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
  const concepts = input.concepts.filter(
    (concept) => concept.kind !== 'hanging' || badMove,
  )

  if (concepts.length > 0) {
    for (const [index, concept] of concepts.entries()) {
      if (lines.length >= 2) break
      push(conceptLine(concept, input.facts, `${input.seedBase}|concept|${index}`), true)
    }
  } else {
    push(pick(GROUP_OPENERS[input.group], input.facts, `${input.seedBase}|open`))
    if (input.best || input.reply) {
      const pool = FALLBACK_DETAILS[input.group].filter(
        (line) =>
          (input.best !== null && line.includes('{best}')) ||
          (input.reply !== null && line.includes('{reply}')),
      )
      push(
        pick(
          pool,
          { ...input.facts, best: input.best ?? '', reply: input.reply ?? '' },
          `${input.seedBase}|detail`,
        ),
        true,
      )
    }
  }

  if (
    input.best &&
    (input.group === 'slip' || input.group === 'mistake' || input.group === 'blunder') &&
    lines.length < 2
  ) {
    push(`${input.best} بهتر بود.`, true)
  }

  return { lines, reasons }
}
