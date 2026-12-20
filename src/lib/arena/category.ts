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
