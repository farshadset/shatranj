/**
 * Speaks the coach's lines into small audio files, on this machine.
 *
 * The site has no LLM and no TTS: the coach's sentences are assembled from the
 * review's facts by `coachLine`, and the only thing missing is their sound. This
 * script runs a local Persian Piper voice, or the Mac's own `say` voice, over a
 * sample of those sentences and writes one compressed clip per sentence plus a
 * manifest, so the coach panel can play the matching clips without any model ever
 * running on a server or in a visitor's browser.
 *
 *   npx tsx scripts/generate-coach-audio.mts --seeds 8
 *   npx tsx scripts/generate-coach-audio.mts --engine mac --seeds 8
 *
 * Piper needs `python3` (a venv is made in the cache) and `ffmpeg`; the Mac engine
 * needs only `say` and `ffmpeg`, and uses a voice already installed on the machine.
 * Piper and its voice are installed into `$XDG_CACHE_HOME/chillichess-coach-tts`,
 * never into the repository: the voice alone is 60MB of third-party weights. The clips land in
 * `public/coach-audio/`, which is git-ignored, together with
 * `manifest-<voice>.json` mapping each clip back to the sentence it says and
 * `index.html`, a preview page: a box that speaks typed text with the browser's
 * own voice, and under it every generated clip, grouped by what the coach was
 * saying. The page is regenerated from all the manifests on every run, so two
 * voices can be compared side by side.
 *
 * The sentences are sampled by calling the real `coachLine` with representative
 * moves and varying seeds, not by re-listing its templates: a template bank is
 * only correct while it agrees with the code, and the picker's seed is the only
 * way to reach every variant. A sentence that is not in the bank is not lost at
 * playback - the page falls back to the browser's own voice.
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { coachIntro, coachLine } from '../src/lib/coach/commentary'
import { COACHES } from '../src/lib/coach/personas'
import type { AnalysisMove } from '../src/lib/chess/analysis/types'

interface Options {
  seeds: number
  /** `mac` uses the voice installed in macOS through `say`; `piper` downloads its own. */
  engine: 'piper' | 'mac'
  voice: string
  out: string
  /** m4a (AAC) by default: Opus is smaller, but Safari cannot play it from a file. */
  format: 'm4a' | 'opus'
  /** Piper's prosody knobs, left to the voice's own tuned values when null. */
  noiseScale: number | null
  noiseW: number | null
  lengthScale: number | null
  /** An ffmpeg cleanup pass (hiss cut, denoise, loudness) over the raw WAV. */
  clean: boolean
  /** Vocalize the text handed to the voice, leaving the visible sentence plain. */
  diacritize: boolean
  /** The manifest's name on the page; defaults to the voice plus the variant. */
  label: string | null
}

function parseOptions(argv: string[]): Options {
  const options: Options = {
    seeds: 8,
    engine: 'piper',
    voice: 'fa_IR-amir-medium',
    out: 'public/coach-audio',
    format: 'm4a',
    noiseScale: null,
    noiseW: null,
    lengthScale: null,
    clean: false,
    diacritize: false,
    label: null,
  }
  let voiceSet = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const value = argv[index + 1]
    if (arg === '--engine' && (value === 'mac' || value === 'say' || value === 'piper')) {
      options.engine = value === 'piper' ? 'piper' : 'mac'
      index += 1
    } else if (arg === '--seeds' && value) {
      options.seeds = Math.max(1, Number.parseInt(value, 10) || 1)
      index += 1
    } else if (arg === '--voice' && value) {
      options.voice = value
      voiceSet = true
      index += 1
    } else if (arg === '--out' && value) {
      options.out = value
      index += 1
    } else if (arg === '--format' && (value === 'm4a' || value === 'opus')) {
      options.format = value
      index += 1
    } else if (arg === '--noise-scale' && value) {
      options.noiseScale = Number.parseFloat(value)
      index += 1
    } else if (arg === '--noise-w' && value) {
      options.noiseW = Number.parseFloat(value)
      index += 1
    } else if (arg === '--length-scale' && value) {
      options.lengthScale = Number.parseFloat(value)
      index += 1
    } else if (arg === '--clean') {
      options.clean = true
    } else if (arg === '--diacritize') {
      options.diacritize = true
    } else if (arg === '--label' && value) {
      options.label = value
      index += 1
    }
  }
  // `say` defaults to a Persian voice only when one is installed; Dariush is the
  // system's Persian voice on this machine. An explicit --voice always wins.
  if (options.engine === 'mac' && !voiceSet) options.voice = 'Dariush (Enhanced)'
  return options
}

