/**
 * Reads a spoken chess command and says which move was meant.
 *
 * A pure function on purpose: everything hard about voice control is knowing what
 * was said, and that part has nothing to do with a microphone, a browser or a board.
 * Kept apart from both so it can be tested by handing it strings, which is the only
 * way this can be tested at all — a real browser cannot hear anything, and a test
 * that cannot hear is a test of nothing.
 *
 * The grammar it accepts is deliberately small, because a grammar that has to cover
 * every way a person might phrase a request is one nobody can get right. What it takes
 * is a piece and a square, in either order, with anything optional between them:
 *
 *   "بده شاه به خونه b4"      "شاه بره همونجا"
 *   "اسب به سی 3"            "رخ f7"            "پیاده e4"
 *   "فیل رو بی چهار بره"      "وزیر رو به d1 ببر"
 *
 * Persian is written with the letters it is most often written with — پ and ب and ی
 * and ک — and the recogniser returns a mixture, so every word here is accepted in
 * several spellings. "خونه", "خانه" and "خونه‌ی" are one word to a person and three
 * different byte sequences to a matcher.
 */

import type { Square } from 'chess.js'

/** The pieces a command can name, and what they are called in chess.js. */
export type VoicePiece = 'k' | 'q' | 'r' | 'b' | 'n' | 'p'

/**
 * What the recogniser heard, read as an intent.
 *
 * `from` is left null on purpose. Almost nobody says "the knight on g1 goes to f3";
 * they say "the knight goes to f3". Which knight is worked out by asking the board,
 * which knows where the knights are, and reporting a guess back would be worse than
 * letting it be right. A command that names two squares is accepted and used as
 * "from, to", because sometimes someone does say the origin.
 */
export interface VoiceMoveIntent {
  piece: VoicePiece
  to: Square
  from: Square | null
}

/**
 * The names each piece answers to.
 *
 * Deliberately many spellings per piece rather than a fuzzy matcher: the recogniser
 * is consistent about *which* letters it returns for a sound, it is not consistent
 * about which spelling of the same word it picks, so the set is what has to be wide.
 * The longer spellings come first where one is a prefix of another, so "اسب" is not
 * eaten by a shorter entry.
 */
const PIECE_WORDS: Array<{ piece: VoicePiece; words: string[] }> = [
  { piece: 'k', words: ['شاه', 'شه', 'ك', 'ک', 'king'] },
  { piece: 'q', words: ['وزیر', 'وزیره', 'queen', 'کوئین'] },
  { piece: 'r', words: ['رخ', 'لاک', 'قلاپ', 'rook'] },
  { piece: 'b', words: ['فیل', 'Bishop', 'اسقپ'] },
  { piece: 'n', words: ['اسب', 'اسبان', 'sabz', 'sab', 'نایت', 'knight', 'منش'] },
  // A second English spelling each, because an English recogniser is as inconsistent
  // about which spelling of "knight" it prefers as a Persian one is about "اسب".
  { piece: 'b', words: ['bishop'] },
  { piece: 'p', words: ['پیاده', 'سرباز', 'pawn', 'مهره'] },
]

/**
 * The letters of a file, as the recogniser spells them out loud.
 *
 * Persian speakers say "بی چهار" far more often than they say "b4", and a recogniser
 * asked for `fa-IR` will not produce a Latin letter at all — it returns "بی". So the
 * file and rank are read from the Persian names, with the Latin ones accepted too for
 * a player who says the algebraic notation, or whose browser hands back Latin even
 * when it was asked for Persian.
 *
 * Only the Persian spellings are listed: `normalise` folds the Arabic ي and ك onto
 * their Persian forms before anything gets here, so listing both would only mean two
 * keys fighting over one word.
 */
