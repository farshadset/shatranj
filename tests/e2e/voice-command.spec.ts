import { test, expect } from '@playwright/test'

import {
  parseVoiceMove,
  parseVoiceCommand,
  voiceFailureMessage,
  VOICE_COMMAND_EXAMPLES,
  VOICE_COMMAND_EXAMPLES_EN,
  type VoiceParseFailure,
} from '@/lib/chess/voice-command'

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
})
