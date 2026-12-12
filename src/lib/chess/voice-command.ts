/**
 * Reads a spoken chess command and says which move was meant.
 *
 * A pure function on purpose: everything hard about voice control is knowing what
 * was said, and that part has nothing to do with a microphone, a browser or a board.
 * Kept apart from both so it can be tested by handing it strings, which is the only
 * way this can be tested at all — a real browser cannot hear anything, and a test
 * that cannot hear is a test of nothing.
 *
 * The grammar is deliberately tolerant rather than clever. A player can put the piece
 * anywhere, the square anywhere, and say any verb, preposition or filler they like
 * between them; what matters is that both a piece and a destination were heard. That
 * is what lets all of these be one sentence to the parser:
 *
 *   "فیل به a6"        "رخ رو ببر b7"       "اسب از b1 به c3"
 *   "rook get h4"      "move the rook to a6"  "به a6 فیل"
 *   "فیل به آ شش"      "bishop to square b7"  "castle to a6"
 *
 * A phrase without both halves is not a move, and the caller is told which half was
 * missing so it can stay silent for chatter and speak up for a half-heard command.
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
 * What this player's own way of speaking says about two readings of the same words.
 *
 * Read from the browser's style memory and handed in rather than looked up here: the
 * parser stays a pure function of its input, and a test can ask both questions of the
 * same sentence without a browser.
 */
export interface VoicePreferences {
  /**
   * Which file «ای» means. A fa-IR recogniser returns it for both a and e, and no
   * amount of listening tells them apart; this is the one guess that can be learned
   * from which moves the player then actually makes.
   */
  eeFile?: 'a' | 'e'
  /**
   * In a command with two squares and no from/to word, is the first one the origin?
   * True is the usual reading ("f3 e5"); a player who says the destination first is
   * learned from the sentences where they did name both.
   */
  originFirst?: boolean
}

/**
 * A real castling command, which has no destination square to read.
 *
 * "auto" is the player saying only "castle" or "قلعه کن" without naming a side. The
 * board knows which side is legal, so the parser does not guess; the room resolves it
 * against the position.
 */
export type VoiceCastleSide = 'kingside' | 'queenside' | 'auto'

export interface VoiceCastleIntent {
  castle: VoiceCastleSide
}

export type VoiceIntent = VoiceMoveIntent | VoiceCastleIntent

/**
 * The names each piece answers to.
 *
 * Deliberately many spellings per piece rather than a fuzzy matcher: the recogniser
 * is consistent about *which* letters it returns for a sound, it is not consistent
 * about which spelling of the same word it picks, so the set is what has to be wide.
 *
 * «قلعه» is the Persian name for the rook piece, and English "castle" is the same
 * shape; both are read as a rook when a square is named. A castling phrase has no
 * destination square, so it is recognised before this list by `parseCastle`.
 */
const PIECE_WORDS: Array<{ piece: VoicePiece; words: string[] }> = [
  { piece: 'k', words: ['شاه', 'شاح', 'شه', 'king'] },
  { piece: 'q', words: ['وزیر', 'وزيره', 'ملکه', 'فرزین', 'queen', 'کوئین'] },
  { piece: 'r', words: ['رخ', 'روخ', 'قلعه', 'قلاپ', 'لاک', 'rook', 'castle', 'tower'] },
  { piece: 'b', words: ['فیل', 'فيل', 'پیل', 'اسقف', 'bishop', 'bish'] },
  {
    piece: 'n',
    words: ['اسب', 'اسپ', 'اسبان', 'نایت', 'knight', 'night', 'nite', 'horse', 'منش'],
  },
  { piece: 'p', words: ['پیاده', 'سرباز', 'سربار', 'pawn', 'soldier'] },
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
 * "ای" names both the a-file and the e-file in Persian and no amount of listening
 * will tell them apart, so it is read as the e-file — the a-file still has «الف»,
 * «آ» and the Latin "a".
 */
const FILE_WORDS: Record<string, string> = {
  a: 'a', b: 'b', c: 'c', d: 'd', e: 'e', f: 'f', g: 'g', h: 'h',
  ا: 'a', الف: 'a', الفا: 'a',
  بی: 'b', ب: 'b',
  سی: 'c', س: 'c',
  دی: 'd', د: 'd',
  ای: 'e', اِ: 'e',
  اف: 'f', فی: 'f', ف: 'f',
  جی: 'g', ج: 'g',
  اچ: 'h', هاچ: 'h', ایچ: 'h', اِچ: 'h',
}

/**
 * The ranks, as they are said and as they come back.
 *
 * The homophones are not decoration. A recogniser transcribes sound, not meaning, and
 * Persian has a lot of near-neighbours: "چهار" comes back as "فور", "هشت" as "حشت",
 * "پنج" as "بنج". Every one of those was heard on a real microphone during
 * development — "سرباز به دی فور" is a pawn going to d4, and a parser that only knows
 * "چهار" cannot see it.
 *
 * The single letters are here because a recogniser frequently drops a vowel, turning
 * "دی" into "د". They are safe to accept as whole words because the lookup is on
 * whole tokens: a lone "د" is not something the middle of a Persian sentence produces.
 */
const RANK_WORDS: Record<string, string> = {
  '1': '1', '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8',
  یک: '1', یه: '1', ایک: '1', اک: '1', وای: '1',
  دو: '2', دوا: '2',
  سه: '3',
  چهار: '4', چار: '4', فور: '4', چور: '4', چو: '4',
  پنج: '5', بنج: '5',
  شش: '6', شیش: '6', ششت: '6',
  هفت: '7', هپت: '7',
  هشت: '8', حشت: '8', هیشت: '8',
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8',
}

/** Digits a recogniser hands back for a Persian utterance: Persian and Arabic-Indic. */
const ARABIC_DIGITS: Record<string, string> = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
}