const options = parseOptions(process.argv.slice(2))
const repoRoot = resolve(import.meta.dirname, '..')
const cacheRoot =
  process.env.XDG_CACHE_HOME !== undefined
    ? join(process.env.XDG_CACHE_HOME, 'chillichess-coach-tts')
    : join(homedir(), '.cache', 'chillichess-coach-tts')
const venvPython = join(cacheRoot, 'venv', 'bin', 'python')
const voicePath = join(cacheRoot, 'voices', `${options.voice}.onnx`)
const outDir = resolve(repoRoot, options.out)

function run(command: string, args: string[], input?: string): string {
  return execFileSync(command, args, {
    input,
    encoding: 'utf8',
    stdio: input === undefined ? ['ignore', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'],
  })
}

/* The venv and the voice are one-time downloads, so they are checked rather than
   installed every run: a second run costs nothing but the synthesis itself. */
function ensurePiper(): void {
  if (!existsSync(venvPython)) {
    console.log(`ساخت محیط پایپِر در ${cacheRoot}…`)
    mkdirSync(join(cacheRoot, 'venv'), { recursive: true })
    run('python3', ['-m', 'venv', join(cacheRoot, 'venv')])
    run(venvPython, ['-m', 'pip', 'install', '--quiet', '--upgrade', 'pip'])
    run(venvPython, ['-m', 'pip', 'install', '--quiet', 'piper-tts'])
  }
  if (!existsSync(voicePath)) {
    /* fa_IR-amir-medium → fa / fa_IR / amir / medium, the path the voices
       repository lays its files out in. Split on the hyphen only after the
       locale: the locale itself contains an underscore, not a hyphen. */
    const [locale, name, quality] = options.voice.split('-')
    const lang = locale?.split('_')[0]
    const base = `https://huggingface.co/rhasspy/piper-voices/resolve/main/${lang}/${locale}/${name}/${quality}`
    mkdirSync(join(cacheRoot, 'voices'), { recursive: true })
    console.log(`دانلود صدای ${options.voice}…`)
    for (const suffix of ['.onnx', '.onnx.json']) {
      const target = `${voicePath}${suffix === '.onnx' ? '' : '.json'}`
      run('curl', [
        '-sL',
        '--fail',
        '--max-time',
        '300',
        '-o',
        target,
        `${base}/${options.voice}${suffix}`,
      ])
      /* A failed download used to surface as a JSON error from inside piper;
         checked here, it names the voice and the URL instead. */
      if (readFileSync(target).byteLength < 1024) {
        rmSync(target, { force: true })
        throw new Error(`صدای ${options.voice} دانلود نشد: ${base}/${options.voice}${suffix}`)
      }
    }
  }
}

/** One representative move, with the facts that make the coach say different things. */
type Scenario = Pick<
  AnalysisMove,
  | 'san'
  | 'to'
  | 'color'
  | 'isBestMove'
  | 'bestMoveSan'
  | 'bestMoveFrom'
  | 'bestMoveTo'
  | 'evalBeforeCp'
  | 'evalAfterCp'
  | 'cpLoss'
  | 'expectedPointsLost'
  | 'thinkMs'
>

const SCENARIOS: Record<string, Scenario[]> = {
  book: [
    {
      san: 'e4',
      to: 'e4',
      color: 'white',
      isBestMove: true,
      bestMoveSan: 'e4',
      bestMoveFrom: null,
      bestMoveTo: null,
      evalBeforeCp: 20,
      evalAfterCp: 25,
      cpLoss: 0,
      expectedPointsLost: 0,
      thinkMs: 400,
    },
  ],
  sharp: [
    {
      san: 'Qxh5+',
      to: 'h5',
      color: 'white',
      isBestMove: true,
      bestMoveSan: 'Qxh5+',
      bestMoveFrom: null,
      bestMoveTo: null,
      evalBeforeCp: 80,
      evalAfterCp: 340,
      cpLoss: 0,
      expectedPointsLost: 0,
      thinkMs: 2500,
    },
    {
      san: 'O-O',
      to: 'g1',
      color: 'white',
      isBestMove: true,
      bestMoveSan: 'O-O',
      bestMoveFrom: null,
      bestMoveTo: null,
      evalBeforeCp: 40,
      evalAfterCp: 60,
      cpLoss: 0,
      expectedPointsLost: 0,
      thinkMs: 1800,
    },
  ],
  solid: [
    {
      san: 'Nf3',
      to: 'f3',
      color: 'white',
      isBestMove: false,
      bestMoveSan: 'd4',
      bestMoveFrom: 'd2',
      bestMoveTo: 'd4',
      evalBeforeCp: 30,
      evalAfterCp: 10,
      cpLoss: 20,
      expectedPointsLost: 0.03,
      thinkMs: 3500,
    },
  ],
  slip: [
    {
      san: 'Bxf7+',
      to: 'f7',
      color: 'white',
      isBestMove: false,
      bestMoveSan: 'fxe5',
      bestMoveFrom: 'f4',
      bestMoveTo: 'e5',
      evalBeforeCp: 120,
      evalAfterCp: -40,
      cpLoss: 160,
      expectedPointsLost: 0.08,
      thinkMs: 1200,
    },
  ],
  mistake: [
    {
      san: 'h3',
      to: 'h3',
      color: 'white',
      isBestMove: false,
      bestMoveSan: 'Nxe5',
      bestMoveFrom: 'f3',
      bestMoveTo: 'e5',
      evalBeforeCp: 220,
      evalAfterCp: -180,
      cpLoss: 400,
      expectedPointsLost: 0.15,
      thinkMs: 1500,
    },
  ],
  blunder: [
    {
      san: 'Qxg6+',
      to: 'g6',
      color: 'white',
      isBestMove: false,
      bestMoveSan: 'Rad1',
      bestMoveFrom: 'a1',
      bestMoveTo: 'd1',
      evalBeforeCp: 300,
      evalAfterCp: -400,
      cpLoss: 700,
      expectedPointsLost: 0.32,
      thinkMs: 1100,
    },
    {
      san: 'e8=Q+',
      to: 'e8',
      color: 'white',
      isBestMove: false,
      bestMoveSan: 'Qh7#',
      bestMoveFrom: 'h4',
      bestMoveTo: 'h7',
      evalBeforeCp: -100,
      evalAfterCp: -800,
      cpLoss: 700,
      expectedPointsLost: 0.4,
      thinkMs: 8000,
    },
  ],
}

const GROUP_LABELS: Record<string, string> = {
  intro: 'معرفی مربی',
  book: 'کتاب افتتاحیه',
  sharp: 'بهترین حرکت',
  solid: 'خوب',
  slip: 'نادقیق',
  mistake: 'اشتباه',
  blunder: 'فاحش',
}

function moveFor(scenario: Scenario, ply: number): AnalysisMove {
  return {
    ply,
    san: scenario.san,
    from: 'e2',
    to: scenario.to,
    piece: 'p',
    color: scenario.color,
    class: 'best',
    expectedPointsLost: scenario.expectedPointsLost,
    cpLoss: scenario.cpLoss,
    isBestMove: scenario.isBestMove,
    bestMoveSan: scenario.bestMoveSan,
    bestMoveFrom: scenario.bestMoveFrom,
    bestMoveTo: scenario.bestMoveTo,
    note: null,
    evalBeforeCp: scenario.evalBeforeCp,
    evalAfterCp: scenario.evalAfterCp,
    thinkMs: scenario.thinkMs,
  }
}

/* The class the coach reads the group from: the groups are its six ways of
   speaking, and each is reached through one class of the review's own scale. */
const CLASS_FOR_GROUP: Record<string, string> = {
  book: 'book',
  sharp: 'best',
  solid: 'good',
  slip: 'inaccuracy',
  mistake: 'mistake',
  blunder: 'blunder',
}

interface Sentence {
  text: string
  group: string
}

/* The same scenario under many seeds: the picker is seeded by the game key and the
   ply, so varying them is what reaches the other variants of a pool. */
function collectSentences(seeds: number): Map<string, Sentence> {
  const sentences = new Map<string, Sentence>()
  for (const coach of COACHES) {
    const intro = coachIntro(coach.id)
    if (!sentences.has(intro)) sentences.set(intro, { text: intro, group: 'intro' })
    for (const [group, scenarios] of Object.entries(SCENARIOS)) {
      for (const scenario of scenarios) {
        for (let seed = 0; seed < seeds; seed += 1) {
          const ply = 2 * seed + 1
          const move = moveFor(scenario, ply)
          move.class = CLASS_FOR_GROUP[group] ?? 'good'
          const text = coachLine(coach.id, {
            move,
            mover: 'farshad',
            gameKey: `bank-${seed}`,
            readerColor: 'white',
          })
          if (!sentences.has(text)) sentences.set(text, { text, group })
        }
      }
    }
  }
  return sentences
}

/* The voice and the variant are part of the name because two of them saying the
   same sentence are two files: keyed by the text alone, the second would find the
   first one's clip and keep it, and the comparison page would compare a voice with
   itself. An untouched default keeps the plain voice name, so earlier clips stay
   valid. */
function variantKey(): string {
  // The voice name is part of the clip identity. `say` voice names contain spaces
  // and parentheses, so they are flattened for a filename and a manifest name.
  const voiceKey = options.voice
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const parts = [voiceKey]
  if (options.noiseScale !== null) parts.push(`n${options.noiseScale}`)
  if (options.noiseW !== null) parts.push(`w${options.noiseW}`)
  if (options.lengthScale !== null) parts.push(`len${options.lengthScale}`)
  if (options.clean) parts.push('clean')
  if (options.diacritize) parts.push('diac')
  return parts.join('-')
}

/* The vocalized lexicon, hand-checked against the voice's own reading: only the
   entries that made it better are kept. Applied to the text the voice sees, never
   to the sentence stored in the manifest, so the page's text stays as the site
   writes it. */
const lexiconPath = join(import.meta.dirname, 'coach-tts-lexicon.json')
const lexicon: Record<string, string> = options.diacritize
  ? (JSON.parse(readFileSync(lexiconPath, 'utf8')) as Record<string, string>)
  : {}

function diacritizeText(text: string): string {
  if (!options.diacritize) return text
  return text.replace(/[آ-یءئؤ]+/gu, (word) => lexicon[word] ?? word)
}

function clipName(text: string): string {
  return createHash('sha1')
    .update(`${variantKey()}|${text}`)
    .digest('hex')
    .slice(0, 16)
}

interface ManifestEntry {
  file: string
  text: string
  /** What the voice was actually given, when it differs from the visible sentence. */
  spoken?: string
  group: string
  bytes: number
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function samplesMarkup(
  manifests: Array<{ voice: string; entries: ManifestEntry[] }>,
): string {
  if (manifests.length === 0) return ''
  const order = Object.keys(GROUP_LABELS)
  return manifests
    .map(({ voice, entries }) => {
      const byGroup = new Map<string, ManifestEntry[]>()
      for (const entry of entries) {
        const list = byGroup.get(entry.group) ?? []
        list.push(entry)
        byGroup.set(entry.group, list)
      }
      const groups = [...byGroup.entries()]
        .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
        .map(
          ([group, list]) => `<details class="group">
<summary>${escapeHtml(GROUP_LABELS[group] ?? group)} <span class="count">${list.length}</span></summary>
<ul class="samples">
${list
  .map(
    (entry) => `  <li>
    <div class="text">
      <p>${escapeHtml(entry.text)}</p>
      ${entry.spoken && entry.spoken !== entry.text ? `<p class="spoken" dir="rtl">برای صدا: ${escapeHtml(entry.spoken)}</p>` : ''}
    </div>
    <audio controls preload="none" src="${escapeHtml(entry.file)}"></audio>
  </li>`,
  )
  .join('\n')}
</ul>
</details>`,
        )
        .join('\n')
      const total = entries.reduce((sum, entry) => sum + entry.bytes, 0)
      return `<details class="card">
<summary><span class="title">صدای <code>${escapeHtml(voice)}</code></span> <span class="meta">${entries.length} نمونه · ${(total / 1024).toFixed(0)} کیلوبایت</span></summary>
${groups}
</details>`
    })
    .join('\n')
}

/* The preview is generated rather than hand-written so it cannot drift from the
   clips on disk: it lists exactly the manifests the last runs wrote. */
function writePreviewPage(): void {
  const manifests = readdirSync(outDir)
    .filter((name) => name.startsWith('manifest-') && name.endsWith('.json'))
    .sort()
    .map((name) => ({
      voice: name.slice('manifest-'.length, -'.json'.length),
      entries: JSON.parse(readFileSync(join(outDir, name), 'utf8')) as ManifestEntry[],
    }))

  const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>تست صدای کوچ</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0 auto; max-width: 860px; padding: 24px 16px 64px; background: #161514; color: #e8e4de; font: 14px/1.9 system-ui, sans-serif; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  .lead { margin: 0 0 20px; color: #9c968d; font-size: 12px; }
  .card { margin-top: 16px; padding: 16px; border: 1px solid #3a3734; border-radius: 8px; background: #262421; }
  h2 { margin: 0 0 10px; font-size: 16px; }
  summary { display: flex; align-items: baseline; gap: 8px; cursor: pointer; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary::before { content: '▸'; color: #9c968d; }
  details[open] > summary::before { content: '▾'; }
  .card > summary .title { font-size: 16px; font-weight: 700; }
  .group { margin-top: 14px; }
  .group > summary { font-size: 13px; font-weight: 600; color: #d8d4ce; }
  .tools { margin-top: 16px; }
  .meta, .count { color: #9c968d; font-size: 11px; font-weight: 400; }
  textarea { width: 100%; box-sizing: border-box; min-height: 72px; padding: 8px; border: 1px solid #3a3734; border-radius: 6px; background: #1f1d1b; color: inherit; font: inherit; resize: vertical; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
  button { padding: 6px 14px; border: 1px solid #4a4744; border-radius: 6px; background: #33302c; color: inherit; font: inherit; cursor: pointer; }
  button:hover { background: #403d39; }
  select, input[type="range"] { accent-color: #81b64c; }
  select { max-width: 260px; padding: 4px; border: 1px solid #3a3734; border-radius: 6px; background: #1f1d1b; color: inherit; font: inherit; }
  .note { margin: 6px 0 0; color: #9c968d; font-size: 11px; }
  ul.samples { list-style: none; margin: 0; padding: 0; }
  ul.samples li { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 8px 0; border-top: 1px solid #33302c; }
  ul.samples li:first-child { border-top: 0; }
  ul.samples .text { flex: 1 1 320px; }
  ul.samples p { margin: 0; }
  ul.samples .spoken { margin-top: 2px; color: #9c968d; font-size: 12px; }
  .block { display: block; margin-top: 8px; }
  .block textarea { margin-top: 4px; }
  #clone-audio { width: 100%; margin-top: 10px; }
  input[type="range"] { width: 120px; vertical-align: middle; }
  output { min-width: 2ch; color: #9c968d; }
  ul.samples audio { width: 240px; max-width: 100%; }
  code { direction: ltr; unicode-bidi: embed; color: #e8c98a; }
</style>
</head>
<body>
<h1>تست صدای کوچ</h1>
<p class="lead">صفحهٔ محلی است؛ فایل‌ها در <code>public/coach-audio</code> ذخیره می‌شوند و پنل مربی برای جمله‌های همسان از همین‌ها پخش می‌کند.</p>

<section class="card">
<h2>۱. آزمودن صدا با متن دلخواه</h2>
<textarea id="test-text" rows="3">ببین، فیل رفت خونهٔ g7… بهتر بود جای Bxf7+، fxe5 بازی می‌کردی.</textarea>
<div class="row">
  <button id="speak" type="button">خواندن</button>
  <button id="stop" type="button">توقف</button>
  <select id="voice-select" aria-label="انتخاب صدا"></select>
  <label>سرعت <input id="rate" type="range" min="0.6" max="1.4" step="0.05" value="0.95"></label>
</div>
<p class="note" id="voice-note">این بخش با صدای نصب‌شدهٔ مرورگر خوانده می‌شود (Web Speech)، نه با فایل‌های ساخته‌شده؛ برای مقایسه است. نمونه‌های ساخته‌شده پایین‌تر آمده‌اند.</p>
</section>

<section class="card">
<h2>۲. با صدای خودت</h2>
<p class="note">یک جمله با میکروفن ضبط کن و همان را با صدای خودت بشنو. این بخش به سرور محلی نیاز دارد: <code>scripts/coach-tts-server.py</code> را با پایتونی که torch دارد اجرا کن. مدل روی CPU چند ده ثانیه برای هر جمله وقت می‌خواهد.</p>
<div class="row">
  <button id="record" type="button">ضبط صدا</button>
  <span id="record-state" class="note"></span>
</div>
<label class="block">
  <span class="note">متنی که گفته شود</span>
  <textarea id="clone-text" rows="2">ببین، فیل رفت خونهٔ g7… بهتر بود جای Bxf7+، fxe5 بازی می‌کردی.</textarea>
</label>
<div class="row">
  <label>بلندی صدا <input id="clone-volume" type="range" min="-12" max="12" step="1" value="0"> <output id="clone-volume-out">۰</output></label>
  <label>سرعت گفتار <input id="clone-speed" type="range" min="0.7" max="1.3" step="0.05" value="1"> <output id="clone-speed-out">۱</output></label>
</div>
<div class="row">
  <button id="clone-speak" type="button" disabled>با صدای من بگو</button>
  <button id="clone-again" type="button" disabled>یک نسخه دیگر</button>
  <a id="clone-download" hidden download="coach-clone.wav">دانلود</a>
  <span id="clone-state" class="note"></span>
</div>
<audio id="clone-audio" controls></audio>
</section>

<div class="row tools">
  <button id="open-all" type="button">باز کردن همه</button>
  <button id="close-all" type="button">بستن همه</button>
</div>

${samplesMarkup(manifests)}

<script>
(function () {
  var synth = window.speechSynthesis;
  var select = document.getElementById('voice-select');
  var note = document.getElementById('voice-note');
  var text = document.getElementById('test-text');
  var rate = document.getElementById('rate');
  if (!synth) {
    note.textContent = 'این مرورگر صدا ندارد؛ فقط نمونه‌های ساخته‌شده را می‌توانی بشنوی.';
    document.getElementById('speak').disabled = true;
    return;
  }
  function loadVoices() {
    var voices = synth.getVoices();
    if (voices.length === 0) return;
    var fa = voices.filter(function (v) { return v.lang.toLowerCase().indexOf('fa') === 0; });
    var ordered = fa.concat(voices.filter(function (v) { return fa.indexOf(v) === -1; }));
    select.innerHTML = '';
    ordered.forEach(function (v) {
      var option = document.createElement('option');
      option.value = v.name;
      option.textContent = v.name + ' (' + v.lang + ')';
      select.appendChild(option);
    });
    note.textContent = fa.length
      ? 'این بخش با صدای نصب‌شدهٔ مرورگر خوانده می‌شود (Web Speech)، نه با فایل‌های ساخته‌شده؛ ' + fa.length + ' صدای فارسی پیدا شد.'
      : 'هیچ صدای فارسی روی این دستگاه نصب نیست؛ نزدیک‌ترین صدا استفاده می‌شود. راهنمای نصب در پنل مربی سایت هست.';
  }
  loadVoices();
  synth.onvoiceschanged = loadVoices;
  document.getElementById('speak').addEventListener('click', function () {
    synth.cancel();
    var utterance = new SpeechSynthesisUtterance(text.value);
    utterance.lang = 'fa-IR';
    utterance.rate = Number(rate.value) || 1;
    var chosen = synth.getVoices().filter(function (v) { return v.name === select.value; })[0];
    if (chosen) utterance.voice = chosen;
    synth.speak(utterance);
  });
  document.getElementById('stop').addEventListener('click', function () { synth.cancel(); });
})();
(function () {
  function setAll(open) {
    document.querySelectorAll('details').forEach(function (node) { node.open = open; });
  }
  document.getElementById('open-all').addEventListener('click', function () { setAll(true); });
  document.getElementById('close-all').addEventListener('click', function () { setAll(false); });
})();
(function () {
  var API = location.port === '8766' ? '' : 'http://127.0.0.1:8766';
  var recordButton = document.getElementById('record');
  var recordState = document.getElementById('record-state');
  var speakButton = document.getElementById('clone-speak');
  var againButton = document.getElementById('clone-again');
  var cloneState = document.getElementById('clone-state');
  var text = document.getElementById('clone-text');
  var volume = document.getElementById('clone-volume');
  var speed = document.getElementById('clone-speed');
  var audio = document.getElementById('clone-audio');
  var download = document.getElementById('clone-download');
  var seed = 42;
  var recorded = null;
  var recorder = null;

  function hex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i += 1) out += ('0' + bytes[i].toString(16)).slice(-2);
    return out;
  }

  function encodeWav(buffer) {
    var samples = buffer.getChannelData(0);
    var rate = buffer.sampleRate;
    var view = new DataView(new ArrayBuffer(44 + samples.length * 2));
    function ascii(offset, text) {
      for (var i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
    }
    ascii(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    ascii(8, 'WAVE');
    ascii(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    ascii(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    var offset = 44;
    for (var i = 0; i < samples.length; i += 1) {
      var sample = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
    return new Uint8Array(view.buffer);
  }

  if (!navigator.mediaDevices || !window.MediaRecorder) {
    recordButton.disabled = true;
    recordState.textContent = 'این مرورگر ضبط صدا ندارد.';
    return;
  }

  recordButton.addEventListener('click', function () {
    if (recorder && recorder.state === 'recording') {
      recorder.stop();
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      var chunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = function (event) {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = function () {
        stream.getTracks().forEach(function (track) { track.stop(); });
        recordButton.textContent = 'ضبط صدا';
        var blob = new Blob(chunks, { type: recorder.mimeType });
        blob.arrayBuffer().then(function (data) {
          var context = new (window.AudioContext || window.webkitAudioContext)();
          context.decodeAudioData(data).then(function (buffer) {
            recorded = encodeWav(buffer);
            recordState.textContent = 'ضبط شد: ' + buffer.duration.toFixed(1) + ' ثانیه';
            speakButton.disabled = false;
            context.close();
          });
        });
      };
      recorder.start();
      recordButton.textContent = 'پایان ضبط';
      recordState.textContent = 'در حال ضبط…';
    }).catch(function () {
      recordState.textContent = 'دسترسی به میکروفن داده نشد.';
    });
  });

  function speakClone() {
    if (!recorded) return;
    speakButton.disabled = true;
    againButton.disabled = true;
    cloneState.textContent = 'در حال ساخت صدا… ممکن است نیم دقیقه طول بکشد.';
    fetch(API + '/clone', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: text.value,
        reference: hex(recorded),
        volumeDb: Number(volume.value),
        speed: Number(speed.value),
        seed: seed
      })
    }).then(function (response) {
      if (!response.ok) {
        return response.json().then(function (body) {
          throw new Error(body.error || String(response.status));
        });
      }
      return response.blob();
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      audio.src = url;
      download.href = url;
      download.hidden = false;
      cloneState.textContent = 'آماده.';
      audio.play();
    }).catch(function (error) {
      cloneState.textContent = 'سرور محلی در دسترس نیست یا خطا داد: ' + error.message;
    }).finally(function () {
      speakButton.disabled = false;
      againButton.disabled = false;
    });
  }

  speakButton.addEventListener('click', speakClone);
  againButton.addEventListener('click', function () { seed += 1; speakClone(); });
  volume.addEventListener('input', function () {
    document.getElementById('clone-volume-out').textContent = volume.value;
  });
  speed.addEventListener('input', function () {
    document.getElementById('clone-speed-out').textContent = speed.value;
  });
})();
</script>
</body>
</html>
`
  writeFileSync(join(outDir, 'index.html'), html)
}

function main(): void {
  if (options.engine === 'piper') ensurePiper()
  mkdirSync(outDir, { recursive: true })

  const sentences = collectSentences(options.seeds)
  console.log(`${sentences.size} جملهٔ یکتا؛ شروع ساخت صدا…`)

  const manifest: ManifestEntry[] = []
  const wav = join(tmpdir(), options.engine === 'mac' ? 'coach-tts.aiff' : 'coach-tts.wav')
  let index = 0
  for (const { text, group } of sentences.values()) {
    index += 1
    const name = clipName(text)
    const file = `${name}.${options.format}`
    const target = join(outDir, file)
    if (existsSync(target)) {
      manifest.push({
        file,
        text,
        ...(options.diacritize ? { spoken: diacritizeText(text) } : {}),
        group,
        bytes: readFileSync(target).byteLength,
      })
      continue
    }
    if (options.engine === 'mac') {
      run('say', ['-v', options.voice, '-o', wav, diacritizeText(text)])
    } else {
      run(
        venvPython,
        [
          '-m',
          'piper',
          '-m',
          voicePath,
          ...(options.noiseScale !== null
            ? ['--noise-scale', String(options.noiseScale)]
            : []),
          ...(options.noiseW !== null ? ['--noise-w', String(options.noiseW)] : []),
          ...(options.lengthScale !== null
            ? ['--length-scale', String(options.lengthScale)]
            : []),
          '-f',
          wav,
        ],
        `${diacritizeText(text)}\n`,
      )
    }
    run('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-i',
      wav,
      /* The cleanup is for the voice's own rasp, not for a bad recording: a hiss
         cut at the top, a light spectral denoise and a loudness pass so the clips
         sit at the same level. Kept mild - an aggressive denoise trades the rasp
         for a muffled voice. */
      ...(options.clean
        ? ['-af', 'highpass=f=70,afftdn=nr=8:nf=-38,loudnorm=I=-18:TP=-2:LRA=9']
        : []),
      ...(options.format === 'opus'
        ? ['-c:a', 'libopus', '-b:a', '24k']
        : ['-c:a', 'aac', '-b:a', options.clean ? '48k' : '32k']),
      '-ac',
      '1',
      target,
    ])
    const bytes = readFileSync(target).byteLength
    manifest.push({
      file,
      text,
      ...(options.diacritize ? { spoken: diacritizeText(text) } : {}),
      group,
      bytes,
    })
    console.log(`[${index}/${sentences.size}] ${file} (${bytes} بایت)`)
  }
  rmSync(wav, { force: true })

  writeFileSync(
    join(outDir, `manifest-${options.label ?? variantKey()}.json`),
    `${JSON.stringify(manifest, null, 2)}\n`,
  )
  writePreviewPage()
  const total = manifest.reduce((sum, entry) => sum + entry.bytes, 0)
  console.log(
    `تمام شد: ${manifest.length} کلیپ، مجموعاً ${(total / 1024).toFixed(0)} کیلوبایت (میانگین ${(total / manifest.length / 1024).toFixed(1)} کیلوبایت).`,
  )
  console.log(`صفحهٔ تست: ${join(outDir, 'index.html')}`)
}

main()
