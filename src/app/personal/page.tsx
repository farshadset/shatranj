import { PersonalChessRoom } from '@/components/chess/personal-chess-room'

function readNumber(value: string | string[] | undefined): number | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  if (raw === undefined || raw.trim() === '') return undefined
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : undefined
}

export default async function PersonalPage(
  props: {
    searchParams?: Promise<{ [key: string]: string | string[] | undefined }>
  }
) {
  const searchParams = await props.searchParams;
  const minutes = readNumber(searchParams?.minutes)
  const increment = readNumber(searchParams?.increment)

  return (
    <PersonalChessRoom
      timeControlMinutes={minutes !== undefined && minutes > 0 ? minutes : undefined}
      incrementSeconds={increment !== undefined && increment >= 0 ? increment : undefined}
    />
  )
}
