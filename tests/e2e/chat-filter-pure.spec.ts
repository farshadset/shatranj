import { expect, test } from '@playwright/test'

import { filterChatText } from '@/lib/moderation/chat-filter'
import { usernameValidationMessage } from '@/lib/profile/username'
import { validateClubInput } from '@/lib/clubs/rules'
import { validateClubChallengeInput } from '@/lib/clubs/challenges'
import { validateHubClubInput } from '@/lib/club-hub/rules'

/**
 * The shared content rule and the fields it is wired into.
 *
 * `src/lib/moderation/chat-filter.ts` lists every user-writable field that must
 * call it. When a field is added there, add a case here: this file is the only
 * place that checks the list is actually applied rather than only written down.
 */

test.describe('content filter', () => {
  test('blocks the categories, including the usual evasions', () => {
    for (const text of [
      'کیر',
      'ک ی ر',
      'کـــیر',
      'کیییر',
      'کون',
      'کصکش',
      'مادرجنده',
      'سکس',
      'شرموطه',
      'f u c k',
      'f.u.c.k',
      'fuuuck',
      'FUCK',
      'p u s s y',
      'porn',
      'nigger',
      'خامنه‌ای',
      'آیت الله',
      'امام زمان',
      'حضرت عباس',
      'قرآن',
      'پیامبر',
      'اسلام',
      'یا الله',
      'مرگ بر اسراییل',
    ]) {
      expect(filterChatText(text).allowed, `must block ${JSON.stringify(text)}`).toBe(false)
    }
  })

  test('does not block ordinary words that share letters with a term', () => {
    for (const text of [
      'سلام، بازی خوبی بود',
      'کسب و کار',
      'کسری',
      'کسی',
      'سکون',
      'کشور',
      'کوتاه',
      'کوروش',
      'انشالله',
      'مسابقه',
      'Class A analysis',
      'assist',
      'classic',
      'شطرنج خوب',
      'امیر',
      'Hassan',
    ]) {
      expect(filterChatText(text).allowed, `must allow ${JSON.stringify(text)}`).toBe(true)
    }
  })
})

test.describe('the filter is applied to names, not only chat', () => {
  test('usernames', () => {
    expect(usernameMessage('badname')).toBeNull()
    expect(usernameMessage('کیر')).not.toBeNull()
    expect(usernameMessage('fuck')).not.toBeNull()
    expect(usernameMessage('خامنه‌ای')).not.toBeNull()
  })

  test('club names and descriptions', () => {
    expect(
      validateClubInput({ name: 'عقاب', tag: 'EAGLE', description: 'یک باشگاه شطرنجی' }).ok,
    ).toBe(true)
    expect(validateClubInput({ name: 'باشگاه کیر', tag: 'BAD' }).ok).toBe(false)
    expect(
      validateClubInput({ name: 'باشگاه عقاب', tag: 'BAD', description: 'توضیح سکس' }).ok,
    ).toBe(false)
  })

  test('club hub names and descriptions', () => {
    expect(
      validateHubClubInput({ name: 'عقاب', tag: 'EAGLE', description: 'یک کلاب شطرنجی' }).ok,
    ).toBe(true)
    expect(validateHubClubInput({ name: 'کلاب کیر', tag: 'BAD' }).ok).toBe(false)
    expect(
      validateHubClubInput({ name: 'کلاب عقاب', tag: 'BAD', description: 'توضیح سکس' }).ok,
    ).toBe(false)
  })

  test('club challenge descriptions', () => {
    const now = Date.parse('2026-12-21T10:00:00.000Z')
    const base = {
      startsAt: '2026-12-22T10:00:00.000Z',
      endsAt: '2026-12-22T12:00:00.000Z',
      timeControl: '3|2 blitz',
    }
    expect(validateClubChallengeInput({ ...base, description: 'بازی دوستانه' }, now).ok).toBe(true)
    expect(validateClubChallengeInput({ ...base, description: 'توضیح سکس' }, now).ok).toBe(false)
  })
})

function usernameMessage(value: string): string | null {
  return usernameValidationMessage(value)
}
