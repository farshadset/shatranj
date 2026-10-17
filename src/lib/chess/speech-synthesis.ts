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
 * Cancels whatever is being said.
 *
 * Needed before every utterance. Speech synthesis queues: two moves in quick
 * succession without this would be read one after the other, and by the time the
 * second was finished it described a position that no longer existed. Canceling first
 * means the newest move is the one being read, which is the one that matters.
 */
export function stopSpeaking(): void {
  if (!isSpeechSynthesisSupported()) return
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
export function speak(text: string, lang: string, rate = 1): boolean {
  if (!isSpeechSynthesisSupported()) return false
  const utterance = new window.SpeechSynthesisUtterance(text)
  utterance.lang = lang
  // A little under ordinary pace. A chess move is four or five words, and read at
  // full speed it is over before the eye has left the move list.
  utterance.rate = rate
  utterance.pitch = 1
  utterance.volume = 1
  stopSpeaking()
  try {
    window.speechSynthesis.speak(utterance)
    return true
  } catch {
    return false
  }
}