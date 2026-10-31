import { UserProfilePage } from '@/components/profile/user-profile-page'

/**
 * `/profile/<username>` — the account a visitor landed on by opening a name.
 * Next.js hands the segment URL-decoded, and the store's usernames are letters,
 * digits and underscores only, so the value goes through as received.
 */
export default function ProfileRoute({
  params,
}: {
  params: { username: string }
}) {
  return <UserProfilePage target={params.username ?? ''} />
}
