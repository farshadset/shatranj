import { PPQ, type PianoRollNote } from './start-rhythm'

/**
 * Reads a Standard MIDI File into the piano roll's notes.
 *
 * The roll is pitched by one sample, so every note keeps its pitch and
 * velocity but loses its own timbre; note lengths come from the file and are
 * only used for drawing. Ticks are converted to milliseconds through the
 * file's tempo map and then to the roll's tick grid at its first tempo, which
 * is what the page displays: a file that changes tempo mid-way still plays at
 * its own speed, but its bars drift from the ruler after the change.
 */

export type MidiImport = {
  notes: PianoRollNote[]
  bpm: number
}

type RawNote = {
  startTick: number
  endTick: number
  midi: number
  velocity: number
}

function readAscii(data: Uint8Array, offset: number, length: number): string {
  let text = ''
  for (let i = 0; i < length; i += 1) text += String.fromCharCode(data[offset + i] ?? 0)
  return text
}

function readUint16(data: Uint8Array, offset: number): number {
  return ((data[offset] ?? 0) << 8) | (data[offset + 1] ?? 0)
}

function readUint32(data: Uint8Array, offset: number): number {
  return (
    (((data[offset] ?? 0) << 24) |
      ((data[offset + 1] ?? 0) << 16) |
      ((data[offset + 2] ?? 0) << 8) |
      (data[offset + 3] ?? 0)) >>>
    0
  )
}

function readVarLength(data: Uint8Array, offset: number): { value: number; next: number } {
  let value = 0
  let pos = offset
  for (let i = 0; i < 4; i += 1) {
    const byte = data[pos] ?? 0
    pos += 1
    value = (value << 7) | (byte & 0x7f)
    if ((byte & 0x80) === 0) break
  }
  return { value, next: pos }
}

export function parseMidi(bytes: Uint8Array): MidiImport | null {
  if (bytes.length < 14 || readAscii(bytes, 0, 4) !== 'MThd') return null
  const headerLength = readUint32(bytes, 4)
  const trackCount = readUint16(bytes, 10)
  const division = readUint16(bytes, 12)
  // SMPTE-timed files have no musical ticks to place notes on.
  if (division === 0 || (division & 0x8000) !== 0) return null

  const tempoEvents: { tick: number; usPerQuarter: number }[] = []
  const rawNotes: RawNote[] = []
  let offset = 8 + headerLength

  for (let track = 0; track < trackCount; track += 1) {
    if (offset + 8 > bytes.length || readAscii(bytes, offset, 4) !== 'MTrk') break
    const length = readUint32(bytes, offset + 4)
    let pos = offset + 8
    const end = Math.min(pos + length, bytes.length)
    let tick = 0
    let running = 0
    const open = new Map<string, { tick: number; velocity: number }[]>()

    while (pos < end) {
      const delta = readVarLength(bytes, pos)
      pos = delta.next
      tick += delta.value

      let status = bytes[pos] ?? 0
      if (status < 0x80) {
        status = running
      } else {
        pos += 1
        if (status < 0xf0) running = status
      }
      if (status === 0) break

      if (status === 0xff) {
        const type = bytes[pos] ?? 0
        pos += 1
        const size = readVarLength(bytes, pos)
        pos = size.next
        if (type === 0x51 && size.value === 3) {
          const usPerQuarter =
            ((bytes[pos] ?? 0) << 16) | ((bytes[pos + 1] ?? 0) << 8) | (bytes[pos + 2] ?? 0)
          if (usPerQuarter > 0) tempoEvents.push({ tick, usPerQuarter })
        }
        pos += size.value
        continue
      }

      if (status === 0xf0 || status === 0xf7) {
        const size = readVarLength(bytes, pos)
        pos = size.next + size.value
        continue
      }

      const kind = status & 0xf0
      const dataCount = kind === 0xc0 || kind === 0xd0 ? 1 : 2
      const first = bytes[pos] ?? 0
      const second = dataCount === 2 ? (bytes[pos + 1] ?? 0) : 0
      pos += dataCount

      const key = `${status & 0x0f}:${first}`
      if (kind === 0x90 && second > 0) {
        const list = open.get(key) ?? []
        list.push({ tick, velocity: second })
        open.set(key, list)
      } else if (kind === 0x80 || (kind === 0x90 && second === 0)) {
        const held = open.get(key)?.shift()
        if (held) {
          rawNotes.push({ startTick: held.tick, endTick: tick, midi: first, velocity: held.velocity })
        }
      }
    }

    offset += 8 + length
  }

  if (rawNotes.length === 0) return null

  tempoEvents.sort((a, b) => a.tick - b.tick)
  if (tempoEvents.length === 0 || tempoEvents[0].tick > 0) {
    tempoEvents.unshift({ tick: 0, usPerQuarter: 500000 })
  }

  const msAt = (tick: number): number => {
    let ms = 0
    let lastTick = 0
    let us = tempoEvents[0].usPerQuarter
    for (const event of tempoEvents) {
      if (event.tick > tick) break
      ms += ((event.tick - lastTick) * us) / division / 1000
      lastTick = event.tick
      us = event.usPerQuarter
    }
    return ms + ((tick - lastTick) * us) / division / 1000
  }

  const bpm = Math.round(60000000 / tempoEvents[0].usPerQuarter)
  const beatMs = 60000 / bpm

  const notes = rawNotes
    .map((note, index) => {
      const startMs = msAt(note.startTick)
      const endMs = msAt(note.endTick)
      return {
        id: `midi-${index}`,
        midi: note.midi,
        tick: (startMs / beatMs) * PPQ,
        length: Math.max(1, ((endMs - startMs) / beatMs) * PPQ),
        velocity: Math.min(1, 0.25 + (note.velocity / 127) * 0.7),
      }
    })
    .sort((a, b) => a.tick - b.tick)

  return { notes, bpm }
}