const FROM_CONNECTORS = new Set(['از', 'from'])

/**
 * Words that put a square on the receiving end of a move.
 *
 * This is only used when two squares are heard, to tell "from c4 to a6" from a
 * sentence that merely mentions two squares. With one square the square is always the
 * destination, because a command that names only an origin cannot be played.
 */
const TO_CONNECTORS = new Set([
  'به', 'to', 'toward', 'towards', 'on', 'at', 'into', 'روی', 'سمت',
  'خانه', 'خونه', 'مربع', 'square', 'house',
  'برو', 'بره', 'ببر', 'بزن', 'بگیر', 'بذار', 'بگذار', 'حرکت',
  'move', 'go', 'goes', 'get', 'put', 'place', 'send', 'bring', 'push',
  'hit', 'take', 'capture', 'catch', 'forward', 'backward', 'left', 'right',
  'up', 'down', 'now',
])

/**
 * Strips what a recogniser adds around the words and what a Persian writer varies
 * between them.
 *
 * Arabic and Persian letters that a reader treats as one letter are folded together,
 * as are the three shapes of ی and ک and the ة/ه ending. Zero-width joiners are turned
 * into spaces rather than deleted: "بی‌چهار" is two spoken words and has to become two
 * tokens, while deleting the joiner would leave one word neither list knows. The
 * Arabic tatweel and vowel marks are removed outright.
 */
