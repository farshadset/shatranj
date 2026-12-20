import { expect, test } from '@playwright/test'

import {
  jalaliMonthLength,
  tehranDateTimeFromIso,
  tehranDateTimeToIso,
} from '@/lib/admin/persian-date'
import {
  arenaAwardPoints,
  assignArenaPlaces,
  buildArenaTimeline,
  compareTimelineStandings,
  rankTimelinePodium,
  timelineMonthKeyForIso,
  timelineMonthRangeIso,
  timelinePerformancePoints,
  type TimelineMonthlyScoreInput,
  type TimelineParticipantInput,
} from '@/lib/arena/timeline'
import type { ArenaTimelineStanding } from '@/lib/arena/types'

function standing(
  username: string,
  firsts: number,
  seconds: number,
  thirds: number,
  overrides: Partial<ArenaTimelineStanding> = {},
): ArenaTimelineStanding {
  return {
    profileId: `profile-${username}`,
    username,
    arenas: firsts + seconds + thirds,
    firsts,
    seconds,
    thirds,
    performancePoints: timelinePerformancePoints(firsts, seconds, thirds),
    ...overrides,
  }
}

function score(
  category: TimelineMonthlyScoreInput['category'],
  profileId: string,
  username: string,
  performancePoints: number,
  overrides: Partial<TimelineMonthlyScoreInput> = {},
): TimelineMonthlyScoreInput {
  return {
    category,
    profileId,
    username,
    performancePoints,
    firsts: 0,
    seconds: 0,
    thirds: 0,
    arenas: 1,
    ...overrides,
  }
}

function participant(
  arenaId: string,
  profileId: string,
  username: string,
  points: number,
  gamesPlayed: number,
  wins: number,
): TimelineParticipantInput {
  return {
    arenaId,
    profileId,
    username,
    points,
    gamesPlayed,
    wins,
    draws: 0,
    losses: Math.max(0, gamesPlayed - wins),
  }
}

