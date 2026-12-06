import { hydrateProfileStore } from '@/lib/profile/persistence'
import { getUserStore } from '@/lib/profile/user-store'
import type { ClubDetail } from '@/lib/clubs/types'

/**
 * The club's online members, or null when the reader is not one of them.
 *
 * The profile store holds the server's live presence: it is what paints the
 * friend dots, and `presenceFor` inside it is where each account's visibility
 * stance is enforced. A failed hydration leaves the count unknown rather than
 * wrong, and the caller omits it instead of showing a zero.
 */
export async function getOnlineMemberCount(
  club: ClubDetail,
  viewerUsername: string | null,
): Promise<number | null> {
  if (club.myRole === null || !viewerUsername) {
    return null
  }
  const hydrationError = await hydrateProfileStore()
  if (hydrationError) {
    console.warn(
      '[clubs] online member count unavailable: the profile store could not be read.',
    )
    return null
  }
  return getUserStore().countOnlineMembers(
    club.members.map((member) => member.username),
    viewerUsername,
  )
}
