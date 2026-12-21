import type { ClubEmblem } from '@/lib/clubs/rules'

export type HubClubRole = 'leader' | 'officer' | 'member'

export interface HubClubSummary {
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

export interface HubClubMemberView {
  profileId: string
  username: string
  rating: number
  role: HubClubRole
  joinedAt: string
}

export interface HubClubDetail extends HubClubSummary {
  members: HubClubMemberView[]
  myRole: HubClubRole | null
  /** The viewer's one hub membership, whether it is this club or another. */
  viewerMembership: { clubId: string; role: HubClubRole } | null
  warEnabled: boolean
  canManage: boolean
}

export interface HubClubsOverview {
  viewer: { username: string; profileId: string } | null
  myClub: HubClubDetail | null
  clubs: HubClubSummary[]
}
