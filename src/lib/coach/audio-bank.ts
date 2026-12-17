/**
 * The clips `scripts/generate-coach-audio.mts` already made, keyed by their
 * sentence. The manifest is static and optional: an unbuilt or missing bank
 * simply leaves the coach on the browser's own voice.
 */

export const COACH_AUDIO_BASE = '/coach-audio'
export const COACH_AUDIO_MANIFEST = `${COACH_AUDIO_BASE}/manifest-mac-dariush.json`

export interface CoachAudioManifestEntry {
  file: string
  text: string
}

export function coachAudioKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

export function parseCoachAudioManifest(
  raw: unknown,
  base = COACH_AUDIO_BASE,
): Map<string, string> {
  const clips = new Map<string, string>()
  if (!Array.isArray(raw)) return clips
  for (const entry of raw as CoachAudioManifestEntry[]) {
    if (!entry || typeof entry.file !== 'string' || typeof entry.text !== 'string') {
      continue
    }
    if (!/^[A-Za-z0-9._-]+\.(?:m4a|opus)$/.test(entry.file)) continue
    const key = coachAudioKey(entry.text)
    if (!key || clips.has(key)) continue
    clips.set(key, `${base}/${encodeURIComponent(entry.file)}`)
  }
  return clips
}

let bankPromise: Promise<Map<string, string>> | null = null

export function loadCoachAudioBank(
  manifestUrl = COACH_AUDIO_MANIFEST,
): Promise<Map<string, string>> {
  if (typeof window === 'undefined') return Promise.resolve(new Map())
  if (!bankPromise) {
    bankPromise = fetch(manifestUrl)
      .then((response) => (response.ok ? response.json() : []))
      .then((raw) => parseCoachAudioManifest(raw))
      .catch(() => new Map())
  }
  return bankPromise
}
