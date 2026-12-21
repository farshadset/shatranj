/**
 * What the site refuses to store as user-written text.
 *
 * ── READ THIS BEFORE ADDING A FIELD A USER CAN TYPE INTO ────────────────────
 *
 * Every user-writable string that can be shown to another person (or to an
 * administrator) must pass through `filterChatText` on the server, at the point
 * where it is stored, not only in the form that sent it:
 *
 *   - chat messages        chess rooms (`supabase-room-service.sendChatMessage`,
 *                          `room-store.sendChatMessage`) and the classroom
 *                          (`postClassroomChat`)
 *   - usernames            registration, rename, Google sign-in
 *                          (`lib/profile/username.ts`)
 *   - player display names room create/join (`supabase-room-service`)
 *   - club name/tag/text   create and update (`lib/clubs/service.ts` runs
 *                          `validateClubInput`, which filters)
 *   - club hub name/tag    create (`lib/club-hub/service.ts` runs
 *     and description      `validateHubClubInput`, which filters)
 *   - club challenge text  sending a challenge (`lib/clubs/challenges.ts` runs
 *                          `validateClubChallengeInput`, which filters)
 *   - classroom names      host name, participant name and room title
 *                          (`lib/classroom/classroom-service.ts`)
 *
 * A new input that skips this is a new way to publish what the list exists to
 * stop. Add the call site here when you add one, and add the field to
 * `tests/e2e/chat-filter-pure.spec.ts`.
 *
 * ── What it is ──────────────────────────────────────────────────────────────
 *
 * A blocklist is a blunt instrument: it can only reject what somebody already
 * wrote down, and a determined sender can always work around a word list. It is
 * here because the site is responsible for what it publishes, and the common
 * cases — sexual content, the usual Persian and Latin profanity, and mentions of
 * Iranian political and religious authorities and Islamic religious terms —
 * should be stopped before they become a stored row that somebody has to
 * moderate.
 *
 * Iranian law (press and computer-crime rules, and the way they are enforced)
 * treats insults to religion and to the country's authorities as the operator's
 * problem, which is why that category is blocked outright rather than judged.
 * The list is deliberately broad: respectful mentions are refused too, because
 * the chat is not a place where the difference can be judged reliably.
 *
 * ── How matching works ──────────────────────────────────────────────────────
 *
 * Matching runs on a folded copy of the text: Arabic ي/ك are folded to Persian
 * ی/ک, diacritics, tatweel, zero-width characters and bidi marks are dropped,
 * Latin is lowercased, and the usual leetspeak substitutions are undone.
 *
 * Long terms are matched anywhere in the text with spacing and punctuation
 * removed (suffixes attach, and "س ک س" is the same word as "سکس").
 *
 * Short terms are matched against whole words only, so "کس" cannot fire inside
 * "کسب و کار" or the name "کسری", and "کون" cannot fire inside "سکون". Words are
 * compared after squeezing repeated letters ("کیییر" is "کیر", "fuuuck" is
 * "fuck") and after joining runs of spaced single letters ("f u c k").
 *
 * Latin terms are matched per word so "anal" cannot fire inside "analysis".
 */

export type ChatBlockCategory = 'sexual' | 'abuse' | 'forbidden'

export const CHAT_BLOCKED_MESSAGE =
  'پیام شما شامل محتوایی است که در این سایت مجاز نیست.'

/** The message a form shows when a name or description is refused. */
export const NAME_BLOCKED_MESSAGE =
  'این متن شامل کلمه یا موضوعی است که در این سایت مجاز نیست.'

const SEXUAL_TERMS = [
  'سکس',
  'سکسی',
  'پورن',
  'پورنو',
  'ارگاسم',
  'شهوانی',
  'خودارضایی',
  'لاواط',
  'روسپی',
  'جنده',
  'قحبه',
  'فاحشه',
  'هرزه',
  'شونبول',
  'بکارت',
  'porn',
  'porno',
  'xxx',
  'sex',
  'sexy',
  'sexual',
  'hentai',
  'nude',
  'naked',
  'blowjob',
  'handjob',
  'cumshot',
  'pussy',
  'dick',
  'boobs',
  'tits',
  'onlyfans',
  'escort',
]

