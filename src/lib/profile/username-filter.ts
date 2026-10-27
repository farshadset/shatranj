/**
 * Username profanity/obscenity filter.
 * Normalizes common evasion tricks (Arabic/Persian lookalikes, leetspeak, zero-width)
 * and blocks offensive/vulgar usernames in Persian and English.
 */

const ZERO_WIDTH = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

const ARABIC_TO_PERSIAN: Record<string, string> = {
  'ي': 'ی',
  'ك': 'ک',
  'ۀ': 'ه',
  'ة': 'ه',
  'ؤ': 'و',
  'إ': 'ا',
  'أ': 'ا',
  'آ': 'آ',
};

const LEET: Record<string, string> = {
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
  '@': 'a',
  '$': 's',
  '!': 'i',
};

function normalizeForFilter(input: string): string {
  let s = input
    .toLowerCase()
    .replace(ZERO_WIDTH, '')
    .replace(/\s+/g, '');
  
  // replace arabic chars
  s = s.replace(/[\u0622\u0627\u0623\u0625]/g, 'ا');
  s = s.replace(/[\u064A\u06CC]/g, 'ی'); // arabic yeh and farsi yeh
  s = s.replace(/\u0643/g, 'ک'); // kaf arabic
  s = s.replace(/\u0629/g, 'ه');
  s = s.replace(/[\u0649\u06D2]/g, 'ی');
  
  // leetspeak
  s = s.split('').map(c => LEET[c] ?? c).join('');
  
  // remove punctuation/diacritics except letters/digits/persian
  s = s.replace(/[^a-z\u0600-\u06FF0-9]/g, '');
  
  return s;
}

// Curated list for usernames (more aggressive than general text)
const PERSIAN_BAD = [
  // common slurs/vulgar
  'کس', 'کص', 'کون', 'کیر', 'جنده', 'فاحشه', 'قحبه', 'هرزه',
  'سگ', 'پدرسگ', 'مادرجنده', 'کسکش', 'کصکش', 'کونکش', 'کیرم',
  'کیری', 'جقی', 'جق', 'لاشی', 'حرومزاده', 'حرامزاده', 'ناجنس',
  'گایید', 'گاییدن', 'بکارت', 'شونبول', 'خایه', 'بیخایه',
  'کصلیس', 'کونی', 'جندهخونه', 'کسننه', 'کسخل',
];

const ENGLISH_BAD = [
  'fuck', 'fucker', 'fucking', 'shit', 'bitch', 'asshole', 'bastard',
  'dick', 'cock', 'pussy', 'cunt', 'whore', 'slut', 'nigger', 'nigga',
  'fag', 'faggot', 'retard', 'idiot', // be careful - some words context dependent
  'hitler', 'nazi', // extremist references often blocked on public sites
  'pedophile', 'pedo',
];

const PHRASE_PATTERNS = [
  /motherfuck/,
  /sonofabitch/,
  /cock.?sucker/,
];

export function isProfaneUsername(username: string): boolean {
  if (!username) return false;
  const normalized = normalizeForFilter(username);
  if (!normalized) return false;
  
  // check exact/contains for persian
  for (const bad of PERSIAN_BAD) {
    const badNorm = normalizeForFilter(bad);
    if (normalized.includes(badNorm)) {
      return true;
    }
  }
  
  // check english
  for (const bad of ENGLISH_BAD) {
    if (normalized.includes(bad)) {
      return true;
    }
  }
  
  // patterns
  for (const pattern of PHRASE_PATTERNS) {
    if (pattern.test(normalized)) {
      return true;
    }
  }
  
  // very short aggressive patterns
  if (normalized === 'sex' || normalized === 'porn') {
    return true;
  }
  
  return false;
}

export function getProfanityReason(): string {
  return 'این نام کاربری شامل کلمات نامناسب یا توهین‌آمیز است.';
}
