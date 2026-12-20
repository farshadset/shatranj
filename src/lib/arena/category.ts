import type { ArenaCategory } from './types'

export function arenaCategoryForTimeControl(
  timeControlMs: number,
  incrementMs: number,
): ArenaCategory {
  const estimated = timeControlMs + 40 * incrementMs
  if (estimated < 180_000) return 'bullet'
  if (estimated < 600_000) return 'blitz'
  return 'rapid'
}

function formatDecimal(value: number): string {
  return String(Number(value.toFixed(4)))
}

export function formatArenaTimeControl(timeControlMs: number, incrementMs: number): string {
  const minutes = formatDecimal(timeControlMs / 60_000)
  const incrementSeconds = formatDecimal(incrementMs / 1000)
  return `${minutes}|${incrementSeconds}`
}