const ABUSE_TERMS = [
  'مادرجنده',
  'مادرقحبه',
  'حرومزاده',
  'حرامزاده',
  'کونی',
  'کونکش',
  'کصکش',
  'کسکش',
  'کیر',
  'کص',
  'کس',
  'کون',
  'جقی',
  'جق',
  'خایه',
  'لاشی',
  'پدرسگ',
  'دیوث',
  'شرموطه',
  'کاکاسیاه',
  'گایید',
  'گاییدن',
  'fuck',
  'motherfucker',
  'bitch',
  'shit',
  'asshole',
  'bastard',
  'slut',
  'whore',
  'rape',
  'cock',
  'cunt',
  'nigger',
  'nigga',
  'faggot',
  'retard',
  'hitler',
  'nazi',
  'pedophile',
  'pedo',
  'kir',
]

/**
 * Mentions of Iranian political and religious authorities, and the Islamic
 * terms the operator is answerable for.
 *
 * The site is not a forum for this and the operator carries the answer for what
 * it publishes, so the chat refuses the topic entirely rather than trying to
 * judge whether a sentence is praise or insult. Titles are on the list as well
 * as names: "امام" and "حضرت" catch most of the ways the names are written,
 * while bare first names like علی or حسین are left alone because they are also
 * ordinary people's names.
 *
 * "الله" is matched as a whole word only (see WHOLE_WORD_TERMS): it sits inside
 * everyday words like "انشالله", and refusing the polite phrase would punish
 * ordinary conversation without adding protection.
 */
const FORBIDDEN_TERMS = [
  'خامنه‌ای',
  'خامنه ای',
  'خمینی',
  'آیت‌الله',
  'آیت الله',
  'ولی فقیه',
  'رهبر انقلاب',
  'رهبر معظم',
  'امام',
  'ائمه',
  'معصوم',
  'حضرت',
  'اهل بیت',
  'قرآن',
  'قران',
  'پیامبر',
  'پیغمبر',
  'اسلام',
  'مسلمان',
  'مسلمون',
  'الله',
  'جمهوری اسلامی',
  'مرتد',
  'کافر',
  'کفار',
  'مقدس',
  'مقدسات',
  'وهابی',
  'شیعه',
  'سنی',
  'سلفی',
  'بهایی',
  'بهاییت',
  'یهودی',
  'صهیونیست',
  'اسرائیل',
  'اسراییل',
  'khamenei',
  'khomeini',
  'ayatollah',
  'supreme leader',
  'imam',
  'quran',
  'koran',
  'prophet',
  'islam',
  'islamic republic',
  'islamist',
  'muslim',
  'israel',
  'zionist',
]

/**
 * Terms short or common enough that they must match a whole word, never a
 * prefix: "کس" starts "کسب", "کسر", "کسی" and "کسری", and "الله" lives inside
 * "انشالله".
 */
const WHOLE_WORD_TERMS = new Set(['کس', 'کص', 'کون', 'الله', 'سنی'])

const ADULT_HOSTS = [
  'pornhub',
  'xvideos',
  'xhamster',
  'xnxx',
  'onlyfans',
  'redtube',
  'youporn',
  'brazzers',
]

const ARABIC_FOLD: Record<string, string> = {
  'ي': 'ی',
  'ى': 'ی',
  'ك': 'ک',
  'ة': 'ه',
  'ۀ': 'ه',
  'أ': 'ا',
  'إ': 'ا',
  'آ': 'ا',
  'ؤ': 'و',
  'ئ': 'ی',
}

