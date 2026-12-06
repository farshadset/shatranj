import type { ClassroomControl, ClassroomRole } from './types'

export interface ClassroomSeatParticipant {
  id?: string
  role: ClassroomRole
  control: ClassroomControl
}

export interface ClassroomMatchSeats {
  status: 'active' | 'finished'
  whiteId: string
  blackId: string
}

/**
 * Whether a participant may move for a colour.
 *
 * A match overrides the classroom seats: while it runs only the two named people
 * move, each for their own colour, even if one of them is the coach. After it ends
 * the board is frozen at the result, so moves cannot change a game that has already
 * been decided; the coach resets, loads, or starts another match to open it again.
 * Outside a match a student moves for the colour they were given. The host normally
 * moves both colours, because a classroom board is also a demonstration board; once
 * a student owns one colour, though, the coach takes the other seat instead of
 * playing both sides. When both seats are given away the host is a spectator, and
 * clearing both assignments (or giving someone `full`) hands the board back to the
 * coach.
 */
export function canMoveForColour(
  participant: ClassroomSeatParticipant,
  participants: ClassroomSeatParticipant[],
  colour: 'white' | 'black',
  match: ClassroomMatchSeats | null = null,
): boolean {
  if (match) {
    if (match.status !== 'active' || !participant.id) return false
    if (match.whiteId === participant.id) return colour === 'white'
    if (match.blackId === participant.id) return colour === 'black'
    return false
  }
  if (participant.control === colour) return true
  if (participant.role !== 'host') return participant.control === 'full'

  const whiteTaken = participants.some(
    (entry) => entry.role === 'student' && entry.control === 'white',
  )
  const blackTaken = participants.some(
    (entry) => entry.role === 'student' && entry.control === 'black',
  )
  if (!whiteTaken && !blackTaken) return true
  return colour === 'white' ? !whiteTaken : !blackTaken
}
