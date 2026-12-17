/**
 * The coaches a review can be read with.
 *
 * One for now, بابک, and the voice is what he is: the engine has already decided the
 * facts of a move before any of this runs — its class, its cost and the move it
 * preferred — so a coach only puts them into words a player can use. He is kept as a
 * list rather than a single object because the picker and the preference iterate over
 * it, and another voice would be another entry, not a rewrite of the panel.
 *
 * The colour and the initial are the whole portrait. A room's avatars are generated
 * the same way, from an id the seat carries, and a coach is not a person with a
 * photograph: an initial on its own colour is honest about being a character, where a
 * stock face would be a claim that somebody said this.
 */

export type CoachId = 'babak'

export interface CoachPersona {
  id: CoachId
  /** The name the bubble and the picker both print. */
  name: string
  /** What kind of coach this is, in two or three words. */
  title: string
  /** One line describing the voice, shown under the picker. */
  tagline: string
  /** The things this voice reliably does, as short labels. */
  traits: string[]
  /** The portrait's ground colour, and the bubble's accent. */
  color: string
  /** The letter drawn in the portrait. */
  initial: string
}

export const COACHES: CoachPersona[] = [
  {
    id: 'babak',
    name: 'بابک',
    title: 'مربی بازی',
    tagline: 'دقیق و سازنده؛ اشتباه را نشان می‌دهد و راه جبرانش را می‌گوید.',
    traits: ['تحلیل روشن', 'پیشنهاد جایگزین', 'تمرکز روی یادگیری'],
    color: '#c96f4a',
    initial: 'ب',
  },
]

/** The coach with this id, or the first one when the id is not one of ours. */
export function coachById(id: string | null | undefined): CoachPersona {
  return COACHES.find((coach) => coach.id === id) ?? COACHES[0]
}

/** Whether a stored value names a coach. */
export function isCoachId(value: string | null | undefined): value is CoachId {
  return COACHES.some((coach) => coach.id === value)
}
