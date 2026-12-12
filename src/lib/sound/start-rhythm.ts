import { isSoundEnabled } from './sound-preference'

/**
 * The gallop of the William Tell finale laid out as a piano roll: two
 * 16th-note pickups and an accented 8th, repeated every two beats.
 *
 * The designer left one sample (move-close.mp3), so pitch is faked with the
 * playback rate: the pickups sit on B5 and the accent starts there too,
 * resolving down to G5 and E5 at the end of the phrase. Rate also changes the
 * clip's length, so the accented note keeps a gap after it instead of ringing
 * into the next motif.
 */

export const PPQ = 4
export const BEATS_PER_BAR = 4
export const BARS = 4
export const BEAT_MS = 620
export const TOTAL_TICKS = BARS * BEATS_PER_BAR * PPQ

export type PianoRollNote = {
  id: string
  midi: number
  tick: number
  length: number
  velocity: number
}

const PICKUP_MIDI = 83
const ANCHOR_MIDI = 76
const MOTIF_BEATS = 2

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

export function noteName(midi: number): string {
  return `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`
}

/** Playback rate that bends the clip's own pitch onto the given midi note. */
export function rateForMidi(midi: number): number {
  return 2 ** ((midi - ANCHOR_MIDI) / 12)
}

function buildNotes(): PianoRollNote[] {
  const notes: PianoRollNote[] = []
  const motifs = (BARS * BEATS_PER_BAR) / MOTIF_BEATS
  for (let m = 0; m < motifs; m += 1) {
    const base = m * MOTIF_BEATS * PPQ
    const accent = m === motifs - 1 ? 76 : m === motifs - 2 ? 79 : PICKUP_MIDI
    notes.push(
      { id: `m${m}-a`, midi: PICKUP_MIDI, tick: base, length: 2, velocity: 0.45 },
      { id: `m${m}-b`, midi: PICKUP_MIDI, tick: base + 2, length: 2, velocity: 0.5 },
      { id: `m${m}-c`, midi: accent, tick: base + 4, length: 4, velocity: 0.95 },
    )
  }
  return notes
}

export const RHYTHM_NOTES: PianoRollNote[] = buildNotes()

const DEFAULT_SOURCE = '/sounds/music/move-close.mp3'
const POOL_SIZE = 8

let source = DEFAULT_SOURCE
let pool: HTMLAudioElement[] | null = null
let timers: number[] = []

function voicePool(): HTMLAudioElement[] {
  if (!pool) {
    pool = Array.from({ length: POOL_SIZE }, () => {
      const audio = new Audio(source)
      audio.preload = 'auto'
      // The rate is the pitch control here. The browser default keeps the
      // pitch fixed and only changes the speed, which would flatten the roll.
      audio.preservesPitch = false
      return audio
    })
  }
  return pool
}

/** Swaps the instrument sample; null restores the designer's clip. */
export function setSampleSource(url: string | null): void {
  source = url ?? DEFAULT_SOURCE
  pool?.forEach((voice) => voice.pause())
  pool = null
}

function strike(voice: HTMLAudioElement, midi: number, velocity: number): void {
  voice.volume = Math.min(1, velocity)
  voice.playbackRate = rateForMidi(midi)
  try {
    voice.currentTime = 0
  } catch {
    // Not buffered yet; playing from the start is still right.
  }
  void voice.play().catch(() => {})
}

export function stopRhythm(): void {
  timers.forEach((timer) => window.clearTimeout(timer))
  timers = []
  pool?.forEach((voice) => voice.pause())
}

/**
 * Schedules every note of the roll, in tick order. beatMs is the tempo the
 * page is drawn at, so the sound and the playhead share one clock.
 */
export function playNotes(notes: PianoRollNote[], beatMs: number): void {
  if (typeof window === 'undefined' || !isSoundEnabled()) return
  stopRhythm()
  const voices = voicePool()
  let cursor = 0
  for (const note of notes) {
    const atMs = (note.tick / PPQ) * beatMs
    const voice = voices[cursor % voices.length]
    cursor += 1
    timers.push(
      window.setTimeout(() => strike(voice, note.midi, note.velocity), atMs),
    )
  }
}

export function previewNote(note: PianoRollNote): void {
  if (typeof window === 'undefined' || !isSoundEnabled()) return
  strike(voicePool()[0], note.midi, note.velocity)
}
