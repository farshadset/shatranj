import { UserProfilePage } from '@/components/profile/user-profile-page'

/**
 * `/profile/<username>` — the account a visitor landed on by opening a name.
 * Next.js hands the segment URL-decoded; the page passes it through and the
 * store decides whether an account with that name exists.
 */
export default function ProfileRoute({
  params,
}: {
  params: { username: string }
}) {
  return <UserProfilePage target={params.username ?? ''} />
}