test.describe('arena timeline rules', () => {
  test('monthly ranking uses 3/2/1 podium points instead of firsts or arena points', () => {
    const manySeconds = standing('many-seconds', 1, 13, 0)
    const twoFirsts = standing('two-firsts', 2, 0, 0)

    expect(manySeconds.performancePoints).toBe(29)
    expect(twoFirsts.performancePoints).toBe(6)
    expect(compareTimelineStandings(manySeconds, twoFirsts)).toBeLessThan(0)
    expect(compareTimelineStandings(twoFirsts, manySeconds)).toBeGreaterThan(0)

    const balanced = standing('balanced', 1, 1, 1)
    const twoWins = standing('two-wins', 2, 0, 0)

    expect(balanced.performancePoints).toBe(6)
    expect(twoWins.performancePoints).toBe(6)
    expect(compareTimelineStandings(balanced, twoWins)).toBe(0)

    const third = standing('third', 0, 0, 1)
    const fourth = standing('fourth', 0, 0, 0)
    expect(third.performancePoints).toBe(1)
    expect(fourth.performancePoints).toBe(0)
    expect(compareTimelineStandings(third, fourth)).toBeLessThan(0)
  })

  test('arena places are dense by arena points then games played so every distinct level earns the next monthly award', () => {
    expect(arenaAwardPoints(1)).toBe(3)
    expect(arenaAwardPoints(2)).toBe(2)
    expect(arenaAwardPoints(3)).toBe(1)
    expect(arenaAwardPoints(4)).toBe(0)

    const places = assignArenaPlaces([
      participant('a1', 'p-b', 'B', 7, 4, 3),
      participant('a1', 'p-a', 'A', 7, 4, 3),
      participant('a1', 'p-c', 'C', 7, 4, 1),
      participant('a1', 'p-g', 'G', 7, 2, 2),
      participant('a1', 'p-d', 'D', 0, 0, 0),
      participant('a1', 'p-e', 'E', 3, 2, 1),
      participant('a1', 'p-f', 'F', 0, 1, 0),
    ])

    expect(places).toEqual([
      { profileId: 'p-a', place: 1 },
      { profileId: 'p-b', place: 1 },
      { profileId: 'p-c', place: 1 },
      { profileId: 'p-g', place: 2 },
      { profileId: 'p-e', place: 3 },
      { profileId: 'p-f', place: 4 },
    ])
  })

  test('the current-month range starts at 00:00 Tehran on the first day and ends at the next month', () => {
    const now = new Date(tehranDateTimeToIso({ jy: 1405, jm: 9, jd: 28, hour: 12, minute: 0 }))
    expect(timelineMonthRangeIso(now)).toEqual({
      startIso: tehranDateTimeToIso({ jy: 1405, jm: 9, jd: 1, hour: 0, minute: 0 }),
      endIso: tehranDateTimeToIso({ jy: 1405, jm: 10, jd: 1, hour: 0, minute: 0 }),
    })
  })

  test('month keys use the Tehran Jalali month of the arena close time', () => {
    const khordadEnd = tehranDateTimeToIso({
      jy: 1405,
      jm: 3,
      jd: 31,
      hour: 23,
      minute: 59,
    })
    const tirStart = tehranDateTimeToIso({ jy: 1405, jm: 4, jd: 1, hour: 0, minute: 0 })

    expect(timelineMonthKeyForIso(khordadEnd)).toBe('1405-03')
    expect(timelineMonthKeyForIso(tirStart)).toBe('1405-04')
    expect(timelineMonthRangeIso(new Date(khordadEnd))).toEqual({
      startIso: tehranDateTimeToIso({ jy: 1405, jm: 3, jd: 1, hour: 0, minute: 0 }),
      endIso: tirStart,
    })
  })

  test('builds category podiums only from the persisted monthly scores it is given', () => {
    const now = new Date(tehranDateTimeToIso({ jy: 1405, jm: 9, jd: 28, hour: 12, minute: 0 }))
    const timeline = buildArenaTimeline({
      now,
      arenaCounts: { blitz: 2, bullet: 1 },
      scores: [
        score('blitz', 'p-a', 'علی', 5, { firsts: 1, seconds: 1, arenas: 2 }),
        score('blitz', 'p-b', 'رضا', 5, { firsts: 1, seconds: 1, arenas: 2 }),
        score('blitz', 'p-c', 'سارا', 1, { thirds: 1, arenas: 1 }),
        score('bullet', 'p-z', 'تیرانداز', 3, { firsts: 1, arenas: 1 }),
      ],
    })

    expect(timeline.categories.map((entry) => entry.category)).toEqual([
      'rapid',
      'blitz',
      'bullet',
    ])

    const rapid = timeline.categories[0]
    expect(rapid.currentMonth.podium).toEqual([])
    expect(rapid.currentMonth.arenaCount).toBe(0)

    const blitz = timeline.categories[1]
    expect(blitz.currentMonth.jy).toBe(1405)
    expect(blitz.currentMonth.jm).toBe(9)
    expect(blitz.currentMonth.arenaCount).toBe(2)
    expect(blitz.currentMonth.podium.map((leader) => leader.username)).toEqual([
      'علی',
      'رضا',
      'سارا',
    ])
    expect(blitz.currentMonth.podium.map((leader) => leader.place)).toEqual([1, 1, 2])
    expect(blitz.currentMonth.podium.map((leader) => leader.performancePoints)).toEqual([
      5, 5, 1,
    ])
    expect(blitz.currentMonth.podium[0]).toMatchObject({
      firsts: 1,
      seconds: 1,
      thirds: 0,
      arenas: 2,
      performancePoints: 5,
    })

    const bullet = timeline.categories[2]
    expect(bullet.currentMonth.arenaCount).toBe(1)
    expect(bullet.currentMonth.podium.map((leader) => leader.username)).toEqual(['تیرانداز'])
  })

  test('ties keep every shared place and the next distinct total takes the next place', () => {
    const twoTiedSecond = rankTimelinePodium([
      standing('first', 2, 0, 0),
      standing('second-b', 1, 1, 0),
      standing('second-a', 1, 1, 0),
      standing('third', 0, 0, 1),
      standing('fourth', 0, 0, 0),
    ])

    expect(twoTiedSecond.map((leader) => leader.username)).toEqual([
      'first',
      'second-a',
      'second-b',
      'third',
    ])
    expect(twoTiedSecond.map((leader) => leader.place)).toEqual([1, 2, 2, 3])
    expect(twoTiedSecond.map((leader) => leader.performancePoints)).toEqual([6, 5, 5, 1])

    const twoTiedFirst = rankTimelinePodium([
      standing('winner-b', 1, 0, 0),
      standing('winner-a', 1, 0, 0),
      standing('next', 0, 1, 0),
    ])

    expect(twoTiedFirst.map((leader) => leader.place)).toEqual([1, 1, 2])
    expect(twoTiedFirst.map((leader) => leader.performancePoints)).toEqual([3, 3, 2])

    const everyoneTied = rankTimelinePodium([
      standing('a', 1, 0, 0),
      standing('b', 1, 0, 0),
      standing('c', 1, 0, 0),
    ])
    expect(everyoneTied.map((leader) => leader.place)).toEqual([1, 1, 1])
    expect(everyoneTied).toHaveLength(3)
  })

  test('current-month buckets follow real Jalali month lengths, including 31-day months', () => {
    const farvardinEnd = tehranDateTimeToIso({
      jy: 1405,
      jm: 1,
      jd: 31,
      hour: 23,
      minute: 59,
    })
    const khordadEnd = tehranDateTimeToIso({
      jy: 1405,
      jm: 3,
      jd: 31,
      hour: 23,
      minute: 59,
    })
    const tirStart = tehranDateTimeToIso({ jy: 1405, jm: 4, jd: 1, hour: 0, minute: 0 })
    const shahrivarEnd = tehranDateTimeToIso({
      jy: 1405,
      jm: 6,
      jd: 31,
      hour: 23,
      minute: 59,
    })
    const mehrStart = tehranDateTimeToIso({ jy: 1405, jm: 7, jd: 1, hour: 0, minute: 0 })

    expect(jalaliMonthLength(1405, 1)).toBe(31)
    expect(jalaliMonthLength(1405, 2)).toBe(31)
    expect(jalaliMonthLength(1405, 3)).toBe(31)
    expect(jalaliMonthLength(1405, 6)).toBe(31)
    expect(jalaliMonthLength(1405, 7)).toBe(30)
    expect(tehranDateTimeFromIso(farvardinEnd)).toMatchObject({
      jy: 1405,
      jm: 1,
      jd: 31,
      hour: 23,
      minute: 59,
    })
    expect(tehranDateTimeFromIso(khordadEnd)).toMatchObject({ jy: 1405, jm: 3, jd: 31 })
    expect(tehranDateTimeFromIso(tirStart)).toMatchObject({ jy: 1405, jm: 4, jd: 1 })
    expect(tehranDateTimeFromIso(shahrivarEnd)).toMatchObject({ jy: 1405, jm: 6, jd: 31 })
    expect(tehranDateTimeFromIso(mehrStart)).toMatchObject({ jy: 1405, jm: 7, jd: 1 })

    expect(timelineMonthKeyForIso(farvardinEnd)).toBe('1405-01')
    expect(timelineMonthKeyForIso(khordadEnd)).toBe('1405-03')
    expect(timelineMonthKeyForIso(tirStart)).toBe('1405-04')
    expect(timelineMonthKeyForIso(shahrivarEnd)).toBe('1405-06')
    expect(timelineMonthKeyForIso(mehrStart)).toBe('1405-07')
    expect(timelineMonthRangeIso(new Date(khordadEnd)).endIso).toBe(tirStart)
    expect(timelineMonthRangeIso(new Date(shahrivarEnd)).endIso).toBe(mehrStart)
  })
})
