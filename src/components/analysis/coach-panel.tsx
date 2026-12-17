'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { HelpCircle } from 'lucide-react'

import { useCoachEnabledPreference } from '@/lib/coach/enabled-preference'
import { COACHES, coachById, type CoachId } from '@/lib/coach/personas'
import {
  coachAudioKey,
  loadCoachAudioBank,
} from '@/lib/coach/audio-bank'
import {
  isSpeechSynthesisSupported,
  speak,
  stopSpeaking,
} from '@/lib/chess/speech-synthesis'

/**
 * Which device the reader is on, so the voice-install guide can be the right one.
 *
 * Only ever used to order and mark the guide's rows: the capability question (is a
 * Persian voice installed?) is answered by the voice list itself, not by this.
 * iPadOS reports itself as a Mac, which is why a Mac with a touch screen is an iPad.
 */
type VoicePlatform = 'windows' | 'mac' | 'ios' | 'android' | 'linux' | 'other'

function detectPlatform(): VoicePlatform {
  if (typeof navigator === 'undefined') return 'other'
  const agent = navigator.userAgent.toLowerCase()
  const platform = (
    (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData?.platform ??
    navigator.platform ??
    ''
  ).toLowerCase()
  if (agent.includes('android')) return 'android'
  if (
    /iphone|ipad|ipod/.test(agent) ||
    (platform.includes('mac') && navigator.maxTouchPoints > 1)
  ) {
    return 'ios'
  }
  if (platform.includes('win')) return 'windows'
  if (platform.includes('mac')) return 'mac'
  if (platform.includes('linux')) return 'linux'
  return 'other'
}

const VOICE_GUIDES: Array<{
  id: VoicePlatform
  label: string
  steps: string
  /** The same path with an English system language, where the menus are named in English. */
  stepsEn: string
}> = [
  {
    id: 'windows',
    label: 'ویندوز',
    steps:
      'تنظیمات ← زمان و زبان ← گفتار ← افزودن صداها (Manage voices) ← فارسی را نصب کن.',
    stepsEn: 'Settings → Time & language → Speech → Add voices → Persian',
  },
  {
    id: 'mac',
    label: 'مک',
    steps:
      'تنظیمات سیستم ← دسترس‌پذیری ← محتوای گفتاری ← صدای سیستم ← مدیریت صداها… ← فارسی (مثلاً Laleh) را دانلود کن.',
    stepsEn:
      'System Settings → Accessibility → Spoken Content → System Voice → Manage Voices… → Persian (Laleh)',
  },
  {
    id: 'ios',
    label: 'آیفون / آیپد',
    steps:
      'تنظیمات ← دسترس‌پذیری ← محتوای گفتاری ← صداها ← فارسی ← صدایی مثل Laleh را دانلود کن.',
    stepsEn: 'Settings → Accessibility → Spoken Content → Voices → Persian (Laleh)',
  },
  {
    id: 'android',
    label: 'اندروید',
    steps:
      'تنظیمات ← زبان و ورودی ← خروجی تبدیل متن به گفتار ← سرویس گفتار گوگل ← نصب داده‌های صدا ← فارسی.',
    stepsEn:
      'Settings → Languages & input → Text-to-speech output → Speech Services by Google → Install voice data → Persian',
  },
  {
    id: 'linux',
    label: 'لینوکس',
    steps:
      'بستهٔ speech-dispatcher و یک موتور گفتار فارسی (مثلاً espeak-ng) را نصب کن.',
    stepsEn: 'Install speech-dispatcher and a Persian speech engine such as espeak-ng',
  },
  {
    id: 'other',
    label: 'دستگاه دیگر',
    steps: 'از تنظیمات زبان و گفتار دستگاه، صدای فارسی (fa-IR) را نصب کن.',
    stepsEn: 'Install a Persian (fa-IR) voice from your device’s language & speech settings',
  },
]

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
  const { enabled: coachEnabled, setEnabled: setCoachEnabled } =
    useCoachEnabledPreference()

  /** Whether this browser has voices at all; decided after mount, never during SSR. */
  const [canSpeak, setCanSpeak] = useState(false)
  /** False once the voice list is loaded and none of it speaks Persian. */
  const [hasPersianVoice, setHasPersianVoice] = useState(true)
  /** The generated clips for this voice, once their manifest has loaded. */
  const [audioBank, setAudioBank] = useState<Map<string, string> | null>(null)
  /**
   * The platform the install guide is open for, or null while it is closed.
   *
   * Held as the platform rather than as a boolean so the guide is decided once, on
   * the click, and the rows do not reorder themselves under the reader who is
   * reading them.
   */
  const [voiceGuide, setVoiceGuide] = useState<VoicePlatform | null>(null)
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
  /** The generated clip that is playing, if the current line came from the bank. */
  const audioRef = useRef<HTMLAudioElement | null>(null)

  const stopSavedAudio = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    audioRef.current = null
    audio.onended = null
    audio.onerror = null
    audio.pause()
  }, [])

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
    if (!coachEnabled) return
    let cancelled = false
    void loadCoachAudioBank().then((bank) => {
      if (!cancelled) setAudioBank(bank)
    })
    return () => {
      cancelled = true
    }
  }, [coachEnabled])

  useEffect(() => {
    return () => {
      utteranceRef.current += 1
      stopSavedAudio()
      if (!ownsVoiceRef.current) return
      ownsVoiceRef.current = false
      stopSpeaking()
    }
  }, [stopSavedAudio])

  useEffect(() => {
    if (coachEnabled) return
    utteranceRef.current += 1
    stopSavedAudio()
    if (ownsVoiceRef.current) {
      ownsVoiceRef.current = false
      stopSpeaking()
    }
    setAutoSpeak(false)
    setVoiceGuide(null)
    lastSpokenRef.current = null
  }, [coachEnabled, stopSavedAudio])

  const speakLine = useCallback(
    (text: string) => {
      const token = ++utteranceRef.current
      stopSavedAudio()
      stopSpeaking()

      const speakWithBrowser = () => {
        const started = speak(text, 'fa-IR', 0.95, () => {
          if (utteranceRef.current !== token) return
          ownsVoiceRef.current = false
        })
        if (!started) return
        ownsVoiceRef.current = true
        lastSpokenRef.current = text
      }

      const clip = audioBank?.get(coachAudioKey(text))
      if (!clip) {
        speakWithBrowser()
        return
      }

      const audio = new Audio(clip)
      audio.preload = 'auto'
      let failed = false
      const fallBack = () => {
        if (failed) return
        failed = true
        audio.onended = null
        audio.onerror = null
        audio.pause()
        if (audioRef.current === audio) audioRef.current = null
        if (utteranceRef.current !== token) return
        ownsVoiceRef.current = false
        speakWithBrowser()
      }
      audioRef.current = audio
      audio.onended = () => {
        if (utteranceRef.current !== token) return
        ownsVoiceRef.current = false
        if (audioRef.current === audio) audioRef.current = null
      }
      audio.onerror = fallBack
      void audio.play().then(
        () => {
          if (utteranceRef.current !== token) {
            audio.pause()
            return
          }
          ownsVoiceRef.current = true
          lastSpokenRef.current = text
        },
        fallBack,
      )
    },
    [audioBank, stopSavedAudio],
  )

  const clipForLine = audioBank?.get(coachAudioKey(line)) ?? null
  const canReadAloud = canSpeak || (audioBank !== null && audioBank.size > 0)
  const needsVoiceHint =
    coachEnabled && canSpeak && !hasPersianVoice && clipForLine === null

  // The whole point of the switch: a line that arrives after it is on is read
  // without another click. The line is the key, so a re-render of the same
  // sentence stays quiet while a new one is spoken exactly once.
  useEffect(() => {
    if (!coachEnabled || !autoSpeak || !canReadAloud) return
    if (!line || lastSpokenRef.current === line) return
    speakLine(line)
  }, [coachEnabled, autoSpeak, canReadAloud, line, speakLine])

  const toggleSpeech = () => {
    if (!coachEnabled) return
    if (autoSpeak) {
      utteranceRef.current += 1
      stopSavedAudio()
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
            {coachEnabled && canReadAloud ? (
              <button
                type="button"
                data-testid="coach-speak"
                aria-label={autoSpeak ? 'توقف خواندن' : 'خواندن خودکار جمله‌های مربی'}
                aria-pressed={autoSpeak}
                title={autoSpeak ? 'توقف خواندن خودکار' : 'خواندن خودکار جمله‌های مربی'}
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
            <label
              className="flex shrink-0 cursor-pointer items-center gap-1 rounded-[4px] px-1 py-1 text-[11px] font-semibold text-[#b9b5ae] transition-colors hover:text-[#f0f0f0]"
              title="فعال یا خاموش کردن مربی"
            >
              <input
                type="checkbox"
                checked={coachEnabled}
                onChange={(event) => setCoachEnabled(event.target.checked)}
                data-testid="coach-enabled-checkbox"
                aria-label={coachEnabled ? 'خاموش کردن مربی' : 'فعال کردن مربی'}
                className="h-4 w-4 shrink-0 accent-[#81b64c]"
              />
              <span>مربی</span>
            </label>
          </div>
          {coachEnabled ? null : (
            <p className="mt-1 text-[11px] leading-5 text-[#7e766f]">
              مربی خاموش است؛ برای دریافت راهنمایی حرکت‌به‌حرکت تیک «مربی» را بزنید.
            </p>
          )}
        </div>
      </div>

      {coachEnabled && COACHES.length > 1 ? (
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

      {needsVoiceHint ? (
        <div className="flex items-start gap-1.5">
          <p
            data-testid="coach-voice-hint"
            className="min-w-0 flex-1 text-[11px] leading-5 text-[#c98a4b]"
          >
            صدای فارسی روی این دستگاه نصب نیست؛ متن با صدای دیگری خوانده می‌شود.
          </p>
          {/* The hint says what is missing; this says how to fix it. Kept beside the
              sentence rather than in the settings page, because the reader meets the
              problem here, mid-review, with the line they wanted read on screen. */}
          <button
            type="button"
            aria-expanded={voiceGuide !== null}
            aria-label="راهنمای نصب صدای فارسی"
            title="راهنمای نصب صدای فارسی"
            data-testid="coach-voice-help"
            onClick={() =>
              setVoiceGuide((open) => (open === null ? detectPlatform() : null))
            }
            className={[
              // Same reason as the speak button above: a finger needs more than an
              // icon's width, so the icon stays small inside a 28px target.
              'flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors',
              voiceGuide !== null
                ? 'bg-[#3a3734] text-[#e8c98a]'
                : 'text-[#c98a4b] hover:bg-[#3a3734] hover:text-[#e8c98a]',
            ].join(' ')}
          >
            <HelpCircle aria-hidden className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {needsVoiceHint && voiceGuide !== null ? (
        <div
          data-testid="coach-voice-guide"
          className="rounded-[4px] border border-[#3a3734] bg-[#1f1d1b] px-2.5 py-2 text-[11px] leading-5 text-[#b9b5ae]"
        >
          <p className="mb-1 font-semibold text-[#d8d4ce]">نصب صدای فارسی:</p>
          <ul className="space-y-1">
            {[
              voiceGuide,
              ...VOICE_GUIDES.map((entry) => entry.id).filter(
                (id) => id !== voiceGuide,
              ),
            ].map((id) => {
              const guide = VOICE_GUIDES.find((entry) => entry.id === id)
              if (!guide) return null
              const mine = id === voiceGuide
              return (
                <li key={id} className={mine ? 'text-[#f0f0f0]' : ''}>
                  <span className="font-semibold">
                    {guide.label}
                    {mine ? ' (دستگاه تو)' : ''}:{' '}
                  </span>
                  {guide.steps}
                  {/* The menus are named in the system's language, so a device
                      whose language is English needs the same path in English. */}
                  <span
                    dir="ltr"
                    className="mt-0.5 block text-[10px] leading-4 text-[#7e766f]"
                  >
                    {guide.stepsEn}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
