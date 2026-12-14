import { expect, test } from '@playwright/test'

import {
  AUDIT_MAX_SERVER_GAMES,
  AUDIT_MIN_GAMES,
  auditTarget,
  dayBoundsUtc,
  decideAudit,
  iranDateKey,
  iranHour,
  previousDay,
  seededRandom,
  weightedSample,
} from '@/lib/chess/anti-cheat/audit-rules'

/**
 * The daily audit's arithmetic. The database side is not tested here: these are
 * the numbers the server planner, the laptop script and the policy page all
 * have to agree on.
 */

test.describe('audit day boundaries', () => {
  test('the Tehran day is UTC+03:30, so a UTC evening is already the next day', () => {
    expect(iranDateKey(new Date('2026-12-11T20:29:00Z'))).toBe('2026-12-11')
    expect(iranDateKey(new Date('2026-12-11T20:31:00Z'))).toBe('2026-12-12')
    expect(iranHour(new Date('2026-12-11T20:31:00Z'))).toBe(0)
    expect(iranHour(new Date('2026-12-11T22:31:00Z'))).toBe(2)
  })

  test('the day before and its UTC bounds', () => {
    expect(previousDay('2026-12-12')).toBe('2026-12-11')
    expect(previousDay('2027-01-01')).toBe('2026-12-31')
    expect(dayBoundsUtc('2026-12-12')).toEqual({
      start: '2026-12-11T20:30:00.000Z',
      end: '2026-12-12T20:30:00.000Z',
    })
  })
})

test.describe('audit target', () => {
  test('is the percentage, floored at the minimum and capped', () => {
    expect(auditTarget(0)).toBe(0)
    expect(auditTarget(-3)).toBe(0)
    expect(auditTarget(20)).toBe(AUDIT_MIN_GAMES)
    expect(auditTarget(100)).toBe(5)
    expect(auditTarget(200)).toBe(10)
    expect(auditTarget(1000)).toBe(AUDIT_MAX_SERVER_GAMES)
  })
})

test.describe('sampling', () => {
  test('the seeded random is repeatable', () => {
    const a = seededRandom('2026-12-11:server')
    const b = seededRandom('2026-12-11:server')
    const first = [a(), a(), a()]
    const second = [b(), b(), b()]
    expect(first).toEqual(second)
    expect(seededRandom('2026-12-12:server')()).not.toBe(first[0])
  })

  test('weighted sampling picks without replacement and honours zero weight', () => {
    const items = ['a', 'b', 'c', 'd']
    const weights: Record<string, number> = { a: 4, b: 2, c: 1, d: 0 }
    const random = seededRandom('probe')
    const picked = weightedSample(items, (item) => weights[item], 3, random)
    expect(picked).toHaveLength(3)
    expect(new Set(picked).size).toBe(3)
    expect(picked).not.toContain('d')
  })

  test('a heavier item wins the first ticket when the random is fixed', () => {
    const items = ['heavy', 'light']
    const weights: Record<string, number> = { heavy: 9, light: 1 }
    // random() just under 0.9 lands in the heavy item's share.
    expect(weightedSample(items, (item) => weights[item], 1, () => 0.89)).toEqual(['heavy'])
    expect(weightedSample(items, (item) => weights[item], 1, () => 0.91)).toEqual(['light'])
  })
})

test.describe('who audits', () => {
  const at = (iso: string) => new Date(iso)

  test('nothing happens before 02:00 Tehran', () => {
    const decision = decideAudit({
      now: at('2026-12-11T22:00:00Z'), // 01:30 Tehran
      gameCount: 200,
      laptopGames: 0,
      serverGames: 0,
    })
    expect(decision.action).toBe('too-early')
    expect(decision.auditDay).toBe('2026-12-11')
  })

  test('the laptop covering the minimum skips the server', () => {
    const decision = decideAudit({
      now: at('2026-12-12T00:00:00Z'), // 03:30 Tehran
      gameCount: 200,
      laptopGames: AUDIT_MIN_GAMES,
      serverGames: 0,
    })
    expect(decision.action).toBe('laptop-covered')
    expect(decision.serverGames).toBe(0)
  })

  test('the server fills what the laptop and its own passes left', () => {
    const first = decideAudit({
      now: at('2026-12-12T00:00:00Z'),
      gameCount: 200,
      laptopGames: 2,
      serverGames: 0,
    })
    expect(first.action).toBe('run')
    expect(first.serverGames).toBe(8)

    const later = decideAudit({
      now: at('2026-12-12T00:00:00Z'),
      gameCount: 200,
      laptopGames: 2,
      serverGames: 8,
    })
    expect(later.action).toBe('nothing')
    expect(later.serverGames).toBe(0)
  })

  test('a day with no games asks for nothing', () => {
    const decision = decideAudit({
      now: at('2026-12-12T00:00:00Z'),
      gameCount: 0,
      laptopGames: 0,
      serverGames: 0,
    })
    expect(decision.action).toBe('nothing')
    expect(decision.target).toBe(0)
  })
})
