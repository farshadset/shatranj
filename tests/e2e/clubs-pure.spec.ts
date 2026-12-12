import { expect, test } from '@playwright/test'

import {
  CLUB_DESCRIPTION_MAX,
  CLUB_MEMBER_CAP,
  CLUB_NAME_MAX,
  WAR_CHALLENGE_TEMPLATES,
  clubNameCandidates,
  ratingDeltaForPlace,
  validateClubInput,
  warGroupSizes,
  warWindow,
} from '@/lib/clubs/rules'

test.describe('club war rules', () => {
  test('member cap and description limits are the published numbers', () => {
    expect(CLUB_MEMBER_CAP).toBe(50)
    expect(CLUB_NAME_MAX).toBe(7)
    expect(CLUB_DESCRIPTION_MAX).toBe(30)
  })

  test('group sizes never leave a club alone and always add up', () => {
    for (let total = 2; total <= 40; total += 1) {
      const sizes = warGroupSizes(total)
      expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(total)
      expect(sizes.every((size) => size >= 2 && size <= 4)).toBe(true)
    }

    expect(warGroupSizes(1)).toEqual([])
    expect(warGroupSizes(2)).toEqual([2])
    expect(warGroupSizes(3)).toEqual([3])
    expect(warGroupSizes(4)).toEqual([4])
    expect(warGroupSizes(5)).toEqual([3, 2])
    expect(warGroupSizes(6)).toEqual([4, 2])
    expect(warGroupSizes(9)).toEqual([4, 3, 2])
    expect(warGroupSizes(13)).toEqual([4, 4, 3, 2])
  })

  test('the war is the first seven UTC days of its month, including January', () => {
    const december = warWindow(new Date('2026-12-19T23:59:59.000Z'))
    expect(december.monthKey).toBe('2026-12')
    expect(december.startsAt.toISOString()).toBe('2026-12-01T00:00:00.000Z')
    expect(december.endsAt.toISOString()).toBe('2026-12-08T00:00:00.000Z')

    const january = warWindow(new Date('2027-01-01T00:00:00.000Z'))
    expect(january.monthKey).toBe('2027-01')
    expect(january.startsAt.toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })

  test('first place is +40 and last place is -40 in every group size', () => {
    for (const size of [2, 3, 4]) {
      expect(ratingDeltaForPlace(1, size)).toBe(40)
      expect(ratingDeltaForPlace(size, size)).toBe(-40)
    }
    expect(ratingDeltaForPlace(1, 3)).toBe(40)
    expect(ratingDeltaForPlace(2, 3)).toBe(0)
    expect(ratingDeltaForPlace(3, 3)).toBe(-40)
    expect(ratingDeltaForPlace(1, 1)).toBe(0)
  })

  test('the four challenges are unique, rated and ordered by clock', () => {
    expect(WAR_CHALLENGE_TEMPLATES).toHaveLength(4)
    expect(new Set(WAR_CHALLENGE_TEMPLATES.map((challenge) => challenge.name)).size).toBe(4)
    const clocks = WAR_CHALLENGE_TEMPLATES.map((challenge) => challenge.timeControlMs)
    expect(clocks).toEqual([60_000, 120_000, 180_000, 300_000])
    expect(
      WAR_CHALLENGE_TEMPLATES.every(
        (challenge) =>
          challenge.winPoints === 3 &&
          challenge.drawPoints === 1 &&
          challenge.lossPoints === 0,
      ),
    ).toBe(true)
  })

  test('club validation trims, uppercases tags and rejects names a club cannot use', () => {
    const accepted = validateClubInput({
      name: '  عقاب   ها  ',
      tag: 'eagle',
      description: '  یک باشگاه  ',
      emblem: 'crown',
    })
    expect(accepted.ok).toBe(true)
    if (accepted.ok) {
      expect(accepted.value.name).toBe('عقاب ها')
      expect(accepted.value.tag).toBe('EAGLE')
      expect(accepted.value.description).toBe('یک باشگاه')
      expect(accepted.value.emblem).toBe('crown')
    }

    expect(validateClubInput({ name: 'اب', tag: 'AB' }).ok).toBe(false)
    expect(validateClubInput({ name: 'باشگاه‌ها', tag: 'AB' }).ok).toBe(false)
    expect(validateClubInput({ name: 'باشگاه', tag: 'A' }).ok).toBe(false)
    expect(validateClubInput({ name: 'باشگاه', tag: 'تست' }).ok).toBe(false)
    expect(
      validateClubInput({
        name: 'باشگاه',
        tag: 'AB',
        description: 'x'.repeat(CLUB_DESCRIPTION_MAX + 1),
      }).ok,
    ).toBe(false)
  })

  test('suggested club names stay inside the length limits and never repeat the base', () => {
    const candidates = clubNameCandidates('  عقاب  ')
    expect(candidates.length).toBeGreaterThanOrEqual(3)
    expect(candidates[0]).toBe('عقاب ۲')
    expect(new Set(candidates).size).toBe(candidates.length)
    expect(
      candidates.every(
        (candidate) => candidate.length <= CLUB_NAME_MAX && candidate !== 'عقاب',
      ),
    ).toBe(true)

    const longBase = 'ب'.repeat(CLUB_NAME_MAX)
    expect(
      clubNameCandidates(longBase).every(
        (candidate) => candidate.length <= CLUB_NAME_MAX,
      ),
    ).toBe(true)
  })
})
