'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { COACHES, coachById, type CoachId } from '@/lib/coach/personas'
import {
  isSpeechSynthesisSupported,
  speak,
  stopSpeaking,
} from '@/lib/chess/speech-synthesis'

/**
 * The coach's speech bubble and the picker that changes who is speaking.
 *
 * The bubble is the primary thing and the picker is secondary, so the coach speaks
 * first and the row of choices sits under it, small. The portrait is an initial on
 * the coach's own colour, which is the same kind of portrait a room draws for a
 * player seat: this is a character, and it does not pretend to be a photograph.
 *
 * The tagline under the picker is not decoration. The three coaches differ in what
 * they do with the same fact, and a reader who only sees their names would pick by
 * name and conclude the feature does nothing.
 */
export function CoachPanel({
  coachId,
  onChange,
  line,
}: {
  coachId: CoachId
  onChange: (id: CoachId) => void
  /** What the coach says about the move being looked at. */
  line: string
}) {
  const coach = coachById(coachId)

  /** Whether this browser has voices at all; decided after mount, never during SSR. */
  const [canSpeak, setCanSpeak] = useState(false)
  /** False once the voice list is loaded and none of it speaks Persian. */
  const [hasPersianVoice, setHasPersianVoice] = useState(true)
  /**
   * Whether every new line is read out as it appears.
   *
   * The button used to read one sentence and stop, which meant a click per move for
   * a reader who wanted the coach aloud at all. One click now turns reading on: the
   * sentence on screen is spoken, and so is each sentence that replaces it, until
   * the button is pressed again.
   */
  const [autoSpeak, setAutoSpeak] = useState(false)
  /** The last text handed to the speaker, so a re-render does not say it twice. */
  const lastSpokenRef = useRef<string | null>(null)
  /**
   * Every utterance gets a number. Canceling one fires its onDone too in some
   * browsers, and without this the stale callback would clear the state of the
   * sentence that is actually playing.
   */
  const utteranceRef = useRef(0)
  /** True while this panel owns the voice, so unmounting never mutes the move announcer. */
  const ownsVoiceRef = useRef(false)

  useEffect(() => {
    if (!isSpeechSynthesisSupported()) return
    const synth = window.speechSynthesis
    // The list can be empty on the first call and fill in later, so an empty
    // answer means "not loaded yet", never "no Persian voice". Android in
    // particular loads its voices asynchronously.
    const check = () => {
      const voices = synth.getVoices()
      if (voices.length === 0) return
      setCanSpeak(true)
      setHasPersianVoice(
        voices.some((voice) =>
          voice.lang.replace('_', '-').toLowerCase().startsWith('fa'),
        ),
      )
    }
    check()
    synth.onvoiceschanged = check
    return () => {
      synth.onvoiceschanged = null
    }
  }, [])

  useEffect(() => {
    return () => {
      if (!ownsVoiceRef.current) return
      utteranceRef.current += 1
      ownsVoiceRef.current = false
      stopSpeaking()
    }
  }, [])

  const speakLine = useCallback((text: string) => {
    const token = ++utteranceRef.current
    const started = speak(text, 'fa-IR', 0.95, () => {
      if (utteranceRef.current !== token) return
      ownsVoiceRef.current = false
    })
    ownsVoiceRef.current = started
    if (started) lastSpokenRef.current = text
  }, [])

  // The whole point of the switch: a line that arrives after it is on is read
  // without another click. The line is the key, so a re-render of the same
  // sentence stays quiet while a new one is spoken exactly once.
  useEffect(() => {
    if (!autoSpeak || !canSpeak) return
    if (!line || lastSpokenRef.current === line) return
    speakLine(line)
  }, [autoSpeak, canSpeak, line, speakLine])

  const toggleSpeech = () => {
    if (autoSpeak) {
      utteranceRef.current += 1
      ownsVoiceRef.current = false
      stopSpeaking()
      setAutoSpeak(false)
      lastSpokenRef.current = null
      return
    }
    setAutoSpeak(true)
    if (line && lastSpokenRef.current !== line) speakLine(line)
  }

  return (
    <section
      data-testid="coach-panel"
      aria-label="مربی تحلیل"
      className="mx-1 flex flex-col gap-2.5 rounded-[6px] border border-[#3a3734] bg-[#262421] p-3"
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden
          className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] text-sm font-bold text-[#1e1e1e]"
          style={{ backgroundColor: coach.color }}
        >
          {coach.initial}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-1.5">
            <p className="min-w-0 flex-1 text-xs font-semibold text-[#b9b5ae]">
              {coach.name}
              <span className="font-normal text-[#7e766f]"> · {coach.title}</span>
            </p>
            {canSpeak ? (
              <button
                type="button"
                data-testid="coach-speak"
                aria-label={autoSpeak ? 'توقف خواندن' : 'خواندن خودکار جملهٔ کوچ'}
                aria-pressed={autoSpeak}
                title={autoSpeak ? 'توقف خواندن خودکار' : 'خواندن خودکار جمله‌های کوچ'}
                onClick={toggleSpeech}
                className={[
                  // A finger needs more than an icon's width; the icon stays small
                  // inside a 32px target.
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border transition-colors',
                  autoSpeak
                    ? 'border-[#81b64c] bg-[#33302c] text-[#81b64c]'
                    : 'border-[#3a3734] bg-[#1f1d1b] text-[#b9b5ae] hover:text-[#f0f0f0]',
                ].join(' ')}
              >
                <svg
                  aria-hidden
                  viewBox="0 0 16 16"
                  className="h-4 w-4"
                  fill="currentColor"
                >
                  <path d="M8 2.5 4.5 5.5H2v5h2.5L8 13.5v-11Z" />
                  {autoSpeak ? (
                    <path d="M10.5 5.5 13 8l-2.5 2.5-.9-.9L11.2 8l-1.6-1.6.9-.9Z" />
                  ) : (
                    <path d="M10.2 5.3a3.8 3.8 0 0 1 0 5.4l-.9-.9a2.6 2.6 0 0 0 0-3.6l.9-.9Zm2.1-2.1a6.8 6.8 0 0 1 0 9.6l-.9-.9a5.6 5.6 0 0 0 0-7.8l.9-.9Z" />
                  )}
                </svg>
              </button>
            ) : null}
          </div>
          <p
            data-testid="coach-line"
            className="mt-1 text-sm leading-6 text-[#f0f0f0]"
          >
            {line}
          </p>
        </div>
      </div>

      {COACHES.length > 1 ? (
        <>
          <div
            role="radiogroup"
          aria-label="انتخاب مربی"
          className="flex gap-1.5"
        >
          {COACHES.map((option) => {
            const selected = option.id === coachId
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                title={option.tagline}
                data-testid={`coach-option-${option.id}`}
                onClick={() => onChange(option.id)}
                className={[
                  'flex min-w-0 flex-1 items-center gap-1.5 rounded-[4px] border px-1.5 py-1 text-[11px] font-semibold transition-colors',
                  selected
                    ? 'border-[#81b64c] bg-[#33302c] text-[#f0f0f0]'
                    : 'border-[#3a3734] bg-[#1f1d1b] text-[#b9b5ae] hover:text-[#f0f0f0]',
                ].join(' ')}
              >
                <span
                  aria-hidden
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[2px] text-[9px] font-bold text-[#1e1e1e]"
                  style={{ backgroundColor: option.color }}
                >
                  {option.initial}
                </span>
                <span className="truncate">{option.name}</span>
              </button>
            )
          })}
        </div>

          <p className="text-[11px] leading-5 text-[#7e766f]">{coach.tagline}</p>
        </>
      ) : null}

      {canSpeak && !hasPersianVoice ? (
        <p
          data-testid="coach-voice-hint"
          className="text-[11px] leading-5 text-[#c98a4b]"
        >
          صدای فارسی روی این دستگاه نصب نیست؛ متن با نزدیک‌ترین صدای موجود خوانده
          می‌شود. برای تلفظ بهتر، صدای فارسی را از تنظیمات زبان دستگاه نصب کن.
        </p>
      ) : null}
    </section>
  )
}
