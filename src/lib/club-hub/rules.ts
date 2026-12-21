/**
 * The club hub's input rules.
 *
 * The limits and emblems are the same numbers the war clubs publish, imported from
 * the shared rules module so the two forms cannot drift; only the wording says کلاب.
 */

import { filterChatText, NAME_BLOCKED_MESSAGE } from '@/lib/moderation/chat-filter'
import {
  CLUB_DESCRIPTION_MAX,
  CLUB_EMBLEMS,
  CLUB_NAME_MAX,
  CLUB_NAME_MIN,
  CLUB_TAG_MAX,
  CLUB_TAG_PATTERN,
  clubNameCandidates,
  clubTagForEmblem,
  isClubEmblem,
  normalizeClubName,
  normalizeClubTag,
  type ClubEmblem,
} from '@/lib/clubs/rules'

export {
  CLUB_DESCRIPTION_MAX,
  CLUB_EMBLEMS,
  CLUB_NAME_MAX,
  CLUB_NAME_MIN,
  CLUB_TAG_MAX,
  CLUB_TAG_PATTERN,
  clubNameCandidates,
  clubTagForEmblem,
  isClubEmblem,
  normalizeClubName,
  normalizeClubTag,
  type ClubEmblem,
}

export type HubClubFields = {
  name: string
  tag: string
  description: string
  emblem: ClubEmblem
}

export type HubClubFieldError = {
  field: 'name' | 'tag' | 'description' | 'emblem'
  message: string
  /** Set when the refusal came from the content filter, so the caller can record it. */
  moderationCategory?: 'sexual' | 'abuse' | 'forbidden'
}

export function validateHubClubInput(input: {
  name: unknown
  tag: unknown
  description?: unknown
  emblem?: unknown
}):
  | { ok: true; value: HubClubFields }
  | { ok: false; error: HubClubFieldError } {
  const name = typeof input.name === 'string' ? normalizeClubName(input.name) : ''
  const tag = typeof input.tag === 'string' ? normalizeClubTag(input.tag) : ''
  const description =
    typeof input.description === 'string' ? input.description.trim() : ''
  const emblem = isClubEmblem(input.emblem) ? input.emblem : 'bolt'

  if (name.length < CLUB_NAME_MIN) {
    return {
      ok: false,
      error: { field: 'name', message: 'نام کلاب باید حداقل ۳ نویسه باشد.' },
    }
  }
  if (name.length > CLUB_NAME_MAX) {
    return {
      ok: false,
      error: { field: 'name', message: 'نام کلاب حداکثر ۷ نویسه است.' },
    }
  }
  const nameVerdict = filterChatText(name)
  if (!nameVerdict.allowed) {
    return {
      ok: false,
      error: {
        field: 'name',
        message: NAME_BLOCKED_MESSAGE,
        moderationCategory: nameVerdict.category,
      },
    }
  }
  if (!CLUB_TAG_PATTERN.test(tag)) {
    return {
      ok: false,
      error: {
        field: 'tag',
        message: 'تگ ۲ تا ۵ نویسهٔ انگلیسی یا رقم است؛ مثلاً BOLT.',
      },
    }
  }
  if (description.length > CLUB_DESCRIPTION_MAX) {
    return {
      ok: false,
      error: {
        field: 'description',
        message: 'توضیح کلاب حداکثر ۳۰ نویسه است.',
      },
    }
  }
  const descriptionVerdict = filterChatText(description)
  if (!descriptionVerdict.allowed) {
    return {
      ok: false,
      error: {
        field: 'description',
        message: NAME_BLOCKED_MESSAGE,
        moderationCategory: descriptionVerdict.category,
      },
    }
  }

  return { ok: true, value: { name, tag, description, emblem } }
}
