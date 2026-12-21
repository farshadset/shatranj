import { ArenaWatchRedirect } from '@/components/arena/arena-watch-redirect'

export default async function ArenaWatchPage(props: { params: Promise<{ matchId: string }> }) {
  const params = await props.params;
  return <ArenaWatchRedirect matchId={params.matchId} />
}
