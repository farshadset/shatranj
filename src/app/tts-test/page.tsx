'use client'

import { useEffect, useRef, useState } from 'react'

const POOL = [
  'سلام! حال شما چطور است؟ امروز هوای تهران آفتابی و دل‌انگیز است.',
  'بارانِ ریزی روی آسفالتِ خیسِ خیابان می‌بارد و بوی خاکِ تازه به مشام می‌رسد.',
  'گلِ قرمز زیبایی روی میز است، اما کفش‌هایم پر از گِل و لای شد.',
  'آیا واقعاً فکر کردی که تولد تو را فراموش می‌کنم؟',
  'سلام، چطوری؟ دیگه باید برم، نمی‌تونم بیشتر بمونم.',
  'توسعهٔ مدل‌های کوچک هوش مصنوعی باعث می‌شود فناوری تبدیل متن به گفتار بدون نیاز به سرور و اینترنت روی دستگاه‌های معمولی اجرا شود.',
  'هر شب پیش از خواب، ده دقیقه کتاب می‌خوانم و فردا صبح زودتر از همیشه بیدار می‌شوم.',
  'قطار ساعت هفت و بیست دقیقه از ایستگاه راه‌آفتاب حرکت می‌کند و به مشهد می‌رسد.',
  'اگر وقت داشتی، یک فنجان چای تازه دم کن و بیا کنار پنجره بنشینیم.',
  'شطرنج بازی کردن به تقویت حافظه، تمرکز و تفکر استراتژیک کمک زیادی می‌کند.',
  'پدرم همیشه می‌گفت: صبر تلخ است، ولی میوه‌اش شیرین است.',
  'شمارهٔ تماس دفتر پشتیبانی صفر و بیست و یک است؛ لطفاً پس از شنیدن پیام ضبط‌شده منتظر بمانید.',
  'در پاییز برگ‌های زرد و نارنجی در خیابان‌های شهر می‌رقصند و باد سردی می‌وزد.',
  'این کتابخانه بیش از سه هزار جلد کتاب در موضوعات مختلف تاریخی و علمی دارد.',
  'امروز صبح زنگ مدرسه دیرتر به صدا درآمد، برای همین بچه‌ها با عجله از خانه بیرون دویدند.',
  'لطفاً در را ببندید؛ صدای باد شدید از پنجرهٔ باز می‌آید.',
  'به نام خداوند جان و خرد، کزین برتر اندیشه برنگذرد.',
  'سلام دوستان عزیز، به جمع ما خوش آمدید! امیدوارم این جلسه برایتان مفید باشد.',
  'می‌تونیم یک جملهٔ ترکیبی مثل "Hello, how are you today?" رو هم تست کنیم.',
  'ساعت سه و نیم بعدازظهر، کوچه بوی قورمه‌سبزی تازه می‌داد و همه منتظر ناهار بودند.',
]

type VoiceKey = 'parisa' | 'voa_man' | 'mana' | 'en_f2'

const VOICES: Array<{ id: VoiceKey; label: string }> = [
  { id: 'parisa', label: 'پریسا (زن)' },
  { id: 'mana', label: 'مانا (زن)' },
  { id: 'voa_man', label: 'مرد (VOA)' },
  { id: 'en_f2', label: 'انگلیسی (زن)' },
]

interface SpeakStats {
  audioSec: number
  totalSec: number
  ttfbSec: number
  g2pSec: number
  ttsSec: number
  sentences: number
  voice: string
}

interface WorkerMessage {
  type: string
  text?: string
  progress?: number | null
  id?: number
  message?: string
  audio?: Float32Array
  sampleRate?: number
  stats?: SpeakStats
  phones?: string
}

interface SentenceResult {
  url: string
  stats: SpeakStats
  phones: string
}

function pickRandomSentences(count: number): string[] {
  const copy = [...POOL]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy.slice(0, count)
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length
  const buf = new ArrayBuffer(44 + numSamples * 2)
  const v = new DataView(buf)
  const str = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i))
  }
  str(0, 'RIFF')
  v.setUint32(4, 36 + numSamples * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, numSamples * 2, true)
  let off = 44
  for (let i = 0; i < numSamples; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]))
    v.setInt16(off, x < 0 ? x * 0x8000 : x * 0x7fff, true)
    off += 2
  }
  return new Blob([buf], { type: 'audio/wav' })
}

