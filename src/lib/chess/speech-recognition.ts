/**
 * The Web Speech API, typed.
 *
 * Declared here rather than installed as a dependency because it is two interfaces
 * the browser already has and `@types/dom-speech-recognition` is a package that has
 * not been kept in step with the spec for years. Nothing here implements anything —
 * a declaration only compiles away.
 *
 * Written to the shape the browsers actually implement, which is not quite the spec:
 * `continuous` and `interimResults` are in the spec and in every browser, but
 * `onresult` in practice fires once per recognised phrase with every phrase heard so
 * far in `results`, rather than only the newest one. The consumer reads the last
 * result and not the whole list for that reason.
 */

export interface SpeechRecognitionAlternativeLike {
  readonly transcript: string
  readonly confidence: number
}

export interface SpeechRecognitionResultLike {
  readonly length: number
  readonly isFinal: boolean
  [index: number]: SpeechRecognitionAlternativeLike
}

export interface SpeechRecognitionResultListLike {
  readonly length: number
  [index: number]: SpeechRecognitionResultLike
}

export interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number
  readonly results: SpeechRecognitionResultListLike
}

export interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string
  readonly message: string
}

export interface SpeechRecognitionLike extends EventTarget {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  start(): void
  stop(): void
  abort(): void
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  onstart: (() => void) | null
}

export interface SpeechRecognitionConstructorLike {
  new (): SpeechRecognitionLike
}

/**
 * The constructor, if this browser has one.
 *
 * Read off `window` rather than imported, because it is not in every browser: Safari
 * has had it behind a flag for years and Firefox has never shipped it. The prefixed
 * name is checked as well as the standard one because Chrome still only answers to
 * the prefix in some builds.
 *
 * Null is a supported answer rather than a failure. Everything that uses this has to
 * cope with a browser that cannot listen, which is why the setting's note in the
 * panel says so instead of offering a checkbox that does nothing.
 */
export function getSpeechRecognition(): SpeechRecognitionConstructorLike | null {
  if (typeof window === 'undefined') return null
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructorLike
    webkitSpeechRecognition?: SpeechRecognitionConstructorLike
  }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognition() !== null
}