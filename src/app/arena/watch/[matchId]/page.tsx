import { ArenaWatchRedirect } from '@/components/arena/arena-watch-redirect'

export default function ArenaWatchPage({ params }: { params: { matchId: string } }) {
  return <ArenaWatchRedirect matchId={params.matchId} />
}