const IGNORED = /[\u064B-\u065F\u0670\u0640\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/

const LEET: Record<string, string> = {
  '@': 'a',
  '$': 's',
  '0': 'o',
  '1': 'i',
  '2': 'z',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '6': 'g',
  '7': 't',
  '8': 'b',
  '9': 'g',
  '!': 'i',
  '|': 'l',
}

const LATIN_SUFFIXES = ['', 's', 'es', 'ed', 'ing', 'er', 'ers', 'y', 'ies']

export interface ChatFilterResult {
  allowed: boolean
  category?: ChatBlockCategory
}

function fold(text: string): string {
  let out = ''
  for (const ch of text.normalize('NFKC').toLowerCase()) {
    if (IGNORED.test(ch)) continue
    out += ARABIC_FOLD[ch] ?? ch
  }
  return out
    .split('')
    .map((ch) => LEET[ch] ?? ch)
    .join('')
}

function compact(text: string): string {
  return text.replace(/[^\p{L}\p{N}]+/gu, '')
}

/** Every run of the same letter squeezed to one: "fuuuck" -> "fuck". */
function squeezeRepeats(text: string): string {
  return text.replace(/(\p{L})\1+/gu, '$1')
}

/**
 * Runs of single-character words joined back together: "f u c k" -> "fuck".
 * Only runs of one-letter tokens, so "I am a cat" does not become one word.
 */
function joinsSpacedLetters(text: string): string[] {
  const tokens = text.split(/[^\p{L}\p{N}]+/gu).filter(Boolean)
  const joined: string[] = []
  let run = ''
  for (const token of tokens) {
    if (token.length === 1) {
      run += token
      continue
    }
    if (run.length > 1) joined.push(run)
    run = ''
  }
  if (run.length > 1) joined.push(run)
  return joined
}

interface Folded {
  text: string
  squeezed: string
  words: string[]
  squeezedWords: string[]
  spacedRuns: string[]
}

function prepare(input: string): Folded {
  const text = fold(input)
  const words = text.split(/[^\p{L}\p{N}]+/gu).filter(Boolean)
  return {
    text,
    squeezed: compact(text),
    words,
    squeezedWords: words.map(squeezeRepeats),
    spacedRuns: joinsSpacedLetters(text),
  }
}

function matchesLatin(term: string, folded: Folded): boolean {
  for (const suffix of LATIN_SUFFIXES) {
    const target = `${term}${suffix}`
    if (folded.words.includes(target)) return true
    if (target.length >= 3 && folded.squeezedWords.includes(target)) return true
  }
  return folded.spacedRuns.some(
    (run) => run.includes(term) || squeezeRepeats(run).includes(term),
  )
}

/**
 * A run of single letters can only be somebody spelling a word out ("س ک س"),
 * so a run that starts with the term counts: nobody writes "س ک س ب" by accident.
 */
function spacedRunMatches(term: string, folded: Folded): boolean {
  const squeezedTerm = squeezeRepeats(term)
  return folded.spacedRuns.some((run) => {
    const squeezedRun = squeezeRepeats(run)
    return squeezedRun === squeezedTerm || squeezedRun.startsWith(squeezedTerm)
  })
}

function hasRepeatedLetter(value: string): boolean {
  return /(\p{L})\1/u.test(value)
}

function matchesPersian(term: string, folded: Folded): boolean {
  const normalized = compact(fold(term))
  if (!normalized) return false
  const wholeWordOnly = WHOLE_WORD_TERMS.has(term)
  const squeezedTerm = squeezeRepeats(normalized)
  const termHasRepeat = hasRepeatedLetter(normalized)

  if (folded.squeezed.includes(normalized) && normalized.length >= 4 && !wholeWordOnly) {
    return true
  }

  for (const word of folded.squeezedWords) {
    // A term that itself repeats a letter is compared unsqueezed: "بهایی"
    // must not match the ordinary word "بهای" (price) once both are squeezed.
    if (word === squeezedTerm && (wholeWordOnly || !termHasRepeat)) return true
    // Short terms at a word's start ("کیرم", "کصشر") but never for the ones in
    // WHOLE_WORD_TERMS: "کسب" is not "کس".
    if (!wholeWordOnly && normalized.length <= 3 && word.startsWith(normalized)) {
      return true
    }
  }

  if (spacedRunMatches(normalized, folded)) return true

  // Long terms anywhere, suffixes attached: "خامنه‌ای", "مادرجنده‌ها".
  if (normalized.length >= 4 && !wholeWordOnly) {
    // Only the text is squeezed, never the term (see above).
    if (squeezeRepeats(folded.squeezed).includes(normalized)) return true
  }
  return false
}

function matches(term: string, folded: Folded): boolean {
  const normalized = compact(fold(term))
  if (!normalized) return false
  if (/^[a-z0-9]+$/.test(normalized)) return matchesLatin(normalized, folded)
  return matchesPersian(term, folded)
}

/**
 * The verdict for one piece of user text.
 *
 * The categories are checked in order; the message that comes back is the same
 * whichever term matched, because echoing the matched word would turn the reply
 * into a hint about the list.
 */
export function filterChatText(input: string): ChatFilterResult {
  const folded = prepare(input)

  if (ADULT_HOSTS.some((host) => folded.text.includes(host))) {
    return { allowed: false, category: 'sexual' }
  }
  for (const term of SEXUAL_TERMS) {
    if (matches(term, folded)) return { allowed: false, category: 'sexual' }
  }
  for (const term of ABUSE_TERMS) {
    if (matches(term, folded)) return { allowed: false, category: 'abuse' }
  }
  for (const term of FORBIDDEN_TERMS) {
    if (matches(term, folded)) return { allowed: false, category: 'forbidden' }
  }
  return { allowed: true }
}

/** Whether a piece of text may be stored at all, for the call sites that only need yes/no. */
export function isAllowedUserText(input: string): boolean {
  return filterChatText(input).allowed
}
