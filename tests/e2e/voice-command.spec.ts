import { test, expect } from '@playwright/test'

import {
  classifyVoicePhrase,
  parseVoiceChoice,
  parseVoiceMove,
  parseVoiceIntent,
  parseVoiceCommand,
  voiceFailureMessage,
  VOICE_COMMAND_EXAMPLES,
  VOICE_COMMAND_EXAMPLES_EN,
  type VoiceParseFailure,
} from '@/lib/chess/voice-command'
import {
  clearVoiceStyleMemory,
  rememberVoicePhrase,
  voiceStylePreferences,
} from '@/lib/chess/voice-style-memory'

/**
 * What a player says to the board.
 *
 * These are the tests that matter for voice control, and they are here rather than in
 * a browser because a browser cannot hear: every phrase below is exactly what the
 * recogniser hands back, which is the only input the parser ever sees. Everything the
 * microphone does around it is checked in `premove.spec.ts`'s neighbour,
 * `voice-move.spec.ts`.
 */

test.describe('voice commands', () => {
  test('reads the example the feature was asked for', () => {
    expect(parseVoiceMove('بده شاه به خونه b4')).toEqual({ piece: 'k', to: 'b4', from: null })
  })

  test('takes the piece and the square with anything between them', () => {
    expect(parseVoiceMove('اسب بره فی 3')).toEqual({ piece: 'n', to: 'f3', from: null })
    expect(parseVoiceMove('رخ رو به ای 7 ببر')).toEqual({ piece: 'r', to: 'e7', from: null })
    expect(parseVoiceMove('پیاده به دی 4')).toEqual({ piece: 'p', to: 'd4', from: null })
  })

  test('knows every piece under the name people use for it', () => {
    expect(parseVoiceMove('وزیر به d1')?.piece).toBe('q')
    expect(parseVoiceMove('فیل رو c4 بره')?.piece).toBe('b')
    expect(parseVoiceMove('سرباز به e4')?.piece).toBe('p')
    expect(parseVoiceMove('اسب به f3')?.piece).toBe('n')
    expect(parseVoiceMove('رخ به f8')?.piece).toBe('r')
    expect(parseVoiceMove('شاه به g1')?.piece).toBe('k')
  })

  test('reads a square said out loud in Persian', () => {
    expect(parseVoiceMove('اسب بره بی چهار')?.to).toBe('b4')
    expect(parseVoiceMove('شاه به خونه الف هشت')?.to).toBe('a8')
    expect(parseVoiceMove('رخ به اچ یک')?.to).toBe('h1')
    expect(parseVoiceMove('وزیر رو به جی دو ببر')?.to).toBe('g2')
    expect(parseVoiceMove('فیل رو به بی چهار بره')?.to).toBe('b4')
    // "ای" names both the a-file and the e-file in Persian and no amount of listening
    // will tell them apart, so it is read as the e-file — the a-file still has الف,
    // and the Latin notation covers both.
    expect(parseVoiceMove('شاه به ای هشت')?.to).toBe('e8')
  })

  test('reads the ranks a recogniser mis-hears', () => {
    // Heard on a real microphone: "پیاده به دی چهار" came back as this, which is a
    // pawn going to d4. A parser that only knows "چهار" cannot see that.
    expect(parseVoiceMove('سرباز به دی فور')).toEqual({ piece: 'p', to: 'd4', from: null })

    expect(parseVoiceMove('اسب به اچ حشت')?.to).toBe('h8')
    expect(parseVoiceMove('رخ به بی بنج')?.to).toBe('b5')
    expect(parseVoiceMove('شاه به جی شیش')?.to).toBe('g6')
    expect(parseVoiceMove('وزیر به ف هفت')?.to).toBe('f7')
    expect(parseVoiceMove('فیل به الف وای')?.to).toBe('a1')
  })

  test('reads the digits a Persian recogniser writes Persian', () => {
    // ۴ is Persian four; ٤ is the Arabic-Indic four some engines return instead.
    expect(parseVoiceMove('پیاده به b۴')?.to).toBe('b4')
    expect(parseVoiceMove('پیاده به b٤')?.to).toBe('b4')
  })

  test('reads the origin as well as the destination, the way a disambiguation is said', () => {
    // The sentence a player says after the board asked "which knight?": the
    // destination alone was ambiguous, the origin settles it.
    expect(parseVoiceMove('اسب f3 به e5')).toEqual({ piece: 'n', to: 'e5', from: 'f3' })
    expect(parseVoiceMove('knight f3 to e5')).toEqual({ piece: 'n', to: 'e5', from: 'f3' })
    expect(parseVoiceMove('از f3 اسب به e5')).toEqual({ piece: 'n', to: 'e5', from: 'f3' })
  })

  test('takes the last square named as the destination when both are given', () => {
    expect(parseVoiceMove('اسب از g1 بره f3')).toEqual({ piece: 'n', to: 'f3', from: 'g1' })
  })

  test('ignores everything else the microphone hears', () => {
    // A player thinking out loud, a message to somebody in the room, and a phrase
    // that names a piece but no square all have to be nothing rather than an error.
    expect(parseVoiceMove('ببخشید')).toBeNull()
    expect(parseVoiceMove('نوبت منه')).toBeNull()
    expect(parseVoiceMove('شاه')).toBeNull()
    expect(parseVoiceMove('b4')).toBeNull()
    expect(parseVoiceMove('')).toBeNull()
    expect(parseVoiceMove('   ')).toBeNull()
  })

  test('carries the Arabic spellings of ی and ک that a recogniser mixes in', () => {
    expect(parseVoiceMove('پياده به b4')?.piece).toBe('p')
    expect(parseVoiceMove('فيل به b4')?.piece).toBe('b')
  })

  test('every phrase the settings panel advertises actually works', () => {
    // The panel shows these to somebody deciding whether to switch the feature on, so
    // one that does not parse is worse than no example at all.
    for (const example of VOICE_COMMAND_EXAMPLES) {
      expect(parseVoiceMove(example), example).not.toBeNull()
    }
  })

  test('reads English commands', () => {
    expect(parseVoiceMove('pawn to e4')).toEqual({ piece: 'p', to: 'e4', from: null })
    expect(parseVoiceMove('knight to f3')).toEqual({ piece: 'n', to: 'f3', from: null })
    expect(parseVoiceMove('king to b4')).toEqual({ piece: 'k', to: 'b4', from: null })
    expect(parseVoiceMove('rook to e7')).toEqual({ piece: 'r', to: 'e7', from: null })
    expect(parseVoiceMove('queen to d1')).toEqual({ piece: 'q', to: 'd1', from: null })
    expect(parseVoiceMove('bishop to c4')).toEqual({ piece: 'b', to: 'c4', from: null })
    // The connective words a person actually uses, which are not in the Persian list.
    expect(parseVoiceMove('take the pawn to e4')?.to).toBe('e4')
    expect(parseVoiceMove('king goes to b4')?.to).toBe('b4')
  })

  test('every English phrase the panel advertises actually works', () => {
    for (const example of VOICE_COMMAND_EXAMPLES_EN) {
      expect(parseVoiceMove(example), example).not.toBeNull()
    }
  })

  test('says something only when a piece was heard and a square was not', () => {
    // A piece with no square is a person who was half-understood, and telling them so
    // is the whole difference between them trying again and giving up on the feature.
    const reasonOf = (phrase: string) => {
      const result = parseVoiceCommand(phrase)
      return result.ok ? 'ok' : result.reason
    }
    expect(voiceFailureMessage(reasonOf('پیاده به یه جا') as VoiceParseFailure)).not.toBe('')
    // A phrase with no piece in it is somebody talking, and the right answer is silence.
    expect(voiceFailureMessage(reasonOf('ببخشید') as VoiceParseFailure)).toBe('')
    expect(voiceFailureMessage(reasonOf('') as VoiceParseFailure)).toBe('')
  })

  test('reads the many ways a player can ask for the same move', () => {
    // One case per phrasing a player has been heard to use. The parser is not a list
    // of these sentences — it reads a piece and a square from anywhere in them — but
    // every sentence here is a way it could stop working, so each is pinned.
    const cases: Array<[string, { piece: string; to: string; from: string | null }]> = [
      // Standard Persian, with and without a house word.
      ['فیل به a6', { piece: 'b', to: 'a6', from: null }],
      ['رخ به b7', { piece: 'r', to: 'b7', from: null }],
      ['اسب به c3', { piece: 'n', to: 'c3', from: null }],
      ['وزیر به d5', { piece: 'q', to: 'd5', from: null }],
      ['شاه به e2', { piece: 'k', to: 'e2', from: null }],
      ['سرباز به e4', { piece: 'p', to: 'e4', from: null }],
      ['قلعه به a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل به خانه a6', { piece: 'b', to: 'a6', from: null }],
      ['رخ به مربع b7', { piece: 'r', to: 'b7', from: null }],
      ['اسب به خونه c3', { piece: 'n', to: 'c3', from: null }],

      // Colloquial Persian.
      ['فیل برو a6', { piece: 'b', to: 'a6', from: null }],
      ['رخ رو ببر b7', { piece: 'r', to: 'b7', from: null }],
      ['اسب رو بذار c3', { piece: 'n', to: 'c3', from: null }],
      ['وزیر رو ببر d5', { piece: 'q', to: 'd5', from: null }],
      ['شاه رو ببر e2', { piece: 'k', to: 'e2', from: null }],
      ['سرباز برو e4', { piece: 'p', to: 'e4', from: null }],
      ['قلعه برو a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل رو ببر خونه a6', { piece: 'b', to: 'a6', from: null }],

      // Persian with a different verb.
      ['فیل حرکت کن به a6', { piece: 'b', to: 'a6', from: null }],
      ['رخ برو به b7', { piece: 'r', to: 'b7', from: null }],
      ['اسب جابه‌جا شو به c3', { piece: 'n', to: 'c3', from: null }],
      ['وزیر رو حرکت بده به d5', { piece: 'q', to: 'd5', from: null }],
      ['شاه رو ببر به e2', { piece: 'k', to: 'e2', from: null }],
      ['سرباز رو جلو ببر e4', { piece: 'p', to: 'e4', from: null }],
      ['قلعه کن به a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل رو بذار روی a6', { piece: 'b', to: 'a6', from: null }],

      // Mixed Persian and English, which is how many players actually speak.
      ['rook به b7', { piece: 'r', to: 'b7', from: null }],
      ['queen به d5', { piece: 'q', to: 'd5', from: null }],
      ['pawn به e4', { piece: 'p', to: 'e4', from: null }],
      ['castle به a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل to a6', { piece: 'b', to: 'a6', from: null }],

      // English, standard and colloquial.
      ['rook to a6', { piece: 'r', to: 'a6', from: null }],
      ['rook get h4', { piece: 'r', to: 'h4', from: null }],
      ['bishop to b7', { piece: 'b', to: 'b7', from: null }],
      ['knight to c3', { piece: 'n', to: 'c3', from: null }],
      ['queen to d5', { piece: 'q', to: 'd5', from: null }],
      ['king to e2', { piece: 'k', to: 'e2', from: null }],
      ['pawn to e4', { piece: 'p', to: 'e4', from: null }],
      ['castle to a6', { piece: 'r', to: 'a6', from: null }],
      ['bishop takes a6', { piece: 'b', to: 'a6', from: null }],
      ['bishop captures a6', { piece: 'b', to: 'a6', from: null }],
      ['rook go a6', { piece: 'r', to: 'a6', from: null }],
      ['rook move to h4', { piece: 'r', to: 'h4', from: null }],
      ['bishop go b7', { piece: 'b', to: 'b7', from: null }],
      ['knight jump c3', { piece: 'n', to: 'c3', from: null }],
      ['queen move d5', { piece: 'q', to: 'd5', from: null }],
      ['king go e2', { piece: 'k', to: 'e2', from: null }],
      ['pawn forward e4', { piece: 'p', to: 'e4', from: null }],
      ['castle now a6', { piece: 'r', to: 'a6', from: null }],
      ['rook get h4', { piece: 'r', to: 'h4', from: null }],
      ['bishop take a6', { piece: 'b', to: 'a6', from: null }],

      // English with the verb first.
      ['move rook to a6', { piece: 'r', to: 'a6', from: null }],
      ['put rook on h4', { piece: 'r', to: 'h4', from: null }],
      ['send bishop to b7', { piece: 'b', to: 'b7', from: null }],
      ['bring knight to c3', { piece: 'n', to: 'c3', from: null }],
      ['place queen at d5', { piece: 'q', to: 'd5', from: null }],
      ['move king to e2', { piece: 'k', to: 'e2', from: null }],
      ['push pawn to e4', { piece: 'p', to: 'e4', from: null }],
      ['rook goes to h4', { piece: 'r', to: 'h4', from: null }],

      // Telegraphic: a piece and a square, no verb at all.
      ['فیل a6', { piece: 'b', to: 'a6', from: null }],
      ['رخ b7', { piece: 'r', to: 'b7', from: null }],
      ['اسب c3', { piece: 'n', to: 'c3', from: null }],
      ['وزیر d5', { piece: 'q', to: 'd5', from: null }],
      ['شاه e2', { piece: 'k', to: 'e2', from: null }],
      ['سرباز e4', { piece: 'p', to: 'e4', from: null }],
      ['قلعه a6', { piece: 'r', to: 'a6', from: null }],
      ['rook a6', { piece: 'r', to: 'a6', from: null }],
      ['rook h4', { piece: 'r', to: 'h4', from: null }],
      ['bishop b7', { piece: 'b', to: 'b7', from: null }],

      // A square spelled out as a file name and a rank word.
      ['فیل به a شش', { piece: 'b', to: 'a6', from: null }],
      ['رخ به b هفت', { piece: 'r', to: 'b7', from: null }],
      ['اسب به c سه', { piece: 'n', to: 'c3', from: null }],
      ['وزیر به d پنج', { piece: 'q', to: 'd5', from: null }],
      ['شاه به e دو', { piece: 'k', to: 'e2', from: null }],
      ['سرباز به e چهار', { piece: 'p', to: 'e4', from: null }],
      ['قلعه به a شش', { piece: 'r', to: 'a6', from: null }],
      ['rook to a six', { piece: 'r', to: 'a6', from: null }],
      ['bishop to b seven', { piece: 'b', to: 'b7', from: null }],
      ['knight to c three', { piece: 'n', to: 'c3', from: null }],

      // The Persian names of the files, which is what a fa-IR recogniser returns.
      ['فیل به آ شش', { piece: 'b', to: 'a6', from: null }],
      ['رخ به بی هفت', { piece: 'r', to: 'b7', from: null }],
      ['اسب به سی سه', { piece: 'n', to: 'c3', from: null }],
      ['وزیر به دی پنج', { piece: 'q', to: 'd5', from: null }],
      ['شاه به ای دو', { piece: 'k', to: 'e2', from: null }],
      ['سرباز به ای چهار', { piece: 'p', to: 'e4', from: null }],
      ['قلعه به آ شش', { piece: 'r', to: 'a6', from: null }],
      ['rook to آ شش', { piece: 'r', to: 'a6', from: null }],

      // A square written with a hyphen, which the recogniser sometimes returns.
      ['rook to a-6', { piece: 'r', to: 'a6', from: null }],
      ['rook get h-4', { piece: 'r', to: 'h4', from: null }],

      // A house or a square word before the coordinates.
      ['rook to square a6', { piece: 'r', to: 'a6', from: null }],
      ['bishop to house b7', { piece: 'b', to: 'b7', from: null }],

      // Two squares: the origin as well as the destination.
      ['فیل از c4 به a6', { piece: 'b', to: 'a6', from: 'c4' }],
      ['رخ از a1 به b7', { piece: 'r', to: 'b7', from: 'a1' }],
      ['اسب از b1 به c3', { piece: 'n', to: 'c3', from: 'b1' }],
      ['وزیر از d1 به d5', { piece: 'q', to: 'd5', from: 'd1' }],
      ['شاه از e1 به e2', { piece: 'k', to: 'e2', from: 'e1' }],
      ['سرباز از e2 به e4', { piece: 'p', to: 'e4', from: 'e2' }],
      ['قلعه از a1 به a6', { piece: 'r', to: 'a6', from: 'a1' }],
      ['rook from a1 to a6', { piece: 'r', to: 'a6', from: 'a1' }],
      ['bishop from c4 to b7', { piece: 'b', to: 'b7', from: 'c4' }],
      ['bishop to a6 from c4', { piece: 'b', to: 'a6', from: 'c4' }],

      // The square first, the piece last.
      ['به a6 فیل', { piece: 'b', to: 'a6', from: null }],
      ['به b7 رخ', { piece: 'r', to: 'b7', from: null }],
      ['to a6 rook', { piece: 'r', to: 'a6', from: null }],
      ['to h4 rook', { piece: 'r', to: 'h4', from: null }],
      ['a6 rook', { piece: 'r', to: 'a6', from: null }],

      // Commands with a check, a capture or a "now" attached.
      ['فیل a6 کیش', { piece: 'b', to: 'a6', from: null }],
      ['رخ b7 مات', { piece: 'r', to: 'b7', from: null }],
      ['اسب c3 گرفت', { piece: 'n', to: 'c3', from: null }],
      ['وزیر d5 بزن', { piece: 'q', to: 'd5', from: null }],
      ['شاه e2 برو', { piece: 'k', to: 'e2', from: null }],
      ['سرباز e4 بگیر', { piece: 'p', to: 'e4', from: null }],
      ['قلعه a6 کن', { piece: 'r', to: 'a6', from: null }],
      ['rook a6 check', { piece: 'r', to: 'a6', from: null }],
      ['bishop b7 mate', { piece: 'b', to: 'b7', from: null }],
      ['rook capture a6', { piece: 'r', to: 'a6', from: null }],
      ['bishop take b7', { piece: 'b', to: 'b7', from: null }],
      ['فیل a6 رو بگیر', { piece: 'b', to: 'a6', from: null }],
      ['rook a6 now', { piece: 'r', to: 'a6', from: null }],

      // Movement words that carry no meaning beyond "go there".
      ['فیل به سمت a6', { piece: 'b', to: 'a6', from: null }],
      ['rook toward a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل روی a6', { piece: 'b', to: 'a6', from: null }],
      ['rook on a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل از a6', { piece: 'b', to: 'a6', from: null }],
      ['rook from a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل برو به سمت a6', { piece: 'b', to: 'a6', from: null }],
      ['rook go toward a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل برو روی a6', { piece: 'b', to: 'a6', from: null }],
      ['rook go on a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل برو تو a6', { piece: 'b', to: 'a6', from: null }],
      ['rook go into a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل بزن به a6', { piece: 'b', to: 'a6', from: null }],
      ['rook hit to a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل بگیر به a6', { piece: 'b', to: 'a6', from: null }],
      ['rook catch to a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل کیش کن به a6', { piece: 'b', to: 'a6', from: null }],
      ['rook check to a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل مات کن به a6', { piece: 'b', to: 'a6', from: null }],
      ['rook mate to a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل رو بگیر a6', { piece: 'b', to: 'a6', from: null }],
      ['capture rook a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل رو بزن a6', { piece: 'b', to: 'a6', from: null }],
      ['hit rook a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل رو حرکت بده a6', { piece: 'b', to: 'a6', from: null }],
      ['move rook a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل رو ببر a6', { piece: 'b', to: 'a6', from: null }],
      ['take rook a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل رو بیار a6', { piece: 'b', to: 'a6', from: null }],
      ['bring rook a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل رو بذار a6', { piece: 'b', to: 'a6', from: null }],
      ['put rook a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل رو قرار بده a6', { piece: 'b', to: 'a6', from: null }],
      ['place rook a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل رو انتقال بده a6', { piece: 'b', to: 'a6', from: null }],
      ['transfer rook a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل رو جابه‌جا کن a6', { piece: 'b', to: 'a6', from: null }],
      ['relocate rook a6', { piece: 'r', to: 'a6', from: null }],
      ['حرکت فیل رو کن a6', { piece: 'b', to: 'a6', from: null }],
      ['do rook move a6', { piece: 'r', to: 'a6', from: null }],
      ['فیل جلو برو a6', { piece: 'b', to: 'a6', from: null }],
      ['رخ عقب برو b7', { piece: 'r', to: 'b7', from: null }],
      ['rook forward a6', { piece: 'r', to: 'a6', from: null }],
      ['bishop backward b7', { piece: 'b', to: 'b7', from: null }],
      ['فیل چپ برو a6', { piece: 'b', to: 'a6', from: null }],
      ['رخ راست برو b7', { piece: 'r', to: 'b7', from: null }],
      ['rook left a6', { piece: 'r', to: 'a6', from: null }],
      ['bishop right b7', { piece: 'b', to: 'b7', from: null }],
      ['فیل بالا برو a6', { piece: 'b', to: 'a6', from: null }],
      ['رخ پایین برو b7', { piece: 'r', to: 'b7', from: null }],
      ['rook up a6', { piece: 'r', to: 'a6', from: null }],
      ['bishop down b7', { piece: 'b', to: 'b7', from: null }],
    ]

    for (const [phrase, expected] of cases) {
      expect(parseVoiceMove(phrase), phrase).toEqual(expected)
    }
  })

  test('reads a letter answer in both languages', () => {
    const labels = ['a', 'b']
    expect(parseVoiceChoice('a', labels)).toBe('a')
    expect(parseVoiceChoice('الف', labels)).toBe('a')
    expect(parseVoiceChoice('بی', labels)).toBe('b')
    expect(parseVoiceChoice('گزینه b', labels)).toBe('b')
    expect(parseVoiceChoice('دوم', labels)).toBe('b')
    expect(parseVoiceChoice('second', labels)).toBe('b')
    // A letter that is not on the board, or a whole move, is not an answer.
    expect(parseVoiceChoice('a', ['b', 'c'])).toBeNull()
    expect(parseVoiceChoice('اسب e5', labels)).toBeNull()
    expect(parseVoiceChoice('', labels)).toBeNull()
  })

  test('classifies how a phrase was said', () => {
    expect(classifyVoicePhrase('اسب به e5')).toEqual(
      expect.arrayContaining(['lang:fa', 'square:latin', 'order:piece-first', 'link:to']),
    )
    expect(classifyVoicePhrase('knight to e5')).toEqual(
      expect.arrayContaining(['lang:en', 'square:latin', 'order:piece-first', 'link:to']),
    )
    // A Persian connector with an English piece name, and the other way round.
    expect(classifyVoicePhrase('rook به b7')).toContain('lang:mixed')
    expect(classifyVoicePhrase('فیل to a6')).toContain('lang:mixed')
    expect(classifyVoicePhrase('اسب ای پنج')).toEqual(
      expect.arrayContaining(['square:fa-letter', 'square:rank-word']),
    )
    expect(classifyVoicePhrase('اسب از f3 به e5')).toContain('link:from-to')
    expect(classifyVoicePhrase('e5 اسب')).toContain('order:square-first')
  })

  test('learns which file «ای» means and which square comes first', () => {
    const data = new Map<string, string>()
    ;(globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
      clear: () => data.clear(),
      key: () => null,
      length: 0,
    } as Storage
    try {
      clearVoiceStyleMemory()
      expect(voiceStylePreferences()).toEqual({})

      // This player says the origin first.
      rememberVoicePhrase('اسب f3 به e5', { from: 'f3', to: 'e5' })
      rememberVoicePhrase('اسب d3 به e5', { from: 'd3', to: 'e5' })
      expect(voiceStylePreferences().originFirst).toBe(true)

      // A bare pair is now read in the learned order; another player can still be
      // read the other way by handing the parser the opposite preference.
      expect(parseVoiceMove('اسب e5 f3', voiceStylePreferences())).toEqual({
        piece: 'n',
        to: 'f3',
        from: 'e5',
      })
      expect(parseVoiceMove('اسب e5 f3', { originFirst: false })).toEqual({
        piece: 'n',
        to: 'e5',
        from: 'f3',
      })

      // Two moves where «ای» turned out to be the a-file.
      rememberVoicePhrase('اسب ای پنج', { from: 'f3', to: 'a5' })
      rememberVoicePhrase('اسب ای پنج', { from: 'd3', to: 'a5' })
      expect(voiceStylePreferences().eeFile).toBe('a')
      expect(parseVoiceMove('اسب ای پنج', voiceStylePreferences())?.to).toBe('a5')
      // The documented default stays e until something is learned.
      expect(parseVoiceMove('اسب ای پنج')?.to).toBe('e5')

      clearVoiceStyleMemory()
      expect(voiceStylePreferences()).toEqual({})
    } finally {
      delete (globalThis as { localStorage?: Storage }).localStorage
    }
  })

  test('shows only the part of a sentence that was a move', () => {
    // A microphone left open hears greetings, asides and the rest of the room. The
    // move is what should be echoed back, not the sentence it arrived in.
    const result = parseVoiceCommand('سلام، فیل به a6، ممنون')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.heard).toBe('فیل به a6')
  })

  test('reads real castling, which has no destination square', () => {
    // «قلعه» is the rook piece when a square follows it, but a castling phrase has
    // no square. These are checked before the piece list so the two cannot be
    // confused; "castle to a6" below is still the rook.
    expect(parseVoiceIntent('قلعه کوچک')).toEqual({ castle: 'kingside' })
    expect(parseVoiceIntent('قلعه کوتاه')).toEqual({ castle: 'kingside' })
    expect(parseVoiceIntent('قلعه راست')).toEqual({ castle: 'kingside' })
    expect(parseVoiceIntent('قلعه بزرگ')).toEqual({ castle: 'queenside' })
    expect(parseVoiceIntent('قلعه بلند')).toEqual({ castle: 'queenside' })
    expect(parseVoiceIntent('قلعه چپ')).toEqual({ castle: 'queenside' })
    expect(parseVoiceIntent('castle kingside')).toEqual({ castle: 'kingside' })
    expect(parseVoiceIntent('castle short')).toEqual({ castle: 'kingside' })
    expect(parseVoiceIntent('castle queenside')).toEqual({ castle: 'queenside' })
    expect(parseVoiceIntent('castle long')).toEqual({ castle: 'queenside' })
    expect(parseVoiceIntent('O-O')).toEqual({ castle: 'kingside' })
    expect(parseVoiceIntent('O-O-O')).toEqual({ castle: 'queenside' })

    // No side named: the board decides which side is legal.
    expect(parseVoiceIntent('قلعه برو')).toEqual({ castle: 'auto' })
    expect(parseVoiceIntent('قلعه کن')).toEqual({ castle: 'auto' })
    expect(parseVoiceIntent('castle')).toEqual({ castle: 'auto' })
    expect(parseVoiceIntent('castle now')).toEqual({ castle: 'auto' })

    // A square makes it a rook move again, exactly as before.
    expect(parseVoiceIntent('قلعه به a6')).toEqual({ piece: 'r', to: 'a6', from: null })
    expect(parseVoiceIntent('castle to a6')).toEqual({ piece: 'r', to: 'a6', from: null })

    // The narrow helper stays a move helper: castling is not a piece plus square.
    expect(parseVoiceMove('قلعه کوچک')).toBeNull()
  })
})
