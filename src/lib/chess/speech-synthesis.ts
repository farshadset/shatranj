/**
 * Speech synthesis, typed and wrapped.
 *
 * The other half of what the microphone is, and the half with far better support:
 * every browser that can show this site can speak it. That is why reading the
 * opponent's moves is a setting on its own and not part of voice control — somebody
 * who is washing dishes has no use for a microphone, and somebody who is driving has
 * no use for either.
 *
 * Declared rather than installed for the same reason `speech-recognition.ts` is: the
 * browser has it, and the types are a handful of lines that would otherwise be a
 * dependency.
 */

/**
 * The voices to settle for when the requested language is not installed.
 *
 * Persian text is Arabic script, so an Urdu or Arabic voice pronounces the letters
 * with an accent instead of handing it to an English voice that reads it as
 * gibberish. Urdu first: it keeps پ چ ژ گ, which Arabic lacks.
 */
const SCRIPT_FALLBACKS = ['ur', 'ar']

function findVoice(lang: string): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices()
  const match = (prefix: string) =>
    voices.find((voice) =>
      voice.lang.replace('_', '-').toLowerCase().startsWith(prefix),
    )
  return match(lang.split('-')[0]?.toLowerCase() ?? '') ??
    SCRIPT_FALLBACKS.map(match).find((voice) => voice !== undefined)
}

export interface SpeechSynthesisUtteranceLike {
  text: string
  lang: string
  rate: number
  pitch: number
  volume: number
  onend: (() => void) | null
  onerror: (() => void) | null
}

/** Null on a browser that cannot speak, which is a supported answer, not a failure. */
export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  )
}

/**
 * Counts utterances so a deferred one can tell it has been superseded.
 *
 * iOS Safari needs the speak() call a tick after cancel(), and a user who taps stop
 * in that tick must not hear the sentence anyway.
 */
let speechGeneration = 0

/**
 * Cancels whatever is being said.
 *
 * Needed before every utterance. Speech synthesis queues: two moves in quick
 * succession without this would be read one after the other, and by the time the
 * second was finished it described a position that no longer existed. Canceling first
 * means the newest move is the one being read, which is the one that matters.
 */
export function stopSpeaking(): void {
  if (!isSpeechSynthesisSupported()) return
  speechGeneration += 1
  try {
    window.speechSynthesis.cancel()
  } catch {
    // A browser that refuses to cancel will still speak; nothing to do about it.
  }
}

/**
 * Says one sentence, if this browser can.
 *
 * Returns whether it was asked to, so a caller can tell "the browser has no voices"
 * from "it spoke" — the first is worth telling somebody, the second is not.
 */
export function speak(
  text: string,
  lang: string,
  rate = 1,
  onDone?: () => void,
): boolean {
  if (!isSpeechSynthesisSupported()) return false
  const synth = window.speechSynthesis
  const utterance = new window.SpeechSynthesisUtterance(text)
  utterance.lang = lang
  // A little under ordinary pace. A chess move is four or five words, and read at
  // full speed it is over before the eye has left the move list.
  utterance.rate = rate
  utterance.pitch = 1
  utterance.volume = 1

  // Android ships several voices and will otherwise pick by lang alone; matching the
  // language prefix explicitly is what makes 'fa-IR' find a Persian voice there.
  const voice = findVoice(lang)
  if (voice) utterance.voice = voice

  // Fired on both endings: a browser that fails to load a voice must still let the
  // caller clear its "speaking" state, or the button stays stuck on stop.
  if (onDone) {
    utterance.onend = onDone
    utterance.onerror = onDone
  }

  const generation = ++speechGeneration
  try {
    if (synth.speaking || synth.pending) {
      synth.cancel()
      // iOS Safari silently drops an utterance queued in the same tick as a cancel;
      // one tick later it speaks. The generation check drops it if stop was tapped
      // meanwhile.
      window.setTimeout(() => {
        if (generation !== speechGeneration) return
        try {
          synth.speak(utterance)
        } catch {
          onDone?.()
        }
      }, 0)
    } else {
      synth.speak(utterance)
    }
    return true
  } catch {
    return false
  }
}