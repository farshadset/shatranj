import type { RoomSession } from '@/lib/chess/types'

export type ArenaCategory = 'bullet' | 'blitz' | 'rapid'
export type ArenaStatus = 'draft' | 'upcoming' | 'active' | 'finished' | 'cancelled'
export type ArenaMatchStatus = 'matched' | 'playing' | 'finished' | 'cancelled'
export type ArenaResult = 'white' | 'black' | 'draw'

export interface ArenaCategoryRatings {
  bullet: number
  blitz: number
  rapid: number
  daily: number
}

export interface ArenaViewer {
  profileId: string
  username: string
  rating: number
  seatKey: string
  categoryRatings: ArenaCategoryRatings
}

export interface ArenaEventView {
  id: string
  title: string
  category: ArenaCategory
  timeControlMs: number
  incrementMs: number
  minRating: number
  maxRating: number | null
  startsAt: string
  endsAt: string
  status: ArenaStatus
  isPublished: boolean
  participantCount: number
  queueCount: number
  isReminder: boolean
}

export interface ArenaStanding {
  profileId: string
  username: string
  points: number
  gamesPlayed: number
  wins: number
  draws: number
  losses: number
  place: number
  awardPoints: number
  isMe: boolean
}

export interface ArenaMatchView {
  id: string
  arenaId: string
  arenaTitle: string
  whiteUsername: string
  blackUsername: string
  whiteRating: number
  blackRating: number
  whiteScore: number
  blackScore: number
  result: ArenaResult | null
  status: ArenaMatchStatus
  roomId: string | null
  createdAt: string
  endedAt: string | null
  myColor: 'white' | 'black' | null
  opponentUsername: string | null
  opponentRating: number | null
  cancelReason: string | null
  lastFen: string | null
}

export interface ArenaQueueView {
  arenaId: string
  arenaTitle: string
  queueId: string
  joinedAt: string
  expiresAt: string
}

export interface ArenaMyMatchView {
  matchId: string
  arenaId: string
  arenaTitle: string
  roomId: string | null
  color: 'white' | 'black'
  opponentUsername: string
  opponentRating: number
  status: ArenaMatchStatus
}

export interface ArenaSelectedView {
  arena: ArenaEventView
  categoryRating: number | null
  ratingEligible: boolean
  standings: ArenaStanding[]
  myStanding: ArenaStanding | null
  liveMatches: ArenaMatchView[]
  recentMatches: ArenaMatchView[]
  finishedMatchCount: number
  recentMatchCount: number
  myQueue: ArenaQueueView | null
  canQueue: boolean
  blockReason: string | null
}

export interface ArenaState {
  now: string
  viewer: ArenaViewer | null
  active: ArenaEventView[]
  upcoming: ArenaEventView[]
  history: ArenaEventView[]
  selected: ArenaSelectedView | null
  myQueues: ArenaQueueView[]
  myMatch: ArenaMyMatchView | null
}

export interface ArenaRoomHandoff {
  roomId: string
  matchId: string
  arenaId: string
  arenaTitle: string
  session: RoomSession
}

export interface ArenaStateResponse {
  state: ArenaState
  room?: ArenaRoomHandoff | null
}

export interface ArenaRoomContext {
  arenaId: string
  matchId: string
  arenaTitle: string
  roomId: string
  savedAt: number
}

export interface ArenaTimelineStanding {
  profileId: string
  username: string
  arenas: number
  firsts: number
  seconds: number
  thirds: number
  performancePoints: number
}

export interface ArenaTimelineLeader extends ArenaTimelineStanding {
  place: number
}

export interface ArenaTimelineMonth {
  monthKey: string
  jy: number
  jm: number
  label: string
  arenaCount: number
  podium: ArenaTimelineLeader[]
}

export interface ArenaCategoryTimeline {
  category: ArenaCategory
  currentMonth: ArenaTimelineMonth
}

export interface ArenaTimeline {
  now: string
  categories: ArenaCategoryTimeline[]
}