const FILE_WORDS: Record<string, string> = {
  // Latin, the notation itself.
  a: 'a', b: 'b', c: 'c', d: 'd', e: 'e', f: 'f', g: 'g', h: 'h',
  // Persian names for the files.
  ای: 'e',
  // The a-file, spelled the way a letter is named. It has to be here because
  // "ای" is the name of both the a-file and the e-file in Persian and the two cannot
  // be told apart by sound, so one of them has to go. The a-file keeps «الف» and the
  // Latin "a"; the e-file would otherwise have no spoken spelling at all.
  الف: 'a', الفا: 'a',
بی: 'b', ب: 'b',
  سی: 'c', س: 'c',
  دی: 'd', د: 'd',
  // "اف" is the letter's name; "فی" is how it is said in a hurry, and it is what the
  // panel's own example uses, so it has to be here or the example does not work.
  اف: 'f', فی: 'f', ف: 'f',
  جی: 'g', ج: 'g',
  اچ: 'h', هاچ: 'h',
}

/**
 * The ranks, as they are said and as they come back.
 *
 * The homophones are not decoration. A recogniser transcribes sound, not meaning, and
 * Persian has a lot of near-neighbours: "چهار" comes back as "فور", "هشت" as "حشت",
 * "پنج" as "بنج". Every one of those was heard on a real microphone during
 * development — "سرباز به دی فور" is a pawn going to d4, and a parser that only knows
 * "چهار" cannot see it. The homophones below are the ones that actually turned up.
 *
 * The single letters are here because a recogniser frequently drops a vowel, turning
 * "دی" into "د". They are safe to accept as whole words because the lookup is on
 * whole tokens: a lone "د" is not something the middle of a Persian sentence produces.
 */
const RANK_WORDS: Record<string, string> = {
  // Persian digits, as written and as they are read.
  '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8',
  '1': '1', '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8',
  یک: '1', دو: '2', سه: '3', چهار: '4', پنج: '5', شش: '6', هفت: '7', هشت: '8',
  // Near-neighbours heard on a real microphone.
  یه: '1', ایک: '1', وای: '1',
  دوا: '2',
  چار: '4', فور: '4', چور: '4', چو: '4',
  بنج: '5',
  شیش: '6', شیه: '6',
  هیت: '7',
  حشت: '8', هیشت: '8',
  // And the English names, which arrive when the browser answers in English.
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8',
}

/** Digits a recogniser hands back for a Persian utterance: Persian and Arabic-Indic. */
const ARABIC_DIGITS: Record<string, string> = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
}

/**
 * Strips what a recogniser adds around the words and what a Persian writer varies
 * between them.
 *
 * Arabic and Persian letters that a reader treats as one letter are folded together,
 * as are the three shapes of ی and ک and the ة/ه ending. Zero-width joiners and the
 * Arabic tatweel are removed: a recogniser sprinkles them through ordinary words and
 * a matcher that has not heard of them matches nothing at all.
 */
