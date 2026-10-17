/**
 * Turns a move the opponent played into a sentence worth hearing.
 *
 * A pure function, like the parser, and for the same reason: this is the part with
 * judgement in it, and judgement is exactly what a test can check and a microphone
 * cannot.
 *
 * What is said is the piece and the square rather than the algebraic notation alone.
 * "Nf3" is unreadable spoken aloud — the letter N becomes its English name and the
 * figure sounds like a word — and the whole point of the setting is that somebody who
 * cannot look at the board needs it to sound like language.
 */

import type { PieceCode, RoomStatus } from '@/lib/chess/types'
import type { SpeechLanguage } from '@/lib/chess/speech-language'

/** How a piece is named aloud, in the two languages the site offers. */
const PIECE_NAMES: Record<SpeechLanguage, Record<PieceCode, string>> = {
  fa: {
    wp: 'پیاده', wn: 'اسب', wb: 'فیل', wr: 'رخ', wq: 'وزیر', wk: 'شاه',
    bp: 'پیاده سیاه', bn: 'اسب سیاه', bb: 'فیل سیاه', br: 'رخ سیاه', bq: 'وزیر سیاه', bk: 'شاه سیاه',
  },
  en: {
    wp: 'pawn', wn: 'knight', wb: 'bishop', wr: 'rook', wq: 'queen', wk: 'king',
    bp: 'black pawn', bn: 'black knight', bb: 'black bishop',
    br: 'black rook', bq: 'black queen', bk: 'black king',
  },
}

/** How the tail of a move is said when it is more than just a move. */
const CHECK_WORD: Record<SpeechLanguage, string> = { fa: 'چک', en: 'check' }
const MATE_WORD: Record<SpeechLanguage, string> = { fa: 'کیش و مات', en: 'checkmate' }
/**
 * The pause before the tail.
 *
 * Not the same mark in both languages: Persian sets a comma as «،» and English as a
 * comma, and a Persian comma in the middle of an English sentence is read as part of
 * the word before it, which turns "check" into "،chek".
 */
const PAUSE: Record<SpeechLanguage, string> = { fa: '، ', en: ', ' }

/**
 * The sentence for one move.
 *
 * `isCheck` and `isMate` are passed rather than derived here, because working them out
 * means reading the position and this function's job is only words. The caller has the
 * board.
 */
export function describeMove(
  piece: PieceCode,
  to: string,
  language: SpeechLanguage,
  isCheck = false,
  isMate = false,
): string {
  const name = PIECE_NAMES[language][piece] ?? ''
  const move = language === 'fa' ? `${name} به ${to}` : `${name} to ${to}`
  if (isMate) return `${move}${PAUSE[language]}${MATE_WORD[language]}`
  if (isCheck) return `${move}${PAUSE[language]}${CHECK_WORD[language]}`
  return move
}

/**
 * How the game ended, said from the player's side of the board.
 *
 * From the player's side because that is how somebody who cannot see the board needs
 * it: not "checkmate, black wins" but "your opponent won". Saying the result and the
 * way it arrived in one sentence is what makes it land — "you won on time" is a
 * different piece of information from "you won", and it is the one that tells a player
 * whether the game they just played was worth anything.
 *
 * It never repeats "checkmate". The move that delivered it has already been read out
 * with those words, and hearing the same fact twice is how a player learns that the
 * voice is not worth listening to.
 */
export function describeOutcome(
  status: RoomStatus,
  winner: 'white' | 'black' | null,
  drawReason: string | null,
  playerColor: 'white' | 'black',
  language: SpeechLanguage,
): string {
  const resigned = drawReason?.toLowerCase().includes('resigned') ?? false;

  if (status === 'checkmate') {
    if (resigned) {
      if (winner === playerColor) return L(language, 'حریف انصراف داد.', 'Your opponent resigned.')
      return L(language, 'شما انصراف دادید.', 'You resigned.')
    }
    if (winner === playerColor) return L(language, 'کیش و مات! شما برنده شدید.', 'Checkmate! You won.')
    return L(language, 'کیش و مات. حریف برنده شد.', 'Checkmate. Your opponent won.')
  }

  if (status === 'timeout') {
    if (winner === playerColor) return L(language, 'به وقت برنده شدید.', 'You won on time.')
    return L(language, 'حریف به وقت برنده شد.', 'Your opponent won on time.')
  }

  if (status === 'draw') {
    if (resigned) {
      if (winner === playerColor) return L(language, 'حریف انصراف داد.', 'Your opponent resigned.')
      return L(language, 'شما انصراف دادید.', 'You resigned.')
    }
    if (drawReason?.includes('opening')) {
      return L(language, 'بازی لغو شد.', 'The game was cancelled.')
    }
    return L(language, 'بازی مساوی شد.', 'The game is a draw.')
  }

  return ''
}

function L(language: SpeechLanguage, fa: string, en: string): string {
  return language === 'fa' ? fa : en
}