export default function TtsTestPage() {
  const [sentences, setSentences] = useState<string[]>([])
  const [ready, setReady] = useState(false)
  const [progress, setProgress] = useState(0)
  const [status, setStatus] = useState('در حال بارگذاری مدل‌ها…')
  const [voice, setVoice] = useState<VoiceKey>('parisa')
  const [speed, setSpeed] = useState(1)
  const [busy, setBusy] = useState(false)
  const [playingKey, setPlayingKey] = useState<string | null>(null)
  const [results, setResults] = useState<Record<string, SentenceResult>>({})
  const [customText, setCustomText] = useState('')

  const workerRef = useRef<Worker | null>(null)
  const playerRef = useRef<HTMLAudioElement | null>(null)
  const resultsRef = useRef<Record<string, SentenceResult>>({})
  const activeIdRef = useRef(0)
  const pendingKeyRef = useRef<string | null>(null)

  useEffect(() => {
    setSentences(pickRandomSentences(5))
    const worker = new Worker('/tts-test/worker.js')
    workerRef.current = worker
    worker.onmessage = (ev: MessageEvent<WorkerMessage>) => {
      const m = ev.data
      if (m.type === 'status') {
        setStatus(m.text ?? '')
        if (typeof m.progress === 'number') setProgress(m.progress)
      } else if (m.type === 'ready') {
        setReady(true)
        setProgress(1)
        setStatus('همهٔ صداها آماده است.')
      } else if (m.type === 'error') {
        setBusy(false)
        setStatus(`خطا: ${m.message ?? 'نامشخص'}`)
      } else if (m.type === 'done' && m.audio && m.sampleRate && m.stats) {
        if (m.id !== activeIdRef.current) return
        const url = URL.createObjectURL(encodeWav(m.audio, m.sampleRate))
        const key = pendingKeyRef.current
        if (key) {
          const previous = resultsRef.current[key]
          if (previous) URL.revokeObjectURL(previous.url)
          resultsRef.current = {
            ...resultsRef.current,
            [key]: { url, stats: m.stats, phones: m.phones ?? '' },
          }
          setResults(resultsRef.current)
        }
        setBusy(false)
        setPlayingKey(key)
        setStatus('صدا ساخته شد.')
        const player = playerRef.current
        if (player) {
          player.pause()
          player.src = url
          player.play().catch(() => {})
        }
      }
    }
    worker.onerror = (e) => {
      setBusy(false)
      setStatus(`خطای Worker: ${e.message}`)
    }
    worker.postMessage({ type: 'load' })

    return () => {
      worker.terminate()
      workerRef.current = null
      Object.values(resultsRef.current).forEach((r) => URL.revokeObjectURL(r.url))
      resultsRef.current = {}
    }
  }, [])

  function stopCurrent() {
    activeIdRef.current += 1
    pendingKeyRef.current = null
    workerRef.current?.postMessage({ type: 'cancel', id: activeIdRef.current })
    playerRef.current?.pause()
    setBusy(false)
    setPlayingKey(null)
  }

  function speak(key: string, text: string) {
    const trimmed = text.trim()
    if (!trimmed) {
      setStatus('متنی برای خواندن نیست.')
      return
    }
    if (!ready) {
      setStatus('مدل‌ها هنوز آماده نیستند.')
      return
    }
    const id = activeIdRef.current + 1
    activeIdRef.current = id
    pendingKeyRef.current = key
    playerRef.current?.pause()
    setBusy(true)
    setPlayingKey(key)
    setStatus('در حال ساخت صدا…')
    workerRef.current?.postMessage({
      type: 'speak',
      id,
      text: trimmed,
      voice,
      speed,
      pitchShift: 0,
      pitchRange: 1.05,
    })
  }

  function shuffle() {
    stopCurrent()
    Object.values(resultsRef.current).forEach((r) => URL.revokeObjectURL(r.url))
    resultsRef.current = {}
    setResults({})
    setSentences(pickRandomSentences(5))
  }

  const nowPlaying = playingKey ? results[playingKey] : null

  return (
    <main
      dir="rtl"
      className="min-h-screen bg-[#201e1c] px-4 py-8 text-[#f0eee9]"
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        <header>
          <h1 className="text-xl font-bold">تست تبدیل متن به گفتار — tiny-ava v2</h1>
          <p className="mt-2 text-sm leading-7 text-white/60">
            مدل و G2P به‌صورت محلی از <code dir="ltr">/models/tiny-ava</code> بارگذاری
            می‌شوند و هیچ درخواستی به اینترنت زده نمی‌شود. چهار صدا، ۲۴ کیلوهرتز.
          </p>
        </header>

        <section className="rounded-xl border border-white/10 bg-white/[0.04] p-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <span>صدا:</span>
              <select
                value={voice}
                onChange={(e) => setVoice(e.target.value as VoiceKey)}
                className="rounded-lg border border-white/15 bg-[#2b2825] px-3 py-1.5 text-sm"
              >
                {VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <span>سرعت:</span>
              <input
                type="range"
                min={0.6}
                max={1.6}
                step={0.05}
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="w-28 accent-[#c15f33]"
              />
              <span dir="ltr" className="w-10 font-mono text-xs">
                {speed.toFixed(2)}×
              </span>
            </label>
            <button
              type="button"
              onClick={shuffle}
              className="rounded-lg border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10"
            >
              پنج جملهٔ تصادفی جدید
            </button>
            <button
              type="button"
              onClick={stopCurrent}
              disabled={!busy && !playingKey}
              className="rounded-lg border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10 disabled:opacity-40"
            >
              توقف
            </button>
          </div>

          <div className="mt-4">
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-[#c15f33] transition-[width]"
                style={{ width: `${Math.round(progress * 100)}%` }}
              />
            </div>
            <p className="mt-2 flex items-center justify-between gap-3 text-xs text-white/55">
              <span dir="auto">{status}</span>
              <span dir="ltr" className="font-mono">
                {ready ? 'ready' : `${Math.round(progress * 100)}%`}
              </span>
            </p>
          </div>

          <audio
            ref={playerRef}
            controls
            className={nowPlaying ? 'mt-4 w-full' : 'hidden'}
          />
        </section>

        <section className="flex flex-col gap-3">
          {sentences.map((text, index) => {
            const key = `row-${index}-${text}`
            const result = results[key]
            const isPlaying = playingKey === key
            return (
              <article
                key={key}
                className={`rounded-xl border p-4 ${
                  isPlaying
                    ? 'border-[#c15f33]/60 bg-[#c15f33]/10'
                    : 'border-white/10 bg-white/[0.04]'
                }`}
              >
                <div className="flex items-start gap-3">
                  <span className="mt-1 font-mono text-xs text-white/40">
                    {(index + 1).toLocaleString('fa-IR')}
                  </span>
                  <p className="flex-1 leading-8">{text}</p>
                  <button
                    type="button"
                    onClick={() => speak(key, text)}
                    disabled={!ready || busy}
                    className="shrink-0 rounded-lg bg-[#b4532a] px-3 py-1.5 text-sm font-medium hover:bg-[#c15f33] disabled:opacity-40"
                  >
                    {isPlaying && busy ? 'در حال ساخت…' : 'پخش'}
                  </button>
                </div>
                {result && (
                  <div className="mt-3 border-t border-white/10 pt-3 text-xs text-white/60">
                    <p className="flex flex-wrap gap-x-4 gap-y-1">
                      <span>
                        صدا: <b dir="ltr">{result.stats.audioSec.toFixed(2)}s</b>
                      </span>
                      <span>
                        کل: <b dir="ltr">{result.stats.totalSec.toFixed(2)}s</b>
                      </span>
                      <span>
                        G2P: <b dir="ltr">{result.stats.g2pSec.toFixed(2)}s</b>
                      </span>
                      <span>
                        TTS: <b dir="ltr">{result.stats.ttsSec.toFixed(2)}s</b>
                      </span>
                      <span>
                        TTFB: <b dir="ltr">{result.stats.ttfbSec.toFixed(2)}s</b>
                      </span>
                    </p>
                    <details className="mt-2">
                      <summary className="cursor-pointer select-none">
                        آواهای خروجی
                      </summary>
                      <p
                        dir="ltr"
                        className="mt-2 break-words font-mono leading-6 text-white/45"
                      >
                        {result.phones}
                      </p>
                    </details>
                  </div>
                )}
              </article>
            )
          })}
        </section>

        <section className="rounded-xl border border-white/10 bg-white/[0.04] p-4">
          <h2 className="text-sm font-semibold">متن دلخواه</h2>
          <textarea
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            rows={3}
            placeholder="یک جملهٔ فارسی بنویس و پخش کن…"
            className="mt-3 w-full resize-y rounded-lg border border-white/15 bg-[#2b2825] p-3 text-sm leading-7 outline-none focus:border-[#c15f33]"
          />
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={() => speak('custom', customText)}
              disabled={!ready || busy || !customText.trim()}
              className="rounded-lg bg-[#b4532a] px-4 py-1.5 text-sm font-medium hover:bg-[#c15f33] disabled:opacity-40"
            >
              پخش متن
            </button>
          </div>
          {results.custom && (
            <p className="mt-3 border-t border-white/10 pt-3 text-xs text-white/60">
              صدا: <b dir="ltr">{results.custom.stats.audioSec.toFixed(2)}s</b> · کل:{' '}
              <b dir="ltr">{results.custom.stats.totalSec.toFixed(2)}s</b> · G2P:{' '}
              <b dir="ltr">{results.custom.stats.g2pSec.toFixed(2)}s</b> · TTS:{' '}
              <b dir="ltr">{results.custom.stats.ttsSec.toFixed(2)}s</b>
            </p>
          )}
        </section>

        <footer className="text-xs leading-6 text-white/35">
          مدل صدا: tiny-ava v2 (CC BY 4.0) · G2P فارسی: tiny-ava g2p (MIT) · اجرا با
          onnxruntime-web محلی در <code dir="ltr">/ort</code>
        </footer>
      </div>
    </main>
  )
}