function normalise(text: string): string {
  return text
    .replace(/[-‏‪-‮﻿]/g, '')
    .replace(/ـ/g, '')
    .replace(/[يى]/g, 'ی')
    .replace(/[كک]/g, 'ک')
    .replace(/ۀ/g, 'ه')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (digit) => ARABIC_DIGITS[digit] ?? digit)
    .replace(/[۰-۹]/g, (digit) => ARABIC_DIGITS[digit] ?? digit)
    .toLowerCase()
    .replace(/[؟?!.،,:;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function isSquareFile(value: string): boolean {
  return /^[a-h]$/.test(value)
}

function isSquareRank(value: string): boolean {
  return /^[1-8]$/.test(value)
}

/** Every square named in the text, in the order it was said. */
function findSquares(text: string): Square[] {
  const words = text.split(' ').filter(Boolean)
  const found: Square[] = []

  // Written as one token: "b4", "e2", and the Persian digit spellings of the same.
  for (const word of words) {
    const candidate = word.replace(/[^a-h۰-۹0-9]/gi, '')
    if (candidate.length !== 2) continue
    const file = candidate[0]
    const rank = candidate[1]
    if (isSquareFile(file) && isSquareRank(rank)) {
      found.push(`${file}${rank}` as Square)
      continue
    }
  }
  if (found.length > 0) return found

  // Said as two words: "بی چهار", "b 4".
  for (let index = 0; index + 1 < words.length; index += 1) {
    const file = FILE_WORDS[words[index]]
    const rank = RANK_WORDS[words[index + 1]]
    if (file && rank) found.push(`${file}${rank}` as Square)
  }
  return found
}

function findPiece(text: string): VoicePiece | null {
  // Longest spelling first, so that a word that is a prefix of another is matched as
  // the whole thing: "سرباز" must not be found first as the "س" of something else.
  let best: { piece: VoicePiece; length: number } | null = null
  for (const entry of PIECE_WORDS) {
    for (const word of entry.words) {
      if (!text.includes(word)) continue
      if (!best || word.length > best.length) {
        best = { piece: entry.piece, length: word.length }
      }
    }
  }
  return best?.piece ?? null
}

/**
 * Why a phrase was not a move.
 *
 * Kept apart from the result because these need saying differently. A phrase with no
 * piece in it is somebody talking, and the right answer to that is silence. A phrase
 * with a piece and no square is somebody who has been understood and half-misheard —
 * they said "pawn to D four" and "four" came back as a word nobody knows — and the
 * right answer to that is a sentence, because otherwise they will say it again the
 * same way and watch nothing happen again.
 */
export type VoiceParseFailure = 'empty' | 'no-piece' | 'no-square'

export type VoiceParseResult =
  | { ok: true; intent: VoiceMoveIntent }
  | { ok: false; reason: VoiceParseFailure }

/**
 * What to say to somebody whose move was not understood.
 *
 * Persian, because that is the language of the player who did not get their move
 * played, whatever language they were speaking.
 */
const FAILURE_MESSAGE: Record<VoiceParseFailure, string> = {
  empty: '',
  'no-piece': '',
  'no-square': 'مهره را شناختم ولی خانه را نه. مثل «پیاده به دی ۴» بگو.',
}

/**
 * Reads one spoken phrase, and says what was missing if it was not a move.
 *
 * The reason matters for more than a message. Distinguishing "heard a piece but not a
 * square" from "heard nothing" is the difference between telling a player to speak
 * more clearly and telling them nothing, and only the first of those is worth the
 * words.
 */
export function parseVoiceCommand(phrase: string): VoiceParseResult {
  const text = normalise(phrase)
  if (!text) return { ok: false, reason: 'empty' }

  const piece = findPiece(text)
  if (!piece) return { ok: false, reason: 'no-piece' }

  const squares = findSquares(text)
  if (squares.length === 0) return { ok: false, reason: 'no-square' }

  // Two squares is a player who named where the piece is as well as where it is
  // going. Which of the two is the origin is decided by the board, not here: this
  // function does not know where anything is, and guessing would be a coin flip.
  if (squares.length === 1) {
    return { ok: true, intent: { piece, to: squares[0], from: null } }
  }
  return {
    ok: true,
    intent: { piece, to: squares[squares.length - 1], from: squares[0] },
  }
}

/** What to show for a phrase that was not understood. Empty for the quiet cases. */
export function voiceFailureMessage(reason: VoiceParseFailure): string {
  return FAILURE_MESSAGE[reason]
}

/**
 * The phrase as a move, or null.
 *
 * The quiet wrapper around `parseVoiceCommand`, for the caller that does not care why
 * and wants nothing to say when it did not work.
 */
export function parseVoiceMove(phrase: string): VoiceMoveIntent | null {
  const result = parseVoiceCommand(phrase)
  return result.ok ? result.intent : null
}

/**
 * The phrase shown under the microphone while it is listening.
 *
 * A feature that is only discoverable by trial is a feature most players will turn on
 * once and never again, so the examples are the ones a person is most likely to have
 * been about to say anyway.
 */
export const VOICE_COMMAND_EXAMPLES = [
  'سرباز به خونه c4',
  'اسب بره فی 3',
  'رخ رو به ای 7 ببر',
  'پیاده به دی 4',
] as const

/**
 * The same four things, said in English.
 *
 * Shown when the language is switched rather than sitting unused in the file: an
 * example is the only thing that tells somebody the grammar the parser expects, and
 * it has to be in the language the microphone is listening in.
 */
export const VOICE_COMMAND_EXAMPLES_EN = [
  'king to b4',
  'knight to f3',
  'rook to e7',
  'pawn to e4',
] as const