function normalise(text: string): string {
  return text
    .replace(/[\u200B\u200D\u200E\u200F\u202A-\u202E\uFEFF\u00AD]/g, '')
    .replace(/\u200C/g, ' ')
    .replace(/ـ/g, '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[يى]/g, 'ی')
    .replace(/[كک]/g, 'ک')
    .replace(/[ۀة]/g, 'ه')
    .replace(/[ئ]/g, 'ی')
    .replace(/[٠-٩]/g, (digit) => ARABIC_DIGITS[digit] ?? digit)
    .replace(/[۰-۹]/g, (digit) => ARABIC_DIGITS[digit] ?? digit)
    .toLowerCase()
    .replace(/[؟?!.،,:;'"«»()\[\]{}]/g, ' ')
    .replace(/[-_/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function isSquareFile(value: string): boolean {
  return /^[a-h]$/.test(value)
}

function isSquareRank(value: string): boolean {
  return /^[1-8]$/.test(value)
}

interface SquareMatch {
  square: Square
  index: number
  end: number
  role: 'from' | 'to' | null
}

function roleBefore(words: string[], index: number): 'from' | 'to' | null {
  const first = Math.max(0, index - 4)
  for (let cursor = index - 1; cursor >= first; cursor -= 1) {
    if (FROM_CONNECTORS.has(words[cursor])) return 'from'
    if (TO_CONNECTORS.has(words[cursor])) return 'to'
  }
  return null
}

/** Every square named in the text, in the order it was said. */
function findSquares(
  words: string[],
  preferences: VoicePreferences = {},
): SquareMatch[] {
  const found: SquareMatch[] = []
  const consumed = new Set<number>()

  // Written as one token: "b4", "e2", and the Persian digit spellings of the same.
  // A hyphen is folded to a space above, so "a-6" arrives here as two tokens.
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]
    if (word.length !== 2) continue
    const file = word[0]
    const rank = word[1]
    if (isSquareFile(file) && isSquareRank(rank)) {
      found.push({
        square: `${file}${rank}` as Square,
        index,
        end: index,
        role: roleBefore(words, index),
      })
      consumed.add(index)
    }
  }

  // Said as two words: "بی چهار", "b 4", "a six".
  for (let index = 0; index + 1 < words.length; index += 1) {
    if (consumed.has(index) || consumed.has(index + 1)) continue
    const fileWord = words[index]
    // «ای» is both a and e in Persian; the remembered file wins over the
    // documented default, which is e because a has other spellings.
    const file =
      fileWord === 'ای'
        ? preferences.eeFile ?? FILE_WORDS[fileWord]
        : FILE_WORDS[fileWord]
    const rank = RANK_WORDS[words[index + 1]]
    if (!file || !rank) continue
    found.push({
      square: `${file}${rank}` as Square,
      index,
      end: index + 1,
      role: roleBefore(words, index),
    })
    consumed.add(index)
    consumed.add(index + 1)
  }

  return found.sort((left, right) => left.index - right.index)
}

interface PieceMatch {
  piece: VoicePiece
  index: number
  length: number
}

/**
 * Recognisers glue the object marker onto the piece: "فیلو", "رخو", "اسبم". A word
 * with one of these endings is the piece with a suffix, not a different piece. The
 * suffixes are matched longest first so "های" is not eaten by "ی".
 */
const PIECE_SUFFIXES = ['های', 'ها', 'رو', 'را', 'ی', 'و', 'ه']

function isPieceWord(token: string, word: string): boolean {
  if (token === word) return true
  return PIECE_SUFFIXES.some((suffix) => token === `${word}${suffix}`)
}

function findPiece(words: string[]): PieceMatch | null {
  // Longest spelling first, so that a word that is a prefix of another is matched as
  // the whole thing: "سرباز" must not be found first as the "س" of something else.
  let best: PieceMatch | null = null
  for (const entry of PIECE_WORDS) {
    for (const word of entry.words) {
      for (let index = 0; index < words.length; index += 1) {
        if (!isPieceWord(words[index], word)) continue
        if (!best || word.length > best.length) {
          best = { piece: entry.piece, index, length: word.length }
        }
      }
    }
  }
  return best
}

function buildIntent(
  piece: VoicePiece,
  squares: SquareMatch[],
  preferences: VoicePreferences = {},
): VoiceMoveIntent {
  // The same square can be said twice — "a6 (a-6)" is how an example is written down,
  // and a player repeating themselves does the same thing out loud. One square is one
  // destination, not a move from a square to itself.
  const unique = squares.filter(
    (square, index) => squares.findIndex((other) => other.square === square.square) === index,
  )

  if (unique.length === 1) {
    return { piece, to: unique[0].square, from: null }
  }

  const from = unique.find((square) => square.role === 'from')
  const to = [...unique].reverse().find((square) => square.role === 'to')
  if (from && to && from.index !== to.index) {
    return { piece, from: from.square, to: to.square }
  }

  // No usable connectors: the last square named is where the piece is going. This is
  // how "از c4 به a6" and "c4 a6" both end up as c4 -> a6. A player who consistently
  // says the destination first is the exception the style memory carries.
  const originFirst = preferences.originFirst ?? true
  return originFirst
    ? { piece, from: unique[0].square, to: unique[unique.length - 1].square }
    : { piece, from: unique[unique.length - 1].square, to: unique[0].square }
}

const CASTLE_WORDS = new Set(['castle', 'castling', 'قلعه'])
const KINGSIDE_WORDS = new Set(['kingside', 'short', 'کوچک', 'کوتاه', 'راست'])
const QUEENSIDE_WORDS = new Set(['queenside', 'long', 'بزرگ', 'بلند', 'چپ'])
const KING_WORDS = new Set(['king', 'شاه'])
const QUEEN_WORDS = new Set(['queen', 'وزیر'])
const CASTLE_VERBS = new Set([
  'برو', 'بره', 'کن', 'بزن', 'ببند', 'بستن', 'رفت', 'رفتن', 'انجام', 'بده', 'ببر',
  'go', 'goes', 'move', 'now', 'please', 'do', 'play', 'make',
])

/**
 * A castling phrase, read before the piece list.
 *
 * It has to be first: "قلعه" is also the Persian name for a rook, and "castle" is a
 * piece alias in the list below. With a square present the phrase is a rook move and
 * this returns null, so "قلعه به a6" keeps working. Without one, "قلعه کوچک" is
 * castling rather than a rook that forgot its square.
 */
function parseCastle(words: string[]): { side: VoiceCastleSide; index: number } | null {
  if (findSquares(words).length > 0) return null

  const at = (index: number) => words[index]
  for (let index = 0; index + 2 < words.length; index += 1) {
    const trio = [at(index), at(index + 1), at(index + 2)]
    if (trio.every((word) => word === 'o' || word === '0')) {
      return { side: 'queenside', index }
    }
  }
  for (let index = 0; index + 1 < words.length; index += 1) {
    const pair = [at(index), at(index + 1)]
    if (pair.every((word) => word === 'o' || word === '0')) {
      return { side: 'kingside', index }
    }
  }

  const castleIndex = words.findIndex((word) => CASTLE_WORDS.has(word))
  if (castleIndex < 0) return null

  const index = words.findIndex(
    (word) =>
      CASTLE_WORDS.has(word) ||
      KINGSIDE_WORDS.has(word) ||
      QUEENSIDE_WORDS.has(word),
  )

  if (words.some((word) => KINGSIDE_WORDS.has(word) || KING_WORDS.has(word))) {
    return { side: 'kingside', index: Math.max(0, index) }
  }
  if (words.some((word) => QUEENSIDE_WORDS.has(word) || QUEEN_WORDS.has(word))) {
    return { side: 'queenside', index: Math.max(0, index) }
  }

  // "castle" alone is unambiguous in English. "قلعه" alone is also a rook, so it
  // needs a verb before it is read as castling.
  if (words.some((word) => word === 'castle' || word === 'castling')) {
    return { side: 'auto', index: castleIndex }
  }
  if (words.some((word) => CASTLE_VERBS.has(word))) {
    return { side: 'auto', index: castleIndex }
  }
  return null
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
  | { ok: true; intent: VoiceIntent; heard: string }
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
 * Token-based parsing, not embeddings.
 *
 * Chess coordinates are semantically close in embedding space — "a6" and "a4" are
 * neighbours to a language model — but they must be told apart exactly. Token
 * matching is also sub-millisecond, needs no model download, and fails in a way that
 * names the token that was wrong. Embeddings would only earn their place as a
 * fallback for free-form phrasing that names no piece or square at all.
 */

/**
 * Reads one spoken phrase, and says what was missing if it was not a move.
 *
 * The reason matters for more than a message. Distinguishing "heard a piece but not a
 * square" from "heard nothing" is the difference between telling a player to speak
 * more clearly and telling them nothing, and only the first of those is worth the
 * words.
 *
 * `heard` is the part of the phrase that was actually about a move, so a sentence
 * with a greeting around it does not get shown back to the player whole.
 */
export function parseVoiceCommand(
  phrase: string,
  preferences: VoicePreferences = {},
): VoiceParseResult {
  const text = normalise(phrase)
  if (!text) return { ok: false, reason: 'empty' }

  const words = text.split(' ').filter(Boolean)

  const castle = parseCastle(words)
  if (castle) {
    return {
      ok: true,
      intent: { castle: castle.side },
      heard: words.slice(castle.index).join(' '),
    }
  }

  const piece = findPiece(words)
  if (!piece) return { ok: false, reason: 'no-piece' }

  const squares = findSquares(words, preferences)
  if (squares.length === 0) return { ok: false, reason: 'no-square' }

  const start = Math.min(piece.index, squares[0].index)
  const end = Math.max(piece.index, squares[squares.length - 1].end)
  const heard = words.slice(start, end + 1).join(' ')

  return {
    ok: true,
    intent: buildIntent(piece.piece, squares, preferences),
    heard,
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
export function parseVoiceMove(
  phrase: string,
  preferences: VoicePreferences = {},
): VoiceMoveIntent | null {
  const result = parseVoiceCommand(phrase, preferences)
  return result.ok && !('castle' in result.intent) ? result.intent : null
}

/**
 * The phrase as any intent the room can play, castling included.
 *
 * `parseVoiceMove` stays for callers that only understand a piece and a square;
 * this is the wider door for the microphone, which also has to accept a castling
 * command that names no destination.
 */
export function parseVoiceIntent(
  phrase: string,
  preferences: VoicePreferences = {},
): VoiceIntent | null {
  const result = parseVoiceCommand(phrase, preferences)
  return result.ok ? result.intent : null
}

/**
 * The letter a player said, when the board is waiting for one.
 *
 * The board asks "which knight?" and draws a letter over each candidate, so the
 * answer is a letter and nothing else. It is read through the same file names the
 * square parser uses ("بی" is b, "ای" is e) because that is how a Persian
 * recogniser spells a Latin letter, plus the ordinals a player reaches for instead
 * ("اول", "دومی", "first", "two"). Fillers such as "گزینه" are dropped first; a
 * phrase with anything else left in it is a move being repeated, not a choice, so
 * this returns null and the caller parses it as one.
 */
const CHOICE_FILLERS = new Set([
  'گزینه', 'انتخاب', 'حرف', 'مهره', 'شماره', 'را', 'رو',
  'option', 'letter', 'piece', 'number', 'the', 'choose', 'pick',
])

const CHOICE_LABEL_WORDS: Record<string, string> = {
  a: 'a', الف: 'a', آ: 'a',
  b: 'b', بی: 'b', ب: 'b', bee: 'b',
  c: 'c', سی: 'c', see: 'c',
  d: 'd', دی: 'd', dee: 'd',
  e: 'e', ای: 'e', ee: 'e',
  f: 'f', اف: 'f', فی: 'f', eff: 'f',
  g: 'g', جی: 'g', gee: 'g',
  h: 'h', اچ: 'h', هاچ: 'h', aych: 'h',
}

const CHOICE_ORDINALS: Record<string, number> = {
  اول: 0, اولی: 0, یک: 0, one: 0, first: 0,
  دوم: 1, دومی: 1, دو: 1, two: 1, second: 1,
  سوم: 2, سومی: 2, سه: 2, three: 2, third: 2,
  چهارم: 3, چهارمی: 3, چهار: 3, four: 3, fourth: 3,
  پنجم: 4, پنجمی: 4, پنج: 4, five: 4, fifth: 4,
  ششم: 5, ششمی: 5, شش: 5, six: 5, sixth: 5,
  هفتم: 6, هفتمی: 6, هفت: 6, seven: 6, seventh: 6,
  هشتم: 7, هشتمی: 7, هشت: 7, eight: 7, eighth: 7,
}

export function parseVoiceChoice(
  phrase: string,
  labels: readonly string[],
): string | null {
  if (labels.length === 0) return null
  const words = normalise(phrase)
    .split(' ')
    .filter((word) => word && !CHOICE_FILLERS.has(word))
  if (words.length !== 1) return null

  const [word] = words
  const label = CHOICE_LABEL_WORDS[word]
  if (label && labels.includes(label)) return label

  const ordinal = CHOICE_ORDINALS[word]
  if (ordinal !== undefined && labels[ordinal]) return labels[ordinal]
  return null
}

/**
 * A way of speaking the parser can recognise, as a label rather than a sentence.
 *
 * The parser accepts all of these at once, so this is not what decides a move. It is
 * what lets the browser learn which ones a player actually uses: the counts decide
 * the two guesses that cannot be read from the words (the file «ای» means, and the
 * order of two bare squares) and are otherwise a description of the player's habits.
 */
export type VoicePattern =
  | 'lang:fa'
  | 'lang:en'
  | 'lang:mixed'
  | 'tone:formal'
  | 'tone:colloquial'
  | 'square:latin'
  | 'square:fa-letter'
  | 'square:rank-word'
  | 'order:piece-first'
  | 'order:square-first'
  | 'link:from-to'
  | 'link:to'
  | 'link:none'

const FA_MARKER_WORDS = new Set([
  'به', 'از', 'رو', 'برو', 'بره', 'ببر', 'بزن', 'بگیر', 'بذار', 'بگذار',
  'خانه', 'خونه', 'مربع', 'حرکت', 'کن', 'بده', 'جلو', 'عقب', 'چپ', 'راست',
  'بالا', 'پایین', 'سمت', 'روی', 'انتخاب', 'انتقال', 'قرار',
])
const EN_MARKER_WORDS = new Set([
  'to', 'from', 'move', 'go', 'goes', 'get', 'put', 'place', 'send', 'bring',
  'push', 'hit', 'take', 'capture', 'catch', 'forward', 'backward', 'left',
  'right', 'up', 'down', 'now', 'square', 'house', 'toward', 'towards', 'on',
  'at', 'into', 'the', 'please', 'check', 'mate',
])
const COLLOQUIAL_WORDS = new Set([
  'بره', 'ببر', 'بزن', 'بگیر', 'بذار', 'بگذار', 'رو', 'کن', 'بده', 'جلو', 'عقب',
])
const FORMAL_WORDS = new Set(['حرکت', 'انتقال', 'قرار', 'خانه', 'مربع'])

/** Whether the piece word that was matched is written in Persian or Latin. */
function pieceLanguage(words: string[]): 'fa' | 'en' | null {
  for (const entry of PIECE_WORDS) {
    for (const word of entry.words) {
      if (words.some((token) => isPieceWord(token, word))) {
        return /[\u0600-\u06FF]/.test(word) ? 'fa' : 'en'
      }
    }
  }
  return null
}

/**
 * The styles present in one phrase.
 *
 * Deliberately about how it was said, not what it meant: the same move can arrive as
 * formal Persian, colloquial Persian, English or a mix, and with the square written
 * in Latin, named in Persian letters or spelled with a rank word. Counting those is
 * how "this player mostly speaks like this" is learned.
 */
export function classifyVoicePhrase(phrase: string): VoicePattern[] {
  const text = normalise(phrase)
  if (!text) return []
  const words = text.split(' ').filter(Boolean)
  const patterns: VoicePattern[] = []

  // The connectors say which language the sentence is built in, and the piece
  // word says which one it borrowed for its vocabulary: "rook به b7" is mixed
  // even though only the Persian connector appears in the marker list.
  const languages = new Set<'fa' | 'en'>()
  if (words.some((word) => FA_MARKER_WORDS.has(word))) languages.add('fa')
  if (words.some((word) => EN_MARKER_WORDS.has(word))) languages.add('en')
  const pieceLang = pieceLanguage(words)
  if (pieceLang) languages.add(pieceLang)
  if (languages.size > 1) patterns.push('lang:mixed')
  else if (languages.has('fa')) patterns.push('lang:fa')
  else if (languages.has('en')) patterns.push('lang:en')

  if (words.some((word) => COLLOQUIAL_WORDS.has(word))) patterns.push('tone:colloquial')
  else if (words.some((word) => FORMAL_WORDS.has(word))) patterns.push('tone:formal')

  let latin = false
  let faLetter = false
  let rankWord = false
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]
    if (word.length === 2 && isSquareFile(word[0]) && isSquareRank(word[1])) {
      latin = true
      continue
    }
    const rank = words[index + 1]
    if (!rank || !FILE_WORDS[word] || !RANK_WORDS[rank]) continue
    if (/^[a-h]$/.test(word)) latin = true
    else faLetter = true
    if (!/^[1-8]$/.test(rank)) rankWord = true
  }
  if (latin) patterns.push('square:latin')
  if (faLetter) patterns.push('square:fa-letter')
  if (rankWord) patterns.push('square:rank-word')

  const piece = findPiece(words)
  const squares = findSquares(words)
  if (piece && squares.length > 0) {
    patterns.push(
      piece.index < squares[0].index ? 'order:piece-first' : 'order:square-first',
    )
  }

  const hasFrom = words.some((word) => FROM_CONNECTORS.has(word))
  const hasTo = words.some((word) => TO_CONNECTORS.has(word))
  patterns.push(
    hasFrom && hasTo ? 'link:from-to' : hasTo ? 'link:to' : 'link:none',
  )

  return patterns
}

/**
 * The squares a phrase names, in the order they were said.
 *
 * Exported for the style memory, which compares this order with the move that was
 * actually made to learn whether the player says the origin or the destination
 * first.
 */
export function voiceSquareSequence(
  phrase: string,
  preferences: VoicePreferences = {},
): Square[] {
  const words = normalise(phrase).split(' ').filter(Boolean)
  return findSquares(words, preferences).map((match) => match.square)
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
