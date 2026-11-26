export type PaginationItem = number | 'gap'

export function paginationItems(current: number, total: number): PaginationItem[] {
  if (total <= 0) return []
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1)

  const clamped = Math.min(Math.max(current, 1), total)
  const items: PaginationItem[] = [1]

  if (clamped > 3) items.push('gap')

  const start = Math.max(2, Math.min(clamped - 1, total - 3))
  const end = Math.min(total - 1, Math.max(clamped + 1, 4))
  for (let value = start; value <= end; value += 1) items.push(value)

  if (clamped < total - 2) items.push('gap')
  items.push(total)

  return items
}
