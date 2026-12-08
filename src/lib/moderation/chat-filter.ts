/**
 * What the chat refuses to store.
 *
 * A blocklist is a blunt instrument: it can only reject what somebody already
 * wrote down, and a determined sender can always work around a word list. It is
 * here because the site is responsible for what it publishes, and the common
 * cases — sexual content, the usual Persian and Latin profanity, and mentions of
 * Iranian political and religious authorities — should be stopped before they
 * become a stored row that somebody has to moderate.
 *
 * Matching runs on a folded copy of the text: Arabic ي/ك are folded to Persian
 * ی/ک, diacritics, tatweel, zero-width characters and bidi marks are dropped,
 * Latin is lowercased, and the usual leetspeak substitutions are undone. Persian
 * terms are matched anywhere in the text with spacing and punctuation removed
 * (suffixes attach, and "س ک س" is the same word as "سکس"); Latin terms are
 * matched per word so "anal" cannot fire inside "analysis".
 */

export type ChatBlockCategory = 'sexual' | 'abuse' | 'forbidden'

export const CHAT_BLOCKED_MESSAGE =
  'پیام شما شامل محتوایی است که در این سایت مجاز نیست.'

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
  'حرومزاده',
  'حرامزاده',
  'کونی',
  'کصکش',
  'کیر',
  'کص',
  'fuck',
  'motherfucker',
  'bitch',
  'slut',
  'whore',
  'rape',
]

/**
 * Mentions of Iranian political and religious authorities.
 *
 * The site is not a forum for this and the operator carries the answer for what
 * it publishes, so the chat refuses the topic entirely rather than trying to
 * judge whether a sentence is praise or insult. Titles are on the list as well
 * as names: "امام" and "حضرت" catch most of the ways the names are written,
 * while bare first names like علی or حسین are left alone because they are also
 * ordinary people's names.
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
  'khamenei',
  'khomeini',
  'ayatollah',
  'supreme leader',
  'imam',
]

const ADULT_HOSTS = [  'pornhub',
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
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
}

const LATIN_SUFFIXES = ['', 's', 'es', 'ed', 'ing', 'er', 'ers']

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

function latinWordMatches(term: string, words: Set<string>): boolean {
  for (const suffix of LATIN_SUFFIXES) {
    if (words.has(`${term}${suffix}`)) return true
  }
  return false
}

function matches(term: string, folded: string, squeezed: string, words: Set<string>): boolean {
  const normalized = compact(fold(term))
  if (!normalized) return false
  if (/^[a-z0-9]+$/.test(normalized)) return latinWordMatches(normalized, words)
  return squeezed.includes(normalized)
}

/**
 * The verdict for one chat message.
 *
 * The categories are checked in order; the message that comes back is the same
 * whichever term matched, because echoing the matched word would turn the reply
 * into a hint about the list.
 */
export function filterChatText(input: string): ChatFilterResult {
  const folded = fold(input)
  const squeezed = compact(folded)
  const words = new Set(folded.split(/[^\p{L}\p{N}]+/gu).filter(Boolean))

  if (ADULT_HOSTS.some((host) => folded.includes(host))) {
    return { allowed: false, category: 'sexual' }
  }
  for (const term of SEXUAL_TERMS) {
    if (matches(term, folded, squeezed, words)) return { allowed: false, category: 'sexual' }
  }
  for (const term of ABUSE_TERMS) {
    if (matches(term, folded, squeezed, words)) return { allowed: false, category: 'abuse' }
  }
  for (const term of FORBIDDEN_TERMS) {
    if (matches(term, folded, squeezed, words)) return { allowed: false, category: 'forbidden' }
  }
  return { allowed: true }
}
