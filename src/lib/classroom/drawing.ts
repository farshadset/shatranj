import type { Square } from 'chess.js'

import type {
  ClassroomArrow,
  ClassroomDrawColor,
  ClassroomDrawing,
  ClassroomHighlight,
} from './types'

export const MAX_DRAWING_ITEMS = 32
const MAX_DRAWING_TOTAL = 128
const MAX_OWNER_ID_LENGTH = 64

function validSquare(value: unknown): value is Square {
  return typeof value === 'string' && /^[a-h][1-8]$/.test(value)
}

function validColor(value: unknown): value is ClassroomDrawColor {
  return value === 'amber' || value === 'green' || value === 'blue'
}

function normalizeOwnerId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_OWNER_ID_LENGTH
    ? value
    : null
}

/** The participant who drew a mark; null (or absent) is the coach's own layer. */
export function drawingOwnerId(item: { ownerId?: string | null }): string | null {
  return typeof item.ownerId === 'string' && item.ownerId ? item.ownerId : null
}

/**
 * Validate an incoming drawing from a client. Owner tags are deliberately dropped:
 * only the server decides who owns a stroke, from the token that sent it.
 */
export function sanitizeDrawing(value: unknown): ClassroomDrawing {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { arrows: [], highlights: [] }
  }
  const raw = value as { arrows?: unknown; highlights?: unknown }
  const arrows: ClassroomArrow[] = []
  if (Array.isArray(raw.arrows)) {
    for (const item of raw.arrows) {
      if (!item || typeof item !== 'object') continue
      const arrow = item as Partial<ClassroomArrow>
      if (!validSquare(arrow.from) || !validSquare(arrow.to) || arrow.from === arrow.to) continue
      if (!validColor(arrow.color)) continue
      arrows.push({ from: arrow.from, to: arrow.to, color: arrow.color })
    }
  }
  const highlights: ClassroomHighlight[] = []
  if (Array.isArray(raw.highlights)) {
    for (const item of raw.highlights) {
      if (!item || typeof item !== 'object') continue
      const highlight = item as Partial<ClassroomHighlight>
      if (!validSquare(highlight.square) || !validColor(highlight.color)) continue
      highlights.push({ square: highlight.square, color: highlight.color })
    }
  }
  return {
    arrows: arrows.slice(-MAX_DRAWING_ITEMS),
    highlights: highlights.slice(-MAX_DRAWING_ITEMS),
  }
}

/** Validate a drawing read back from the stored room state, keeping its owner tags. */
export function sanitizeStoredDrawing(value: unknown): ClassroomDrawing {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { arrows: [], highlights: [] }
  }
  const raw = value as { arrows?: unknown; highlights?: unknown }
  const arrows: ClassroomArrow[] = []
  if (Array.isArray(raw.arrows)) {
    for (const item of raw.arrows) {
      if (!item || typeof item !== 'object') continue
      const arrow = item as Partial<ClassroomArrow>
      if (!validSquare(arrow.from) || !validSquare(arrow.to) || arrow.from === arrow.to) continue
      if (!validColor(arrow.color)) continue
      arrows.push({
        from: arrow.from,
        to: arrow.to,
        color: arrow.color,
        ownerId: normalizeOwnerId(arrow.ownerId),
      })
    }
  }
  const highlights: ClassroomHighlight[] = []
  if (Array.isArray(raw.highlights)) {
    for (const item of raw.highlights) {
      if (!item || typeof item !== 'object') continue
      const highlight = item as Partial<ClassroomHighlight>
      if (!validSquare(highlight.square) || !validColor(highlight.color)) continue
      highlights.push({
        square: highlight.square,
        color: highlight.color,
        ownerId: normalizeOwnerId(highlight.ownerId),
      })
    }
  }
  return {
    arrows: arrows.slice(-MAX_DRAWING_TOTAL),
    highlights: highlights.slice(-MAX_DRAWING_TOTAL),
  }
}

export function tagDrawing(drawing: ClassroomDrawing, ownerId: string | null): ClassroomDrawing {
  return {
    arrows: drawing.arrows.map((arrow) => ({ ...arrow, ownerId })),
    highlights: drawing.highlights.map((highlight) => ({ ...highlight, ownerId })),
  }
}

/** One owner's marks, stripped of the owner tag so it toggles like a plain drawing. */
export function layerOf(drawing: ClassroomDrawing, ownerId: string | null): ClassroomDrawing {
  return {
    arrows: drawing.arrows
      .filter((arrow) => drawingOwnerId(arrow) === ownerId)
      .map((arrow) => ({ from: arrow.from, to: arrow.to, color: arrow.color })),
    highlights: drawing.highlights
      .filter((highlight) => drawingOwnerId(highlight) === ownerId)
      .map((highlight) => ({ square: highlight.square, color: highlight.color })),
  }
}

export function withoutLayer(drawing: ClassroomDrawing, ownerId: string | null): ClassroomDrawing {
  return {
    arrows: drawing.arrows.filter((arrow) => drawingOwnerId(arrow) !== ownerId),
    highlights: drawing.highlights.filter((highlight) => drawingOwnerId(highlight) !== ownerId),
  }
}

export function replaceLayer(
  current: ClassroomDrawing,
  ownerId: string | null,
  replacement: ClassroomDrawing,
): ClassroomDrawing {
  const tagged = tagDrawing(replacement, ownerId)
  const rest = withoutLayer(current, ownerId)
  return {
    arrows: [...rest.arrows, ...tagged.arrows].slice(-MAX_DRAWING_TOTAL),
    highlights: [...rest.highlights, ...tagged.highlights].slice(-MAX_DRAWING_TOTAL),
  }
}

export function clearStudentLayers(current: ClassroomDrawing): ClassroomDrawing {
  return {
    arrows: current.arrows.filter((arrow) => drawingOwnerId(arrow) === null),
    highlights: current.highlights.filter((highlight) => drawingOwnerId(highlight) === null),
  }
}

export function hasDrawing(drawing: ClassroomDrawing): boolean {
  return drawing.arrows.length > 0 || drawing.highlights.length > 0
}

export function drawingsEqual(left: ClassroomDrawing, right: ClassroomDrawing): boolean {
  if (left.arrows.length !== right.arrows.length) return false
  if (left.highlights.length !== right.highlights.length) return false
  for (let index = 0; index < left.arrows.length; index += 1) {
    const a = left.arrows[index]
    const b = right.arrows[index]
    if (a.from !== b.from || a.to !== b.to || a.color !== b.color) return false
  }
  for (let index = 0; index < left.highlights.length; index += 1) {
    const a = left.highlights[index]
    const b = right.highlights[index]
    if (a.square !== b.square || a.color !== b.color) return false
  }
  return true
}
