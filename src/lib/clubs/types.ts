import type { RoomSession } from '@/lib/chess/types'
import type { ClubEmblem } from '@/lib/clubs/rules'

export type ClubRole = 'leader' | 'officer' | 'member'

export interface ClubSummary {
  id: string
  name: string
  tag: string
  description: string
  emblem: ClubEmblem
  rating: number
  warsPlayed: number
  warPoints: number
  memberCount: number
  leaderUsername: string | null
  createdAt: string
  /** True when this is the viewer's own club. */
  isMine: boolean
}

export interface ClubMemberView {
  profileId: string
  username: string
  rating: number
  role: ClubRole
  joinedAt: string
}

export interface ClubDetail extends ClubSummary {
  members: ClubMemberView[]
  myRole: ClubRole | null
  /** The viewer's one membership, whether it is this club or another. */
  viewerMembership: { clubId: string; role: ClubRole } | null
  warEnabled: boolean
  canManage: boolean
  /** Present only for members: how many clubmates are online right now. */
  onlineMemberCount?: number
  /** Present only for members: pending club-to-club challenges addressed to this club. */
  incomingChallengeCount?: number
}

export type ClubChallengeStatus = 'pending' | 'accepted' | 'rejected'
export type ClubChallengeCategory = 'bullet' | 'blitz' | 'rapid'

export interface ClubChallengeClubView {
  id: string
  name: string
  tag: string
  emblem: ClubEmblem
}

export interface ClubChallengeView {
  id: string
  fromClub: ClubChallengeClubView
  toClub: ClubChallengeClubView
  startsAt: string
  endsAt: string
  timeControlMs: number
  incrementMs: number
  category: ClubChallengeCategory
  description: string
  status: ClubChallengeStatus
  createdAt: string
  respondedAt: string | null
}

export interface ClubChallengeInbox {
  challenges: ClubChallengeView[]
  pendingCount: number
  canRespond: boolean
}

export interface ClubsOverview {
  viewer: { username: string; profileId: string } | null
  myClub: ClubDetail | null
  clubs: ClubSummary[]
}

export type WarStatus = 'upcoming' | 'active' | 'finished'
export type WarMatchStatus = 'matched' | 'playing' | 'finished' | 'cancelled'

export interface WarChallenge {
  id: string
  name: string
  category: 'bullet' | 'blitz' | 'rapid'
  timeControlMs: number
  incrementMs: number
  winPoints: number
  drawPoints: number
  lossPoints: number
  isActive: boolean
}

export interface WarStanding {
  clubId: string
  name: string
  tag: string
  emblem: ClubEmblem
  rating: number
  points: number
  wins: number
  draws: number
  losses: number
  matchesPlayed: number
  place: number | null
  ratingDelta: number | null
  isMine: boolean
}

export interface WarPlayerView {
  profileId: string
  username: string
  clubId: string
  clubName: string
  clubTag: string
}

export interface WarMatchView {
  id: string
  status: WarMatchStatus
  challengeId: string
  challengeName: string
  white: WarPlayerView
  black: WarPlayerView
  roomId: string | null
  result: 'white' | 'black' | 'draw' | null
  whiteScore: number
  blackScore: number
  /** Which side the viewer is on; null when the match is not theirs. */
  myColor: 'white' | 'black' | null
  createdAt: string
  settledAt: string | null
}

export interface WarContributor {
  clubId: string
  profileId: string
  username: string
  rating: number
  points: number
  wins: number
  draws: number
  matchesPlayed: number
}

export interface WarQueueView {
  id: string
  challengeId: string
  joinedAt: string
  expiresAt: string
  /** How many waiting players in this group and challenge are ahead of this ticket. */
  position: number
}

export interface WarOverview {
  id: string
  monthKey: string
  name: string
  status: WarStatus
  startsAt: string
  endsAt: string
  groupedAt: string | null
}

export interface WarGroupView {
  id: string
  name: string
  standings: WarStanding[]
}

export interface WarState {
  now: string
  viewer: { username: string; profileId: string } | null
  war: WarOverview | null
  challenges: WarChallenge[]
  myClub: (ClubSummary & { role: ClubRole; warEnabled: boolean }) | null
  myGroup: WarGroupView | null
  myQueue: WarQueueView | null
  myMatch: WarMatchView | null
  contributors: WarContributor[]
  recentMatches: WarMatchView[]
  nextWar: { name: string; startsAt: string; endsAt: string } | null
  canQueue: boolean
  blockReason: string | null
}

export interface WarStateResponse extends WarState {
  /** Present only on the call that created the viewer's seat in a new war room. */
  session: RoomSession | null
}

export type ClubActionErrorCode =
  | 'NO_SESSION'
  | 'CLUB_NOT_FOUND'
  | 'ALREADY_IN_CLUB'
  | 'ALREADY_LEADS_CLUB'
  | 'NOT_A_MEMBER'
  | 'NOT_LEADER'
  | 'NOT_IN_WAR'
  | 'CLUB_FULL'
  | 'CLUB_NAME_OR_TAG_TAKEN'
  | 'CLUB_NAME_INVALID'
  | 'CLUB_TAG_INVALID'
  | 'CLUB_DESCRIPTION_INVALID'
  | 'LEADER_MUST_TRANSFER'
  | 'WAR_NOT_ACTIVE'
  | 'CHALLENGE_NOT_FOUND'
  | 'CHALLENGE_REQUEST_NOT_FOUND'
  | 'CHALLENGE_REQUEST_HANDLED'
  | 'CHALLENGE_SELF'
  | 'CHALLENGE_TIME_INVALID'
  | 'CHALLENGE_CLOCK_INVALID'
  | 'CHALLENGE_TEXT_INVALID'
  | 'MATCH_NOT_FOUND'
  | 'NOT_WHITE'
  | 'MATCH_NOT_OPEN'
  | 'MATCH_CANCELLED'
  | 'QUEUE_CANCELLED'
  | 'INVALID_REQUEST'
  | 'INTERNAL_ERROR'
