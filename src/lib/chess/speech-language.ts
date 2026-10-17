/**
 * The two languages voice control is in: what the microphone listens for, and what
 * the speaker says.
 *
 * One module and two values because they are the same kind of setting for the same
 * pair of features, and a player moving between them is a normal thing to do — you
 * can talk to the board in one language and have it read the opponent's moves back in
 * another, and there is no reason to make that a single switch. A Persian speaker who
 * prefers English algebraic notation, or a player who speaks to the board in English
 * and wants the moves read aloud in Persian, both want exactly that.
 *
 * They are separate keys rather than one, because a single value could not express the
 * case and because turning one off must not silently reconfigure the other.
 *
 * Persian is the default for both, because that is what the site is in.
 */

import { useCallback, useEffect, useState } from 'react'

export type SpeechLanguage = 'fa' | 'en'

const INPUT_STORAGE_KEY = 'realtime-chess-voice-input-language'
const OUTPUT_STORAGE_KEY = 'realtime-chess-voice-output-language'

/** Null until something reads them, so the values come from storage rather than a guess. */
let currentInput: SpeechLanguage | null = null
let currentOutput: SpeechLanguage | null = null
const inputListeners = new Set<(language: SpeechLanguage) => void>()
const outputListeners = new Set<(language: SpeechLanguage) => void>()

/** Anything other than an explicit `"en"` counts as Persian. */
function read(key: string): SpeechLanguage {
  try {
    return window.localStorage.getItem(key) === 'en' ? 'en' : 'fa'
  } catch {
    // Storage can be unavailable, e.g. in private browsing.
    return 'fa'
  }
}

function write(key: string, language: SpeechLanguage): void {
  try {
    window.localStorage.setItem(key, language)
  } catch {
    // Nothing to do: the choice still applies for this game even if it is forgotten.
  }
}

/**
 * The tag the browser is asked for.
 *
 * A region and not a bare language, because the voices a browser has are installed
 * against regions: asked for `fa` alone a browser may find nothing, and asked for
 * `fa-IR` it finds the Persian voice it was given.
 */
export function speechTag(language: SpeechLanguage, kind: 'input' | 'output'): string {
  if (language === 'en') return kind === 'input' ? 'en-US' : 'en-GB'
  return 'fa-IR'
}

export function useSpeechLanguages(): {
  input: SpeechLanguage
  setInput: (language: SpeechLanguage) => void
  output: SpeechLanguage
  setOutput: (language: SpeechLanguage) => void
} {
  const [input, setInputState] = useState<SpeechLanguage>('fa')
  const [output, setOutputState] = useState<SpeechLanguage>('fa')

  useEffect(() => {
    if (currentInput === null) currentInput = read(INPUT_STORAGE_KEY)
    if (currentOutput === null) currentOutput = read(OUTPUT_STORAGE_KEY)
    setInputState(currentInput)
    setOutputState(currentOutput)
    const onInput = (next: SpeechLanguage) => setInputState(next)
    const onOutput = (next: SpeechLanguage) => setOutputState(next)
    inputListeners.add(onInput)
    outputListeners.add(onOutput)
    return () => {
      inputListeners.delete(onInput)
      outputListeners.delete(onOutput)
    }
  }, [])

  const setInput = useCallback((language: SpeechLanguage) => {
    // Told to everyone before being stored, so the room follows the click even where
    // storage refuses to write.
    currentInput = language
    inputListeners.forEach((listener) => listener(language))
    write(INPUT_STORAGE_KEY, language)
  }, [])

  const setOutput = useCallback((language: SpeechLanguage) => {
    currentOutput = language
    outputListeners.forEach((listener) => listener(language))
    write(OUTPUT_STORAGE_KEY, language)
  }, [])

  return { input, setInput, output, setOutput }
}