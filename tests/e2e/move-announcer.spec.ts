import { test, expect } from '@playwright/test'

import { describeMove, describeOutcome } from '@/lib/chess/move-announcer'

/**
 * What the opponent's move sounds like.
 *
 * The point of the sentences is that they can be heard rather than read, so the tests
 * are about how they sound: no letter names, no punctuation a voice has to guess at,
 * and a check or a mate said out loud because those are the two moves a player who
 * cannot see the board most needs to be told about.
 */
test.describe('move announcements', () => {
  test('names the piece and the square in Persian', () => {
    expect(describeMove('wn', 'f3', 'fa')).toBe('اسب به f3')
    expect(describeMove('wp', 'e4', 'fa')).toBe('پیاده به e4')
    expect(describeMove('wq', 'd1', 'fa')).toBe('وزیر به d1')
    expect(describeMove('wb', 'c4', 'fa')).toBe('فیل به c4')
    expect(describeMove('wr', 'a3', 'fa')).toBe('رخ به a3')
    expect(describeMove('wk', 'g1', 'fa')).toBe('شاه به g1')
  })

  test('names the colour for a black piece, since the two are heard alike', () => {
    // "اسب" said twice in a row is one knight, not two. Saying which side it is is
    // what makes the sentence mean anything.
    expect(describeMove('wn', 'f3', 'fa')).not.toBe(describeMove('bn', 'f3', 'fa'))
    expect(describeMove('bn', 'f3', 'fa')).toBe('اسب سیاه به f3')
    expect(describeMove('bq', 'd8', 'fa')).toBe('وزیر سیاه به d8')
  })

  test('says it in English too', () => {
    expect(describeMove('wn', 'f3', 'en')).toBe('knight to f3')
    expect(describeMove('wp', 'e4', 'en')).toBe('pawn to e4')
    expect(describeMove('bk', 'g1', 'en')).toBe('black king to g1')
  })

  test('says a check and a mate out loud', () => {
    expect(describeMove('wr', 'a8', 'fa', true, false)).toBe('رخ به a8، چک')
    expect(describeMove('wr', 'a8', 'fa', true, true)).toBe('رخ به a8، کیش و مات')
    expect(describeMove('wr', 'a8', 'en', true, false)).toBe('rook to a8, check')
    expect(describeMove('wr', 'a8', 'en', true, true)).toBe('rook to a8, checkmate')
  })

  test('leaves an ordinary move plain', () => {
    // A "check" on every move would train the ear to stop listening for it.
    expect(describeMove('wp', 'e4', 'fa')).toBe('پیاده به e4')
  })

  test('says how the game ended, from the player\'s side of the board', () => {
    // From the player's side because that is how somebody who cannot see the board
    // needs it: not "checkmate, black wins" but what happened to them.
    expect(describeOutcome('checkmate', 'white', null, 'white', 'fa')).toBe('کیش و مات! شما برنده شدید.')
    expect(describeOutcome('checkmate', 'black', null, 'white', 'fa')).toBe('کیش و مات. حریف برنده شد.')
    expect(describeOutcome('checkmate', 'white', null, 'black', 'fa')).toBe('کیش و مات. حریف برنده شد.')
    expect(describeOutcome('checkmate', 'black', null, 'black', 'fa')).toBe('کیش و مات! شما برنده شدید.')
  })

  test('says a resignation for what it is', () => {
    // "Resigned" and "lost" are different facts, and only one of them is about skill.
    expect(describeOutcome('checkmate', 'white', 'black resigned', 'white', 'fa')).toBe('حریف انصراف داد.')
    expect(describeOutcome('checkmate', 'black', 'black resigned', 'white', 'fa')).toBe('شما انصراف دادید.')
    expect(describeOutcome('draw', null, 'opening conceded', 'white', 'fa')).toBe('بازی لغو شد.')
  })

  test('says a flag falling, and who it fell for', () => {
    expect(describeOutcome('timeout', 'white', null, 'white', 'fa')).toBe('به وقت برنده شدید.')
    expect(describeOutcome('timeout', 'black', null, 'white', 'fa')).toBe('حریف به وقت برنده شد.')
  })

  test('says a draw is a draw', () => {
    expect(describeOutcome('draw', null, 'agreement', 'white', 'fa')).toBe('بازی مساوی شد.')
    expect(describeOutcome('draw', null, null, 'white', 'fa')).toBe('بازی مساوی شد.')
  })

  test('says the ending in English too', () => {
    expect(describeOutcome('checkmate', 'white', null, 'white', 'en')).toBe('Checkmate! You won.')
    expect(describeOutcome('timeout', 'black', null, 'white', 'en')).toBe('Your opponent won on time.')
    expect(describeOutcome('draw', null, null, 'white', 'en')).toBe('The game is a draw.')
  })

  test('never repeats "checkmate", which the move already said', () => {
    // The mating move is read with those words, and saying them again is how a player
    // learns the voice is not worth listening to.
    const ending = describeOutcome('checkmate', 'white', null, 'white', 'fa')
    expect(ending).not.toContain('کیش و مات. ')
    expect(describeMove('wr', 'a8', 'fa', true, true)).toContain('کیش و مات')
  })

  test('says nothing for a game that has not ended', () => {
    expect(describeOutcome('active', null, null, 'white', 'fa')).toBe('')
    expect(describeOutcome('waiting', null, null, 'white', 'fa')).toBe('')
  })
})
