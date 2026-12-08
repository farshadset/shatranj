/**
 * The coaches a review can be read with.
 *
 * Three of them, and they differ in what they do with the same fact rather than in
 * how loudly they say it. The engine has already decided the facts of a move before
 * any of this runs — its class, its cost and the move it preferred — so a coach is
 * only a voice: the professor explains the principle behind the verdict, the
 * competitor says what it cost and what to do about it, and the companion keeps the
 * reader in the game. A fourth voice that was the first three with different
 * adjectives would be a costume, not a coach.
 *
 * The colour and the initial are the whole portrait. A room's avatars are generated
 * the same way, from an id the seat carries, and a coach is not a person with a
 * photograph: an initial on its own colour is honest about being a character, where a
 * stock face would be a claim that somebody said this.
 */

export type CoachId = 'ostad' | 'arash' | 'mehrava'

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
    id: 'ostad',
    name: 'استاد پارسا',
    title: 'معلم اصول',
    tagline: 'آرام و تحلیلی؛ همیشه «چرا» را می‌گوید.',
    traits: ['توضیح چرایی', 'نام بردن اصل', 'پیشنهاد جایگزین'],
    color: '#7f9bb3',
    initial: 'پ',
  },
  {
    id: 'arash',
    name: 'آرش',
    title: 'مربی رقابتی',
    tagline: 'رکه و تند؛ نتیجه رو می‌خواد و تعارف نداره.',
    traits: ['لحن صریح', 'تمرکز روی نتیجه', 'بدون تعارف'],
    color: '#c96f4a',
    initial: 'ت',
  },
  {
    id: 'mehrava',
    name: 'مهرآوا',
    title: 'همراه مهربان',
    tagline: 'ساده و تشویق‌گر؛ قدم بعدی رو نشون می‌ده.',
    traits: ['زبان ساده', 'تشویق', 'تمرکز روی قدم بعدی'],
    color: '#7fa86a',
    initial: 'م',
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
