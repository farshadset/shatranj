import {
  PERSIAN_MONTH_NAMES,
  addJalaliMonths,
  tehranDateTimeFromIso,
  tehranDateTimeToIso,
} from '@/lib/admin/persian-date'
import { toPersianDigits } from '@/lib/news/format'

import type {
  ArenaCategory,
  ArenaCategoryTimeline,
  ArenaTimeline,
  ArenaTimelineLeader,
  ArenaTimelineStanding,
} from './types'

export const TIMELINE_CATEGORIES: ArenaCategory[] = ['rapid', 'blitz', 'bullet']

export interface TimelineParticipantInput {
  arenaId: string
  profileId: string
  username: string
  points: number
  gamesPlayed: number
  wins: number
  draws: number
  losses: number
}

export interface ArenaPlacement {
  profileId: string
  place: number
}

export interface TimelineMonthlyScoreInput {
  category: ArenaCategory
  profileId: string
  username: string
  performancePoints: number
  firsts: number
  seconds: number
  thirds: number
  arenas: number
}

function persianMonthKey(jy: number, jm: number): string {
  return `${jy}-${String(jm).padStart(2, '0')}`
}

export function timelineMonthLabel(jy: number, jm: number): string {
  return `${PERSIAN_MONTH_NAMES[jm - 1]} ${toPersianDigits(String(jy))}`
}

/** Jalali month key used by persisted monthly scores, from an instant's Tehran time. */
export function timelineMonthKeyForIso(iso: string): string {
  const parts = tehranDateTimeFromIso(iso)
  return persianMonthKey(parts.jy, parts.jm)
}

export function timelineMonthRangeIso(now: Date): { startIso: string; endIso: string } {
  const parts = tehranDateTimeFromIso(now.toISOString())
  const next = addJalaliMonths(parts.jy, parts.jm, 1)
  return {
    startIso: tehranDateTimeToIso({
      jy: parts.jy,
      jm: parts.jm,
      jd: 1,
      hour: 0,
      minute: 0,
    }),
    endIso: tehranDateTimeToIso({
      jy: next.jy,
      jm: next.jm,
      jd: 1,
      hour: 0,
      minute: 0,
    }),
  }
}

export function timelineMonthStartIso(now: Date): string {
  return timelineMonthRangeIso(now).startIso
}

export function timelinePerformancePoints(
  firsts: number,
  seconds: number,
  thirds: number,
): number {
  return firsts * 3 + seconds * 2 + thirds
}

export function arenaAwardPoints(place: number): number {
  if (place === 1) return 3
  if (place === 2) return 2
  if (place === 3) return 1
  return 0
}

/**
 * Monthly leaders are ordered by weighted podium points: 3 per arena win, 2 per
 * second place and 1 per third place. Equal totals stay tied.
 */
export function compareTimelineStandings(
  a: ArenaTimelineStanding,
  b: ArenaTimelineStanding,
): number {
  return b.performancePoints - a.performancePoints
}

/**
 * Arena places are dense by arena points, then games played: equal points are
 * split by more games first, while players with the same points and games share
 * a place. Ties never skip a place or the monthly points that come with it.
 */
export function assignArenaPlaces(participants: TimelineParticipantInput[]): ArenaPlacement[] {
  const eligible = participants
    .filter((participant) => participant.gamesPlayed > 0)
    .slice()
    .sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points
      if (b.gamesPlayed !== a.gamesPlayed) return b.gamesPlayed - a.gamesPlayed
      return a.profileId.localeCompare(b.profileId)
    })

  let previousPoints: number | null = null
  let previousGames: number | null = null
  let currentPlace = 0
  return eligible.map((participant) => {
    if (
      previousPoints === null ||
      participant.points !== previousPoints ||
      participant.gamesPlayed !== previousGames
    ) {
      currentPlace += 1
      previousPoints = participant.points
      previousGames = participant.gamesPlayed
    }
    return { profileId: participant.profileId, place: currentPlace }
  })
}

/**
 * Dense podium ranking: every player tied on a point total shares that place
 * and the next distinct total takes the next place, so a tie at first or second
 * never leaves the third line empty when another distinct total exists.
 */
export function rankTimelinePodium(
  standings: ArenaTimelineStanding[],
): ArenaTimelineLeader[] {
  const sorted = standings
    .slice()
    .sort((a, b) => compareTimelineStandings(a, b) || a.profileId.localeCompare(b.profileId))
  const podium: ArenaTimelineLeader[] = []
  let previousPoints: number | null = null
  let place = 0
  for (const standing of sorted) {
    if (previousPoints === null || standing.performancePoints !== previousPoints) {
      place += 1
      previousPoints = standing.performancePoints
    }
    if (place > 3) break
    podium.push({ ...standing, place })
  }
  return podium
}

export function buildArenaTimeline(input: {
  now: Date
  arenaCounts: Partial<Record<ArenaCategory, number>>
  scores: TimelineMonthlyScoreInput[]
}): ArenaTimeline {
  const nowParts = tehranDateTimeFromIso(input.now.toISOString())
  const monthKey = persianMonthKey(nowParts.jy, nowParts.jm)

  const categories: ArenaCategoryTimeline[] = TIMELINE_CATEGORIES.map((category) => {
    const standings: ArenaTimelineStanding[] = input.scores
      .filter((score) => score.category === category)
      .map((score) => ({
        profileId: score.profileId,
        username: score.username,
        arenas: score.arenas,
        firsts: score.firsts,
        seconds: score.seconds,
        thirds: score.thirds,
        performancePoints: score.performancePoints,
      }))
    return {
      category,
      currentMonth: {
        monthKey,
        jy: nowParts.jy,
        jm: nowParts.jm,
        label: timelineMonthLabel(nowParts.jy, nowParts.jm),
        arenaCount: input.arenaCounts[category] ?? 0,
        podium: rankTimelinePodium(standings),
      },
    }
  })

  return { now: input.now.toISOString(), categories }
}
