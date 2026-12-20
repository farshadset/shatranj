import { expect, test } from '@playwright/test'

import {
  CLUB_CHALLENGE_DESCRIPTION_MAX,
  parseClubChallengeTimeControl,
  validateClubChallengeInput,
} from '@/lib/clubs/challenges'

test.describe('club challenge rules', () => {
  test('parses time controls with either separator, Persian digits and optional category', () => {
    expect(parseClubChallengeTimeControl('1|2 bullet')).toEqual({
      ok: true,
      value: { timeControlMs: 60_000, incrementMs: 2_000, category: 'bullet' },
    })
    expect(parseClubChallengeTimeControl('3+2 blitz')).toEqual({
      ok: true,
      value: { timeControlMs: 180_000, incrementMs: 2_000, category: 'blitz' },
    })
    expect(parseClubChallengeTimeControl('۱۰|۵ راپید')).toEqual({
      ok: true,
      value: { timeControlMs: 600_000, incrementMs: 5_000, category: 'rapid' },
    })
    expect(parseClubChallengeTimeControl('0.25|0')).toEqual({
      ok: true,
      value: { timeControlMs: 15_000, incrementMs: 0, category: 'bullet' },
    })
    expect(parseClubChallengeTimeControl('5+0')).toEqual({
      ok: true,
      value: { timeControlMs: 300_000, incrementMs: 0, category: 'blitz' },
    })
  })

  test('rejects contradictory, malformed and out-of-range time controls', () => {
    expect(parseClubChallengeTimeControl('3|2 bullet').ok).toBe(false)
    expect(parseClubChallengeTimeControl('1|2 bullet blitz').ok).toBe(false)
    expect(parseClubChallengeTimeControl('سریع').ok).toBe(false)
    expect(parseClubChallengeTimeControl('200|0 rapid').ok).toBe(false)
    expect(parseClubChallengeTimeControl('1|61')).toEqual({
      ok: false,
      message: 'زمان بازی باید بین ۱۵ ثانیه و ۱۲۰ دقیقه و افزایش آن حداکثر ۶۰ ثانیه باشد.',
    })
    expect(parseClubChallengeTimeControl(null).ok).toBe(false)
  })

  test('validates the schedule window and trims the description', () => {
    const now = Date.parse('2026-12-21T10:00:00.000Z')
    const accepted = validateClubChallengeInput(
      {
        startsAt: '2026-12-21T11:00:00.000Z',
        endsAt: '2026-12-21T13:00:00.000Z',
        timeControl: '3|2 blitz',
        description: '  بازی دوستانه  ',
      },
      now,
    )
    expect(accepted.ok).toBe(true)
    if (accepted.ok) {
      expect(accepted.value.description).toBe('بازی دوستانه')
      expect(accepted.value.category).toBe('blitz')
    }

    const past = validateClubChallengeInput(
      {
        startsAt: '2026-12-21T09:59:00.000Z',
        endsAt: '2026-12-21T13:00:00.000Z',
        timeControl: '3|2 blitz',
      },
      now,
    )
    expect(past.ok).toBe(false)
    if (!past.ok) expect(past.error.field).toBe('startsAt')

    const backwards = validateClubChallengeInput(
      {
        startsAt: '2026-12-21T11:00:00.000Z',
        endsAt: '2026-12-21T11:00:00.000Z',
        timeControl: '3|2 blitz',
      },
      now,
    )
    expect(backwards.ok).toBe(false)
    if (!backwards.ok) expect(backwards.error.field).toBe('endsAt')
  })

  test('refuses long and blocked descriptions and tags the moderation category', () => {
    const now = Date.parse('2026-12-21T10:00:00.000Z')
    const base = {
      startsAt: '2026-12-21T11:00:00.000Z',
      endsAt: '2026-12-21T13:00:00.000Z',
      timeControl: '3|2 blitz',
    }

    const tooLong = validateClubChallengeInput(
      { ...base, description: 'ب'.repeat(CLUB_CHALLENGE_DESCRIPTION_MAX + 1) },
      now,
    )
    expect(tooLong.ok).toBe(false)
    if (!tooLong.ok) {
      expect(tooLong.error.field).toBe('description')
      expect(tooLong.error.moderationCategory).toBeUndefined()
    }

    const blocked = validateClubChallengeInput({ ...base, description: 'توضیح سکس' }, now)
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) {
      expect(blocked.error.field).toBe('description')
      expect(blocked.error.moderationCategory).toBe('sexual')
    }
  })
})
