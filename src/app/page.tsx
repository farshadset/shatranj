import { HomeShell } from '@/components/home/home-shell'
import { SwipeToClubs } from '@/components/home/swipe-to-clubs'

export default function HomePage() {
  return (
    <SwipeToClubs>
      <HomeShell />
    </SwipeToClubs>
  )
}
